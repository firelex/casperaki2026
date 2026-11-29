"""The clean stage: an uploaded or recorded track cleaned with the steps the user ticks (Clean up... on the track;
docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md), the same models a new singer's recording goes
through (add_singer.py):

  separate  the voice taken out of what else the recording holds (music bleeding into the microphone): BS-RoFormer
  dereverb  the room's reverb taken out (anvuew's room-reverb model, pipeline/dereverb.py; mono, 44.1 kHz)
  chain     the vocal chain every sung take gets (pipeline/chain.py: rider, EQ, compression, exciter, limiter; 48 kHz)

params: {"stage": "clean", "audio": base64 WAV at 44.1 kHz (the brain decodes the take with ffmpeg), "separate",
"dereverb", "chain": true or false (at least one true)}. The timing is kept (every step keeps the length), so the
track stays where it is. The result is clean.wav.
"""
from __future__ import annotations

import base64
import gc
import io
from pathlib import Path

import numpy as np

SR = 44100
STEPS = ("separate", "dereverb", "chain")


def _device():
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("clean: CUDA is not available")
    return torch.device("cuda")


def _release():
    import torch

    gc.collect()
    torch.cuda.empty_cache()


def _separate(audio, sr):
    """samples x channels (as soundfile reads it) -> the voice (channels x samples) and its rate."""
    from .separate import SR as SEP_SR, Separator

    sep = Separator(_device())
    try:
        vocals, _backing = sep.separate(np.asarray(audio), sr)
    finally:
        sep.close()
        _release()
    return vocals, SEP_SR


def _dereverb(y, sr, device):
    from .dereverb import dereverb

    try:
        return dereverb(y, sr, device)
    finally:
        _release()


def _chain(x, sr):
    """samples x channels -> the chained take (samples x channels) and its rate."""
    from .chain import OUT_SR, process

    return process(x, sr), OUT_SR


def run(params: dict, out_dir, job):
    import soundfile as sf

    for k in ("audio", *STEPS):
        if k not in params:
            raise ValueError(f"clean: missing param {k!r}")
    for k in STEPS:
        if not isinstance(params[k], bool):
            raise ValueError(f"clean: param {k!r} must be true or false, got {params[k]!r}")
    if not any(params[k] for k in STEPS):
        raise ValueError("clean: choose at least one step (separate, dereverb, chain)")
    out = Path(out_dir)

    job.check_cancelled()
    st = job.step("recording", "Read the track")
    try:
        audio, sr = sf.read(io.BytesIO(base64.b64decode(params["audio"], validate=True)), dtype="float32", always_2d=True)
    except Exception as e:
        raise ValueError(f"clean: the track is not a readable WAV file: {e}") from e
    if sr != SR:
        raise ValueError(f"clean: the track must be at {SR} Hz, got {sr}")
    if len(audio) == 0:
        raise ValueError("clean: the track is empty")
    n = len(audio)
    st.done(f"{n / sr:.1f} s", {"seconds": round(n / sr, 2)}, [])
    x = audio  # samples x channels

    if params["separate"]:
        job.check_cancelled()
        st = job.step("separate", "Take the voice out of the music behind it")
        v, vsr = _separate(x, sr)
        if vsr != SR:
            raise ValueError(f"clean: the separation came back at {vsr} Hz, not {SR}")
        x = np.asarray(v, dtype=np.float32).T[:n]
        sf.write(out / "separated.wav", x, SR)
        st.done("the voice", {}, ["separated.wav"])

    if params["dereverb"]:
        job.check_cancelled()
        st = job.step("dereverb", "Take out the room's reverb")
        x = np.asarray(_dereverb(x.mean(axis=1).astype(np.float32), sr, _device()), dtype=np.float32)[:, None]
        sf.write(out / "dry.wav", x, SR)
        st.done(f"{len(x) / sr:.1f} s", {}, ["dry.wav"])

    if params["chain"]:
        job.check_cancelled()
        st = job.step("chain", "The vocal chain")
        x, sr = _chain(x, sr)
        st.done(f"at {sr} Hz", {}, [])

    path = out / "clean.wav"
    sf.write(path, x, sr, subtype="FLOAT")
    return {"file": str(path), "kind": "audio"}
