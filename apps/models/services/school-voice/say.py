"""Render one sentence with Kokoro (hexgrad/Kokoro-82M) to a 24 kHz WAV.

Usage: python say.py --voice af_heart --text "Put your right thumb on middle C." --out out.wav
"""
import argparse
import sys
import time

import numpy as np
import soundfile as sf
import torch
from kokoro import KPipeline

SAMPLE_RATE = 24000
REPO_ID = "hexgrad/Kokoro-82M"
LANG_BY_PREFIX = {"a": "a", "b": "b"}  # a = American English, b = British English


def lang_code_for(voice: str) -> str:
    prefix = voice[:1]
    if prefix not in LANG_BY_PREFIX:
        raise ValueError(f"Voice '{voice}' must start with 'a' (American) or 'b' (British)")
    return LANG_BY_PREFIX[prefix]


def make_pipeline(voice: str) -> KPipeline:
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA is not available; this service runs Kokoro on the GPU")
    return KPipeline(lang_code=lang_code_for(voice), repo_id=REPO_ID, device="cuda")


def render(pipeline: KPipeline, voice: str, text: str) -> np.ndarray:
    chunks = []
    for result in pipeline(text, voice=voice):
        if result.audio is None:
            raise RuntimeError(f"Kokoro returned no audio for chunk: {result.graphemes!r}")
        chunks.append(result.audio.detach().cpu().numpy())
    if not chunks:
        raise RuntimeError(f"Kokoro produced no audio for text: {text!r}")
    return np.concatenate(chunks).astype(np.float32)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--voice", required=True, help="Kokoro voice, e.g. af_heart, bf_emma, am_michael")
    parser.add_argument("--text", required=True)
    parser.add_argument("--out", required=True, help="Output WAV path")
    args = parser.parse_args()

    pipeline = make_pipeline(args.voice)
    start = time.perf_counter()
    audio = render(pipeline, args.voice, args.text)
    elapsed = time.perf_counter() - start
    sf.write(args.out, audio, SAMPLE_RATE, subtype="PCM_16")
    print(f"wrote {args.out}: {len(audio) / SAMPLE_RATE:.2f} s of audio in {elapsed:.2f} s", file=sys.stderr)


if __name__ == "__main__":
    main()
