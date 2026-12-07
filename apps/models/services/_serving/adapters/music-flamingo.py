"""Adapter: Music Flamingo — written notes about a song's audio (music understanding), on the Spark.

Music Flamingo 2601 (https://huggingface.co/nvidia/music-flamingo-2601-hf, NVIDIA OneWay Noncommercial License: research
and non-commercial use only) is NVIDIA's audio-language model for music: an AF-Whisper audio encoder and a Qwen2.5-7B
language model, 8.3B parameters in bfloat16 (about 16.5 GB). It listens to a song and answers a written question about
it (genre, instruments, arrangement, production, vocals, ...). The 1 in 360 Talent judges use it to talk about the music.
The model card (and the older nvidia/music-flamingo-hf card, which points to this one) runs it with Hugging Face
transformers' MusicFlamingoForConditionalGeneration.

It runs on spark-fa14 (aarch64, GB10, memory shared by CPU and GPU) on port 8196 for the whole network:
apps/models/services/music-flamingo/start.sh. Weights in ~/models/nvidia__music-flamingo-2601-hf.

Synchronous route (see harness ROUTES):

  POST /describe   multipart/form-data
      audio        the song (WAV or MP3; anything libsndfile reads)
      prompt       the question or instruction about the song
  -> {"text": the model's answer, "seconds": processing time}

The model takes at most MAX_AUDIO_SECONDS (20 minutes, the processor's max_audio_len) of audio per request; it would cut
a longer song silently, so a longer song is refused (413) instead. /generate (async jobs) is not offered.
"""
from __future__ import annotations

import io
import time
from pathlib import Path

from adapter_common import RequestError, parse_multipart

REPO_ID = "nvidia/music-flamingo-2601-hf"
CHECKPOINT_FOLDER = "nvidia__music-flamingo-2601-hf"
SAMPLE_RATE = 16000  # the processor's Whisper feature extractor
MAX_AUDIO_SECONDS = 1200  # processor_config.json max_audio_len: 20 minutes
MAX_NEW_TOKENS = 2048  # the checkpoint's generation_config.json

MANIFEST = {
    "id": "music-flamingo",
    "label": "Music Flamingo",
    "description": "Written notes about a song's audio: NVIDIA Music Flamingo 2601 (8B, non-commercial licence).",
    "kind": "text",
    "python": "3.12",
    "venv": ".venv",
    "setup": [
        ["$UV", "venv", "--python", "3.12", ".venv"],
        # The GB10 (sm_121) runs torch 2.11 cu128 (as the Spark's z-image and MiniMax-H3 text encoder do).
        ["$UV", "pip", "install", "--python", ".venv/bin/python",
         "torch==2.11.0", "--index-url", "https://download.pytorch.org/whl/cu128"],
        ["$UV", "pip", "install", "--python", ".venv/bin/python",
         "transformers==5.26.0", "accelerate", "huggingface_hub", "soundfile", "soxr", "numpy"],
    ],
    "params": {},
}


def load(ctx):
    import torch
    from huggingface_hub import snapshot_download
    from transformers import AutoProcessor, MusicFlamingoForConditionalGeneration

    model_dir = Path(ctx.model_dir) / CHECKPOINT_FOLDER
    if not (model_dir / "model.safetensors").exists():
        ctx.log(f"downloading {REPO_ID} to {model_dir} …")
        snapshot_download(REPO_ID, local_dir=str(model_dir))
    t0 = time.perf_counter()
    processor = AutoProcessor.from_pretrained(str(model_dir))
    model = MusicFlamingoForConditionalGeneration.from_pretrained(str(model_dir), dtype=torch.bfloat16)
    model.to("cuda")
    model.eval()
    ctx.log(f"Music Flamingo loaded (bfloat16, on the GPU) in {time.perf_counter() - t0:.1f} s")
    return {"model": model, "processor": processor, "torch": torch}


def _decode(data: bytes):
    """The upload as mono float32 at SAMPLE_RATE, and its length in seconds."""
    import numpy as np
    import soundfile as sf
    import soxr

    try:
        audio, sr = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    except sf.LibsndfileError as e:
        raise RequestError(415, f"The audio could not be read (WAV or MP3 expected): {e}") from e
    mono = audio.mean(axis=1)
    seconds = len(mono) / sr
    if sr != SAMPLE_RATE:
        mono = soxr.resample(mono, sr, SAMPLE_RATE)
    return np.ascontiguousarray(mono, dtype=np.float32), seconds


def describe(handle, headers, body):
    t0 = time.perf_counter()
    fields = parse_multipart(headers, body)
    if not fields.get("audio"):
        raise RequestError(400, "No audio was sent (field 'audio').")
    prompt = fields.get("prompt", b"").decode().strip()
    if not prompt:
        raise RequestError(400, "No prompt was sent (field 'prompt').")
    audio, seconds = _decode(fields["audio"])
    if seconds < 1.0:
        raise RequestError(422, f"The audio is {seconds:.2f} s long; at least 1 s is needed.")
    if seconds > MAX_AUDIO_SECONDS:
        raise RequestError(413, f"The audio is {seconds:.0f} s long; Music Flamingo takes at most "
                                f"{MAX_AUDIO_SECONDS} s ({MAX_AUDIO_SECONDS // 60} minutes).")
    model, processor, torch = handle["model"], handle["processor"], handle["torch"]
    conversation = [{"role": "user", "content": [
        {"type": "text", "text": prompt},
        {"type": "audio", "audio": audio},
    ]}]
    inputs = processor.apply_chat_template(
        conversation, tokenize=True, add_generation_prompt=True, return_dict=True,
        sampling_rate=SAMPLE_RATE,
    ).to(model.device)
    inputs["input_features"] = inputs["input_features"].to(model.dtype)
    with torch.inference_mode():
        out = model.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS, do_sample=False)
    new_tokens = out[:, inputs.input_ids.shape[1]:]
    if new_tokens.shape[1] >= MAX_NEW_TOKENS:
        raise RuntimeError(f"The answer was cut at the {MAX_NEW_TOKENS}-token limit; ask for a shorter answer.")
    text = processor.batch_decode(new_tokens, skip_special_tokens=True)[0].strip()
    return 200, {"text": text, "seconds": round(time.perf_counter() - t0, 2)}


def generate(handle, params: dict, out_dir: str) -> dict:
    raise RuntimeError("music-flamingo has no /generate jobs; POST the audio and a prompt to /describe")


ROUTES = {"/describe": describe}
