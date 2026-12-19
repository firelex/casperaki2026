"""Small music helpers: the song's metre a request names; of the transcribe stage, the octave a recording is read at,
a key's scale, and a clock from a recording's seconds to our beats."""
from __future__ import annotations

import re

import numpy as np

OCTAVES = (-12, 0, 12)
ROOTS = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8,
         "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}
MAJOR = (0, 2, 4, 5, 7, 9, 11)
MINOR = (0, 2, 3, 5, 7, 8, 10)


# The metres a request may name and the beats in a bar of each (a beat is a quarter note in every metre: six-eight is
# two dotted quarters, three beats). The harness answers a request without them 400 (_serving/adapter_common.metre,
# the same table); the stages check them again, as every param.
METRES = {"4/4": 4, "3/4": 3, "6/8": 3}


def metre(params: dict, where: str) -> tuple[int, str]:
    """(beats_per_bar, time_signature) of a stage's params: both required (common time included, no default), a known
    metre, and agreeing. Raises ValueError naming the field."""
    for name in ("beats_per_bar", "time_signature"):
        if name not in params:
            raise ValueError(f"{where}: missing param {name!r} (the song's metre)")
    bpb, ts = params["beats_per_bar"], params["time_signature"]
    if ts not in METRES:
        raise ValueError(f"{where}: param 'time_signature' must be one of {list(METRES)}, got {ts!r}")
    if isinstance(bpb, bool) or not isinstance(bpb, int) or METRES[ts] != bpb:
        raise ValueError(f"{where}: param 'beats_per_bar' must be {METRES[ts]} (the beats in a bar of {ts}), got {bpb!r}")
    return bpb, ts


def check_octave(octave) -> int:
    if octave not in OCTAVES:
        raise ValueError(f"octave {octave!r} is not one of {list(OCTAVES)}")
    return int(octave)


def parse_key(key: str) -> tuple[str, str]:
    """(root, "major" | "minor") of a key like "C", "Bb", "F#m", "A minor"."""
    m = re.fullmatch(r"([A-G][#b]?)\s*(m|min|minor|maj|major)?", key.strip()) if isinstance(key, str) else None
    if m is None or m.group(1) not in ROOTS:
        raise ValueError(f"key {key!r} is not a key like 'C', 'Bb', 'F#m' or 'A minor'")
    return m.group(1), "minor" if m.group(2) in ("m", "min", "minor") else "major"


def scale(key: str) -> tuple[int, ...]:
    """Pitch classes of the key's scale (natural minor for a minor key), starting at the root."""
    root, mode = parse_key(key)
    return tuple((ROOTS[root] + step) % 12 for step in (MINOR if mode == "minor" else MAJOR))


class Clock:
    """A recording's time (seconds) <-> our section's beats, piecewise linear through anchor points."""

    def __init__(self, seconds, beats):
        if len(seconds) < 2 or len(seconds) != len(beats):
            raise ValueError(f"a clock needs at least two anchors, got {len(seconds)} seconds / {len(beats)} beats")
        if any(y <= x for x, y in zip(seconds, seconds[1:])) or any(y <= x for x, y in zip(beats, beats[1:])):
            raise ValueError(f"clock anchors must increase: seconds {seconds}, beats {beats}")
        self.xs, self.ys = np.asarray(seconds, dtype=float), np.asarray(beats, dtype=float)

    @classmethod
    def grid(cls, bpm, hours: float = 1.0):
        """Our grid itself: beat 0 at 0 s, at `bpm`."""
        return cls([0.0, hours * 3600.0], [0.0, hours * 3600.0 * bpm / 60.0])

    def beats(self, t):
        return np.interp(t, self.xs, self.ys)

    def seconds(self, b):
        return np.interp(b, self.ys, self.xs)
