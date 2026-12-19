"""The adlibs stage: ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md).

The brain writes the ad-lib phrases on the song's "Ad-libs" lane (packages/arrangement edits/adlibs.ts) and sends each
section's notes here with the singer chosen for them (a singer of their own, owner 2026-12-13). Each section is sung by
SoulX (seeded: the same take number sings the same), formant-shifted when the singer has a shift, put through the vocal
chain, and each phrase panned to a side in turn, wider than the backing vocals (owner 2026-12-13: "panning should be
more spread out"). The brain stores the takes under the lead (-9 dB), as the backings.

params: "bpm", "beats_per_bar" and "time_signature" (the song's metre, music.metre: section_bars are bars of it), "seed",
"sections", "voice", "formant_semitones".
Writes adlibs.json: {"takes": [{segment, track: "Ad-libs", kind: "soulx-vocal", file, durationSeconds, variants: {dry}}]}.
"""
from __future__ import annotations

import gc
import json
import os
from pathlib import Path

import numpy as np
import soundfile as sf

from . import chain, formant, levels
from . import render_phrase as rp
from .music import metre
from .sing import KIND, MAX_FORMANT_SEMITONES, OUT_SR, SUNG_NOTE_KEYS, _check_notes, _required, _slug, _stereo
from .soulx import tail_beats

TRACK = "Ad-libs"
REQUIRED = ("bpm", "seed", "sections", "voice", "formant_semitones")
SECTION_KEYS = ("segment", "section_bars", "rest_after_beats", "notes", "phrase_starts")
# Each phrase on a side in turn, a little wider than the backing vocals' +-0.4 (pipeline.sing.PAN); owner 2026-12-13: +-0.8 "too extremely panned".
PAN = 0.5
RAMP_S = 0.02


def check_params(params: dict) -> dict:
    """The params checked (every missing or wrong value raises), as the stage uses them."""
    for k in REQUIRED:
        _required(params, k, "adlibs: params")
    bpm = float(params["bpm"])
    if bpm <= 0:
        raise ValueError(f"adlibs: bpm {bpm} must be positive")
    bpb, ts = metre(params, "adlibs")
    seed = params["seed"]
    if isinstance(seed, bool) or not isinstance(seed, int):
        raise ValueError(f"adlibs: seed must be a whole number (the take's seed), got {seed!r}")
    formant_semis = params["formant_semitones"]
    if isinstance(formant_semis, bool) or not isinstance(formant_semis, (int, float)) or abs(formant_semis) > MAX_FORMANT_SEMITONES:
        raise ValueError(f"adlibs: formant_semitones must be a number within +-{MAX_FORMANT_SEMITONES}, got {formant_semis!r}")
    if not isinstance(params["sections"], list) or not params["sections"]:
        raise ValueError("adlibs: no sections to sing")
    sections, seen = [], set()
    for s in params["sections"]:
        what = f"the ad-libs of {s.get('segment', '?')}"
        for k in SECTION_KEYS:
            _required(s, k, what)
        seg = s["segment"]
        if seg in seen:
            raise ValueError(f"adlibs: section {seg} appears twice")
        seen.add(seg)
        bars = int(s["section_bars"])
        if bars < 1:
            raise ValueError(f"{what}: section_bars {bars} must be at least 1")
        rest_after = s["rest_after_beats"]
        if rest_after is not None and (isinstance(rest_after, bool) or not isinstance(rest_after, (int, float)) or rest_after < 0):
            raise ValueError(f"{what}: rest_after_beats {rest_after} must be a number of beats, 0 or more, or null")
        _check_notes(s["notes"], SUNG_NOTE_KEYS, what)
        for n in s["notes"]:
            if not n["phonemes"]:
                raise ValueError(f"{what}: the note at beat {n['start']} ({n['word']!r}) has no phonemes")
        starts = s["phrase_starts"]
        if not isinstance(starts, list) or not starts or any(isinstance(b, bool) or not isinstance(b, (int, float)) for b in starts):
            raise ValueError(f"{what}: phrase_starts must be a list of beats, got {starts!r}")
        if any(b >= a for a, b in zip(starts[1:], starts)):
            raise ValueError(f"{what}: phrase_starts {starts} must rise")
        sections.append({"segment": seg, "bars": bars, "rest_after": rest_after, "notes": s["notes"], "phrase_starts": starts,
                         "tail_beats": tail_beats(s["notes"], bars * bpb, rest_after), "take": f"take_{seg}_{_slug(TRACK)}.wav"})
    voice = params["voice"]
    if not isinstance(voice, dict) or set(voice) != {"audio", "meta"}:
        raise ValueError(f"adlibs: voice must be {{audio, meta}} (the singer's voice reference and its description), got {voice!r}")
    for k in ("audio", "meta"):
        path = voice[k]
        if not isinstance(path, str) or not os.path.isabs(path) or not os.path.isfile(path):
            raise ValueError(f"adlibs: voice {k} {path!r} is not an existing absolute file path")
    return {"bpm": bpm, "beats_per_bar": bpb, "time_signature": ts, "seed": seed, "formant_semitones": float(formant_semis), "sections": sections, "voice": voice}


def phrase_pans(phrase_starts, n_samples: int, sr: int, bpm: float) -> np.ndarray:
    """A pan per sample (-1 left .. 1 right): the first phrase at -PAN, the next at +PAN, in turn, each from its start
    (before the first phrase: its side), moving across in RAMP_S before each phrase's start."""
    pans = np.full(n_samples, -PAN, dtype=np.float32)
    ramp = max(1, int(round(RAMP_S * sr)))
    for k, beat in enumerate(phrase_starts[1:], start=1):
        at = int(round(beat * 60.0 / bpm * sr))
        side, before = (PAN if k % 2 else -PAN), (-PAN if k % 2 else PAN)
        lo = max(0, at - ramp)
        if lo < n_samples:
            pans[lo:min(at, n_samples)] = np.linspace(before, side, at - lo + 1, dtype=np.float32)[1:][:max(0, min(at, n_samples) - lo)]
        pans[min(at, n_samples):] = side
    return pans


def panned_by(x: np.ndarray, pans: np.ndarray) -> np.ndarray:
    """A dual-mono stereo take (samples x 2) panned sample by sample, equal power (as pipeline.sing.panned)."""
    if len(pans) != len(x):
        raise ValueError(f"adlibs: {len(pans)} pans for a take of {len(x)} samples")
    theta = (pans.astype(np.float64) + 1.0) * np.pi / 4.0
    gains = np.stack([np.cos(theta), np.sin(theta)], axis=1) / np.cos(np.pi / 4.0)
    return (x * gains).astype(np.float32)


def _device():
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("adlibs: CUDA is not available")
    return torch.device("cuda")


def _release():
    import torch

    gc.collect()
    torch.cuda.empty_cache()


def _seed(seed: int) -> None:
    import torch

    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


def run(params: dict, out_dir, job):
    from .soulx import Singer

    p = check_params(params)
    out = Path(out_dir)
    bpb = p["beats_per_bar"]
    bar_s = bpb * 60.0 / p["bpm"]
    device = _device()
    _seed(p["seed"])
    sung = {}
    job.check_cancelled()
    singer = Singer(device, Path(p["voice"]["audio"]), Path(p["voice"]["meta"]))
    try:
        for s in p["sections"]:
            job.check_cancelled()
            st = job.step(f"soulx:{s['segment']}", f"SoulX sings the ad-libs of {s['segment']}")
            raw, _lines = singer.sing(s["notes"], p["bpm"], s["bars"], s["segment"], s["rest_after"], beats_per_bar=bpb)
            if p["formant_semitones"]:
                raw = formant.shift(raw, singer.sr, p["formant_semitones"])
            name = f"{s['segment']}_adlibs_soulx.wav"
            sf.write(out / name, raw, singer.sr)
            sung[s["segment"]] = (raw, singer.sr)
            st.done(f"{len(s['notes'])} notes in {len(s['phrase_starts'])} phrases, {len(raw) / singer.sr:.1f} s",
                    {"notes": len(s["notes"]), "seconds": round(len(raw) / singer.sr, 2)}, [name])
    finally:
        singer.close()
        _release()

    chained = {}
    for s in p["sections"]:
        job.check_cancelled()
        st = job.step(f"chain:{TRACK}:{s['segment']}", f"Vocal chain on the ad-libs of {s['segment']}")
        audio, sr = sung[s["segment"]]
        chained[s["segment"]] = chain.process(audio[:, None], sr)
        name = f"{s['segment']}_adlibs_chain.wav"
        sf.write(out / name, chained[s["segment"]], chain.OUT_SR)
        st.done("EQ, compression, exciter and limiter", {}, [name])

    job.check_cancelled()
    st = job.step("levels", "Set the levels")
    files, takes = [], []
    for s in p["sections"]:
        seconds = s["bars"] * bar_s + s["tail_beats"] * bar_s / bpb + rp.END_RAMP_S
        x = _stereo(chained[s["segment"]], chain.OUT_SR)
        audio, sr = sung[s["segment"]]
        # Dry: as sung, no vocal chain, as loud as the processed take (pipeline.sing).
        dry = levels.match(_stereo(audio, sr), x, 0.0, name=f"the ad-libs of {s['segment']} (dry)")
        written = {}
        for kind, y in (("main", x), ("dry", dry)):
            y = levels.fit(panned_by(y, phrase_pans(s["phrase_starts"], len(y), OUT_SR, p["bpm"])), OUT_SR, seconds)
            name = s["take"] if kind == "main" else s["take"].replace(".wav", "_dry.wav")
            sf.write(out / name, y, OUT_SR, subtype="FLOAT")
            files.append(name)
            written[kind] = name
        main = written.pop("main")
        takes.append({"segment": s["segment"], "track": TRACK, "kind": KIND, "file": main,
                      "durationSeconds": round(len(sf.read(out / main, always_2d=True)[0]) / OUT_SR, 3), "variants": written})
    st.done(f"{len(takes)} ad-lib takes, each phrase panned {PAN:g} to a side in turn; dry versions", {}, files)
    (out / "adlibs.json").write_text(json.dumps({"takes": takes}, indent=1))
    return {"file": str(out / "adlibs.json"), "kind": "json"}
