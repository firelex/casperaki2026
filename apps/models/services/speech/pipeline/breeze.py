"""Breeze TTS 2 in this process: a voice from a written description (the instruction), the same seed giving the same
voice. Driven exactly as the upstream code/infer.py does (its defaults: eager attention, the same generation limits), so
a voice chosen on the Breeze page or with infer.py sounds the same here.

The model is loaded once per service process (`shared()`) and kept on the GPU between jobs (about 8 GB): loading it took
most of every short job. `speak` streams one line like infer.py; `speak_batch` speaks several lines in one batched
`generate` call, the way the upstream batch API (breeze_infer/api.py, /v1/audio/speech/batch) does it."""
from __future__ import annotations

import threading
from pathlib import Path

import numpy as np
import soundfile as sf

from . import paths


class Breeze:
    """Loads the model on the GPU (about 8 GB); speak() and speak_batch() as often as needed."""

    def __init__(self) -> None:
        import infer  # code/infer.py: its constants and imports are the upstream's own
        from breeze_infer.api import _checkpoint_head_weights
        from breeze_infer.batch import BatchDepthDecoder

        self._infer = infer
        self.tokenizer, self.model, self.audio_tokenizer = infer.load_runtime(
            paths.BREEZE_WEIGHTS, device=infer.resolve_device(), attn_implementation="eager")
        infer.update_generation_config_for_breeze(self.model)
        # As the upstream batch API: the projection heads as the checkpoint has them, kept on the CPU, swapped in only
        # during a batch (the streaming runtime may cast them), and its batch depth decoder (used only with CFG).
        self._batch_head_weights = _checkpoint_head_weights(self.model)
        self._batch_depth_decoder = BatchDepthDecoder(self.model, max_batch_size=128)
        config = infer.FastStreamingConfig(
            max_new_tokens=infer.MAX_NEW_TOKENS, max_seq_len=infer.MAX_SEQ_LEN, fast_all=None,
            fast_text_encoder=False, fast_backbone_prefill=False, fast_backbone_decode=False,
            fast_depth_decoder=False, fast_codec=False, repetition_penalty=infer.REPETITION_PENALTY)
        self.runtime = infer.FastBreezeStreamingRuntime(self.model, self.audio_tokenizer, config, tokenizer=self.tokenizer)
        if self.runtime.fast_enabled:
            raise RuntimeError("speech: Breeze started on its fast path; this service runs it eagerly like infer.py")

    @staticmethod
    def _request(id: str, text: str, instruction: str | None, ref_audio: Path | None, ref_text: str | None) -> dict:
        if (ref_audio is None) != (ref_text is None):
            raise ValueError("speech: a reference needs both its audio and its exact words")
        if ref_audio is None and not (instruction and instruction.strip()):
            raise ValueError("speech: a voice needs a description or a reference")
        request = {"id": id, "text": text, "speaker": "S0"}
        if instruction and instruction.strip():
            request["instruction"] = instruction.strip()
        if ref_audio is not None:
            request["ref_audio_path"] = str(ref_audio)
            request["ref_text"] = ref_text
        return request

    def speak(self, text: str, instruction: str | None, seed: int, out: Path, ref_audio: Path | None = None, ref_text: str | None = None) -> Path:
        """Speaks `text`: in the voice the instruction describes, or (with ref_audio and its exact words ref_text) in the
        reference's voice, the instruction (optional then) steering its delivery."""
        infer = self._infer
        request = self._request("line", text, instruction, ref_audio, ref_text)
        infer.set_all_seeds(seed)
        inputs = infer.prepare_inputs(self.tokenizer, self.audio_tokenizer, self.model, [request],
                                      infer.get_template(infer.select_template_name(request)),
                                      guidance_scale=infer.DEFAULT_CFG_SCALE, guidance_scale_ref=None, guidance_scale_ins=None)
        out.parent.mkdir(parents=True, exist_ok=True)
        with sf.SoundFile(out, mode="w", samplerate=self.runtime.sample_rate, channels=1, subtype="PCM_16") as f:
            for chunk in self.runtime.iter_audio_chunks(inputs, request_id="line", seed=seed):
                f.write(chunk.audio)
        if sf.info(out).frames == 0:
            raise RuntimeError(f"speech: Breeze made no sound for {text[:60]!r}")
        return out

    def speak_batch(self, items: list[dict], seed: int) -> list[Path]:
        """Speaks every item ({"text", "instruction", "ref_audio", "ref_text", "out"}, as speak() takes them) in one
        batched generate call, as the upstream batch API does; returns the written files in the items' order. One seed
        starts the batch's sampling (Breeze samples a batch from one random stream, so a line's own seed cannot be
        kept). Every item must use the same template (all with or all without a reference, all with or all without an
        instruction). Raises if Breeze returns the wrong number of lines or any line without sound."""
        import torch
        from breeze_infer.api import _swapped_weights
        from breeze_infer.batch import eager_batch_modules
        from models.logits_process import GeneratedTokenRepetitionPenaltyLogitsProcessor
        from transformers.generation.logits_process import LogitsProcessorList

        infer = self._infer
        if not items:
            raise ValueError("speech: an empty batch")
        requests = [self._request(f"batch-{i}", it["text"], it.get("instruction"), it.get("ref_audio"), it.get("ref_text"))
                    for i, it in enumerate(items)]
        templates = {infer.select_template_name(r) for r in requests}
        if len(templates) != 1:
            raise ValueError(f"speech: one batch mixes Breeze templates {sorted(templates)}")
        cfg_scale = infer.DEFAULT_CFG_SCALE
        infer.set_all_seeds(seed)
        inputs = infer.prepare_inputs(self.tokenizer, self.audio_tokenizer, self.model, requests,
                                      infer.get_template(templates.pop()),
                                      guidance_scale=cfg_scale, guidance_scale_ref=None, guidance_scale_ins=None)
        logits_processor = LogitsProcessorList([GeneratedTokenRepetitionPenaltyLogitsProcessor(infer.REPETITION_PENALTY)])
        with eager_batch_modules(self.model):
            if cfg_scale != 1.0:
                self._batch_depth_decoder.prepare(len(requests))
            infer.set_all_seeds(seed)
            with torch.inference_mode(), _swapped_weights(self._batch_head_weights), self._batch_depth_decoder.bound(self.model):
                audio = self.model.generate(**inputs, output_audio=True, audio_tokenizer=self.audio_tokenizer,
                                            logits_processor=logits_processor, max_new_tokens=infer.MAX_NEW_TOKENS)
        if len(audio) != len(items):
            raise RuntimeError(f"speech: Breeze returned {len(audio)} lines for a batch of {len(items)}")
        written = []
        for it, segment in zip(items, audio):
            samples = np.clip(segment.detach().float().cpu().numpy().reshape(-1), -1.0, 1.0)
            if samples.size == 0:
                raise RuntimeError(f"speech: Breeze made no sound for {it['text'][:60]!r}")
            out = Path(it["out"])
            out.parent.mkdir(parents=True, exist_ok=True)
            sf.write(out, samples, self.runtime.sample_rate, subtype="PCM_16")
            written.append(out)
        return written


_shared: Breeze | None = None
_shared_lock = threading.Lock()


def shared() -> Breeze:
    """The process's one Breeze, loaded on first use and kept loaded (a failed load raises, and the next job tries
    again)."""
    global _shared
    with _shared_lock:
        if _shared is None:
            _shared = Breeze()
        return _shared
