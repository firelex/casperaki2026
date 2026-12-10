"""The formant shift on a sung take (owner 2026-12-10): a singer can be another singer's voice with its formants moved
(the cartoon singer = Female singer 1 sung, then +3 semitones: "Praat plus 3 is clearly best"). SoulX-Singer keeps a
voice reference's pitch range but little of a shifted timbre, so the shift is made on the take, not the reference.

Praat's Change gender (praat-parselmouth): the take resampled (which moves the formants) and its pitch put back with
PSOLA, the voice's own periods respaced; nothing is resynthesised (owner: "we can definitely not use a vocoder"; WORLD
"degrades and sometimes becomes noise"). Pitch and length stay. Praat is GPL-3 (run on our server, not distributed).
"""
from __future__ import annotations

import numpy as np

# Praat's pitch search for the PSOLA step: a sung voice's range.
PITCH_FLOOR_HZ, PITCH_CEILING_HZ = 75, 1000


def shift(x: np.ndarray, sr: int, semitones: float) -> np.ndarray:
    """A mono take (samples) with its formants moved by `semitones`, as float32 of the same length. 0 = the take."""
    if x.ndim != 1:
        raise ValueError(f"formant shift: a take must be mono samples, got shape {x.shape}")
    if semitones == 0:
        return x
    import parselmouth
    from parselmouth.praat import call

    snd = parselmouth.Sound(x.astype(np.float64), sampling_frequency=sr)
    # Change gender: pitch floor, pitch ceiling, formant shift ratio, new pitch median (0 = keep), pitch range factor,
    # duration factor.
    y = call(snd, "Change gender", PITCH_FLOOR_HZ, PITCH_CEILING_HZ, 2 ** (semitones / 12), 0, 1, 1).values[0]
    if abs(len(y) - len(x)) > sr * 0.01:
        raise RuntimeError(f"formant shift: the take changed length ({len(x)} -> {len(y)} samples)")
    y = np.pad(y, (0, max(0, len(x) - len(y))))[: len(x)]
    return y.astype(np.float32)
