"""Slower singing and phrase releases (docs/superpowers/specs/2026-12-05-vocal-render-design.md).

- Every line is sung at its own tempo (line_bpm): the one where its typical (median) syllable lasts LINE_SYLLABLE_S,
  never faster than the song nor slower than MIN_SING_BPM (owner 2026-12-05: "set the tempo based on the note durations
  in the line we're singing"; sixteenths stay, sung slowly enough). Measured by the singing-tempo sweep (2026-12-05: 12
  songs, every line of a verse and a chorus at up to seven tempos, scored by the word check, each line against itself
  at its other tempos): words came out clearest where the median syllable lasted 0.36-0.45 s as sung, clearly worse
  under 0.25 s, a little worse over 0.45 s. The line is stretched back to the song's tempo with pitch kept
  (Signalsmith Stretch).
- SoulX holds a phrase's last sound as long as its score lasts and never releases on its own (measured 2026-12-05:
  still voiced at the end of 3 s of room). Every phrase therefore ends at its last note's written end (which holds the
  word's coda and its own final "s" note, pipeline.soulx), sung whole, then stops with END_RAMP_S only to keep it from
  clicking. No fade (owner 2026-12-11: "we need to play every line until its end or shorten it so it fits, but we
  can't fade"; the 250 ms fade from 2026-12-05 took the end of "place"'s "s").
- When the next phrase starts before that end, the last note is time-compressed (pitch kept, the word and its final
  consonant whole) so the line ends where the next phrase starts; never below MIN_LAST_NOTE_FACTOR of its length
  (owner 2026-12-05: stretching beats fading, which could lose a final "s").
"""
from __future__ import annotations

import numpy as np
import python_stretch as ps

LINE_SYLLABLE_S = 0.4  # a line's median syllable, as sung
MIN_SING_BPM = 70.0
END_RAMP_S = 0.01  # at song tempo: a line's stop, against a click; not a fade
# A line whose last word ends in "s" stops where its sung "s" ends: SoulX often sings the "s" early and then voices on
# to the note's end ("place-a", owner 2026-12-11: "cut off the underlying word so it doesn't extend past the inserted
# sound").
SIB_FRAME_S, SIB_HOP_S, SIB_FLOOR_DB = 0.02, 0.005, -40.0
# A hiss counts as an "s" when it outweighs the voice by SIB_CLEAR_DB somewhere (sung "s"/"sh": 35-40 dB; the breathy
# fade of a held vowel: under 20 dB), and as after the vowel with SIB_VOWEL_S of voice before it.
SIB_CLEAR_DB, SIB_VOWEL_S = 25.0, 0.05
SIB_ONSET_S = 0.2  # a word starting with a hiss: a hiss starting this soon after the note's start is that one
SIB_SOFT_DB = 15.0  # a softer hiss counts as an "s" when the voice comes back after it (a mid-word "ts", 17-21 dB)
SIB_LATE_S = 0.5  # at sung tempo: how far past a line's written end its final "s" is looked for (SoulX sang the "ts" of
# "shots" 0.25-0.42 s after it in 5 takes, owner 2026-12-12)
SIB_ONSETS = ("S", "SH", "Z", "ZH", "CH", "JH")  # a word starting with one of these starts with a hiss of its own
RELEASE_ROOM_S = 0.6  # rest SoulX is given after a phrase, at sung tempo: audio past its end
MIN_LAST_NOTE_FACTOR = 0.6  # tightening's limit (pipeline.tighten MIN_FACTOR)
STRETCH_CONTEXT_S = 0.05  # audio either side of a compressed note fed to the stretch with it


def line_bpm(beats, bpm: float) -> float:
    """The tempo a line is sung at, from its notes' written lengths (beats): where its median syllable lasts
    LINE_SYLLABLE_S, at most the song's tempo, at least MIN_SING_BPM (or the song's, when it is slower)."""
    if not beats:
        raise ValueError("line_bpm: the line has no notes")
    tempo = float(np.median(np.asarray(beats, dtype=float))) * 60.0 / LINE_SYLLABLE_S
    return max(min(tempo, float(bpm)), min(MIN_SING_BPM, float(bpm)))


def release(audio: np.ndarray, sr: int, written_end_s: float, fade_s: float) -> np.ndarray:
    """The audio cut at written_end_s + fade_s, ramped down (raised cosine) from written_end_s: END_RAMP_S, against a click."""
    i0, i1 = int(round(written_end_s * sr)), int(round((written_end_s + fade_s) * sr))
    if len(audio) < i1:
        raise ValueError(f"release: the phrase is {len(audio) / sr:.3f} s, its release needs {i1 / sr:.3f} s")
    y = np.array(audio[:i1], dtype=np.float32)
    y[i0:] *= (0.5 * (1 + np.cos(np.linspace(0.0, np.pi, i1 - i0)))).astype(np.float32)
    return y


def sibilant_end(audio: np.ndarray, sr: int, from_s: float, to_s: float, starts_with_hiss: bool) -> float | None:
    """Where the word's final "s" ends (seconds) in from_s..to_s (the word's last note), or None when none is heard.
    The hisses there are found (frames loud within SIB_FLOOR_DB of the loudest, hiss 4-10 kHz over voice 100-1500 Hz,
    runs a few hops apart joined) and kept when clear (SIB_CLEAR_DB), or softer (SIB_SOFT_DB) with the voice coming back
    after them; a word starting with a hiss (`starts_with_hiss`: the "sh" of "shots") has its first one taken as that
    start. The final "s" is the first one left that comes after the vowel (SIB_VOWEL_S of voice since the hiss before
    it). SoulX may sing it early and voice on after it (owner
    2026-12-11: "place-a", "shots" sung "sho-ts-o")."""
    i0, i1 = max(0, int(round(from_s * sr))), min(len(audio), int(round(to_s * sr)))
    n, hop = max(2, int(SIB_FRAME_S * sr)), max(1, int(SIB_HOP_S * sr))
    if i1 - i0 < n:
        raise ValueError(f"sibilant_end: {from_s:.3f}-{to_s:.3f} s is shorter than a frame")
    f = np.fft.rfftfreq(n, 1.0 / sr)
    hiss, voice = (f >= 4000) & (f <= 10000), (f >= 100) & (f <= 1500)
    win = np.hanning(n)
    rows = []
    for k in range(i0, i1 - n + 1, hop):
        sp = np.abs(np.fft.rfft(np.asarray(audio[k:k + n], dtype=np.float64) * win)) ** 2
        rows.append((k, sp.sum(), sp[hiss].sum(), sp[voice].sum()))
    loudest = max(r[1] for r in rows)
    if loudest <= 0:
        return None
    floor = loudest * 10 ** (SIB_FLOOR_DB / 10)
    runs: list[list] = []  # [first frame, last frame, clearest hiss over voice (dB), voiced frames before it]
    voiced = 0
    for k, tot, h, v in rows:
        if tot < floor:
            continue
        if v >= h:
            voiced += 1
            continue
        clear = 10 * np.log10(h / max(v, 1e-30))
        if runs and k - runs[-1][1] <= 3 * hop and voiced == 0:
            runs[-1][1], runs[-1][2] = k, max(runs[-1][2], clear)
        else:
            runs.append([k, k, clear, voiced])
        voiced = 0
    need = SIB_VOWEL_S / (hop / sr)
    # The voice after each hiss: what comes before the next one, or after the last.
    after = [runs[i + 1][3] for i in range(len(runs) - 1)] + ([voiced] if runs else [])
    # Clear hisses, and softer ones the vowel comes back after ("sho-ts-o-ts", owner 2026-12-12: a held vowel's breathy
    # fade has no voice after it); the voice before a dropped one counts towards the next kept one.
    kept, acc = [], 0
    for x, v_after in zip(runs, after):
        acc += x[3]
        if x[2] >= SIB_CLEAR_DB or (x[2] >= SIB_SOFT_DB and v_after >= need):
            kept.append([x[0], x[1], x[2], acc])
            acc = 0
    runs = kept
    if starts_with_hiss:
        # The word's own hiss ("sh") starts at the note, or a little before it (then only its tail is in the window, too
        # faint to count): only a hiss starting within SIB_ONSET_S of the window is it (owner 2026-12-12: taking the
        # first hiss found for it dropped the "ts" when the "sh" was not found).
        onset_end = i0 + SIB_ONSET_S * sr
        runs = [x for x in runs if x[0] > onset_end] if runs and runs[0][0] <= onset_end else runs
    after_vowel = [x for x in runs if x[3] >= need]
    if not after_vowel:
        return None
    # The first "s" after the vowel ends the word: SoulX may voice on after it and sing it again ("sho-ts-o-ts").
    return (after_vowel[0][1] + (n + hop) // 2) / sr  # the middle of the "s"'s last frame, plus half a hop


def stretch_to(audio: np.ndarray, sr: int, n_out: int) -> np.ndarray:
    """Mono audio time-stretched to exactly n_out samples, pitch kept: one Signalsmith process() call (the binding
    resets per call and removes its own latency, so output sample k is input sample k x factor)."""
    if n_out <= 0 or len(audio) == 0:
        raise ValueError(f"stretch: {len(audio)} samples to {n_out}")
    st = ps.Signalsmith.Stretch()
    st.preset(1, sr)
    st.setTimeFactor(len(audio) / n_out)
    y = st.process(np.ascontiguousarray(np.asarray(audio, dtype=np.float32)[None, :]))[0]
    if len(y) < n_out:
        raise ValueError(f"stretch: gave {len(y)} samples, want {n_out}")
    return np.asarray(y[:n_out], dtype=np.float32)


def fit_last_note(audio: np.ndarray, sr: int, note_start_s: float, written_end_s: float, fade_s: float,
                  next_start_s: float | None) -> tuple[np.ndarray, float]:
    """(audio, written end): unchanged when the release ends by next_start_s (or nothing follows); otherwise the last
    note (note_start_s to written_end_s) compressed so the new end plus fade_s is next_start_s, the factor never below
    MIN_LAST_NOTE_FACTOR. The audio before the note is kept as it is; what follows the note in the render (the rest
    SoulX was given) follows the compressed note."""
    if next_start_s is None or written_end_s + fade_s <= next_start_s:
        return audio, written_end_s
    span = written_end_s - note_start_s
    if span <= 0:
        raise ValueError(f"fit_last_note: the last note ({note_start_s:.3f}-{written_end_s:.3f} s) has no length")
    factor = max(MIN_LAST_NOTE_FACTOR, (next_start_s - fade_s - note_start_s) / span)
    if factor >= 1.0:
        return audio, written_end_s
    i0, i1 = int(round(note_start_s * sr)), int(round(written_end_s * sr))
    pad = int(round(STRETCH_CONTEXT_S * sr))
    lo, hi = max(0, i0 - pad), min(len(audio), i1 + pad)
    n_mid = int(round((i1 - i0) * factor))
    k0 = int(round((i0 - lo) * factor))
    k1 = int(round((hi - lo) * factor))
    seg = stretch_to(audio[lo:hi], sr, k1)
    mid = seg[k0:k0 + n_mid]
    y = np.concatenate([np.asarray(audio[:i0], dtype=np.float32), mid, np.asarray(audio[i1:], dtype=np.float32)])
    return y, (i0 + n_mid) / sr
