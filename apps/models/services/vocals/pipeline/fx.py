"""Vocal FX: word-painting effects on the sung lead take, rendered offline as short patches
(docs/superpowers/specs/2026-11-29-vocal-fx-design.md, section 3).

All audio is samples x channels, float32. The app plays the patches as clips on the take's lane:
- a replace patch covers section time [start_s - XFADE_S, end_s + XFADE_S] and is linearly crossfaded with the take over
  each XFADE_S handle, so its handles are either the dry take or the effect over audio that lines up with the take
  (every filter here is zero-phase, so the crossfade never combs);
- an add patch (lead-in stutter, delay throw, reverse swell, echo, reverb throw) plays on top of the whole take and
  starts and ends at silence. Its preview (and the "without" heard against it) runs from the patch's start, or an
  echo's copied words, to the later of the patch's end and the word's sung end; before the section start (a swell or a
  lead-in stutter rising into a word on beat 0, owner 2026-11-29) it plays the previous section's take at its place in
  the song (the section's "previous"), silence where none sang.

The effects (settings below, tuned against the spec's table):
- telephone: band-pass 300 Hz to 3.4 kHz (4th-order Butterworth, forward and back), light tanh saturation, the band-pass
  again (so the saturation's new harmonics stay in the band), level matched;
- underwater: low-pass at 800 Hz (4th order, forward and back) and a band-stop of -18 dB, half an octave wide, swept from
  200 Hz up to 800 Hz across the span (a smooth spectral mask on a short-time Fourier transform), level matched;
- word stutter ("d-d-dark"): the word's first 0.06 s from its onset (its consonant attack), played on each 1/16 note 3
  times (2 when the first note is under 3/4 of a beat), then the whole word time-compressed (Signalsmith Stretch, one
  call) into the rest of its time, so it ends where it ended;
- lead-in stutter (add): the word's first 0.06 s from its onset retriggered on each 1/16 note of the beat before the
  onset (short fades), slices only: the word itself plays from the take, on time;
- tape stop: the last half beat of the word read at a rate falling linearly from 1 to 0 (pitch and speed together), so
  it lasts a beat, faded out over the last 35 % of the fall;
- delay throw: the echoes only, dotted 1/8, 4 repeats 6 dB apart (the first 4 dB under the word), each repeat band-passed
  again (500 Hz to 4 kHz) so it darkens and thins as it fades, ping-ponged left and right on a stereo take;
- reverse swell: the word reversed, high-passed at 250 Hz, through a big reverb (wet only, room size 0.9), and the
  reverb tail reversed back, faded in over its first half: two beats of reverb rising into the word, ending at its
  onset, its last quarter (plain RMS) 3 dB under the word's loudness;
- echo: the line's last words copied into the gap after it, a whole number of 1/8 notes later, as a second voice:
  band-passed 400 Hz to 5 kHz, a short bright reverb, 4 dB under the words, panned 30 % right on a stereo take, then
  1.2 s of tail: the reverb and two further repeats a dotted 1/8 apart, each 6 dB fainter, faded to silence;
- reverb throw: the word (high-passed at 200 Hz) into a big bright reverb (about 5 s decay), wet only, its wash 3 dB
  under the word, at full level to the gap's end, then faded to silence 2 s later (under the next line);
- hard tune: a scoop into each note and a wide vibrato put on the voice, then its pitch snapped to the nearest note of
  the song's key with zero retune time, so both come out as stair steps (see hard_tune).
"""
from __future__ import annotations

import base64
import io
import json
import re
from functools import lru_cache
from pathlib import Path

import numpy as np
from pedalboard import Pedalboard, Reverb
from scipy.signal import butter, istft, sosfiltfilt, stft
import python_stretch as ps

from .levels import loud, match

SR = 44100
XFADE_S = 0.01

TELEPHONE_LOW_HZ, TELEPHONE_HIGH_HZ, TELEPHONE_ORDER, TELEPHONE_DRIVE = 300.0, 3400.0, 4, 1.5
UNDERWATER_LOW_PASS_HZ, UNDERWATER_ORDER = 800.0, 4
UNDERWATER_NOTCH_FROM_HZ, UNDERWATER_NOTCH_TO_HZ = 200.0, 800.0
UNDERWATER_NOTCH_DB, UNDERWATER_NOTCH_OCTAVES = -18.0, 0.5
STFT_N = 2048
# Both stutters (owner 2026-11-29): each slice is the word's first STUTTER_SLICE_S from its onset (the consonant attack:
# "d-d-d-dark", not "da-da-da"), faded out over STUTTER_FADE_OUT_S, one slice per 1/16 note (STUTTER_SLICES_PER_BEAT).
# Mirrored in the brain (moments.ts STUTTER_SLICE_SEC, SIXTEENTH_BEATS).
STUTTER_SLICES_PER_BEAT, STUTTER_SLICE_S, STUTTER_FADE_IN_S, STUTTER_FADE_OUT_S = 4, 0.06, 0.002, 0.003
WORD_STUTTER_REPEATS, WORD_STUTTER_SHORT_REPEATS = 3, 2
WORD_STUTTER_SHORT_BEATS = 0.75  # a first note under this many beats gets WORD_STUTTER_SHORT_REPEATS slices
# The word after the slices is played at most this many times faster (at 4x its timing drifted 3-14 ms; 2x keeps the
# voice natural). Mirrored in the brain's word-stutter rule.
WORD_STUTTER_MAX_FACTOR = 2.0
STRETCH_CONTEXT_S = 0.05  # audio either side of the word fed to the stretch with it, so its edges are not the stretch's
ECHO_LOW_HZ, ECHO_HIGH_HZ, ECHO_DB, ECHO_PAN = 400.0, 5000.0, -4.0, 0.3
# The echo rings on ECHO_TAIL_S after its copied words (owner 2026-11-29: a real echo, not a short blip): their reverb and
# ECHO_REPEATS further repeats ECHO_REPEAT_BEATS apart (a dotted 1/8), each ECHO_REPEAT_DB fainter and band-passed again,
# faded to silence at the tail's end. The copy must end by the gap's end; the tail may ring on past it, under the next
# line. Mirrored in the brain (moments.ts ECHO_TAIL_SEC).
ECHO_TAIL_S, ECHO_REPEATS, ECHO_REPEAT_BEATS, ECHO_REPEAT_DB = 1.2, 2, 0.75, -6.0
ECHO_REVERB = dict(room_size=0.5, damping=0.2, wet_level=0.35, dry_level=1.0, width=0.8)
# The reverb throw (owner 2026-11-29): about 5 s of decay (RT60), its wash over the THROW_LEVEL_S after the word THROW_DB
# under the word; full level to the gap's end, then faded to silence REVERB_THROW_OVERHANG_S later, under the next line.
# Mirrored in the brain (moments.ts REVERB_THROW_OVERHANG_SEC).
THROW_HIGH_PASS_HZ, THROW_DB, THROW_LEVEL_S, REVERB_THROW_OVERHANG_S = 200.0, -3.0, 0.5, 2.0
THROW_REVERB = dict(room_size=0.945, damping=0.1, wet_level=1.0, dry_level=0.0, width=1.0)
TAPE_STOP_BEATS, TAPE_FADE_FROM = 0.5, 0.65
# soulx.py RELEASE_SEC: SoulX sings every phrase with this much rest after its score, and the phrase's last sound (a
# final "s", its hiss, a fade) runs into it. A tape stop's span (silent after the stop) covers it, so no dry release is
# heard after the stop. Mirrored in the brain (moments.ts RELEASE_SEC).
TAPE_STOP_RELEASE_S = 0.3
DELAY_BEATS, DELAY_REPEATS, DELAY_FIRST_DB, DELAY_FEEDBACK_DB = 0.75, 4, -4.0, -6.0
DELAY_LOW_HZ, DELAY_HIGH_HZ, DELAY_PAN = 500.0, 4000.0, 0.6
WORD_FADE_IN_S, WORD_FADE_OUT_S = 0.005, 0.03
# SWELL_BEATS mirrored in the brain (moments.ts SWELL_BEATS: the swell rises into a word on a bar's first beat)
SWELL_BEATS, SWELL_HIGH_PASS_HZ, SWELL_DB, SWELL_FADE_IN, SWELL_FADE_OUT_S = 2.0, 250.0, -3.0, 0.5, 0.015
# Hard tune's deliberate pitch contour (owner 2026-11-29: a synthetic singer is already on pitch, so a plain hard tune is
# hardly heard): each note scoops up from HARD_TUNE_SCOOP_ST semitones under over HARD_TUNE_SCOOP_S, then a vibrato of
# +-HARD_TUNE_VIBRATO_ST semitones at HARD_TUNE_VIBRATO_HZ; snapped to the key, both come out as stair steps.
HARD_TUNE_SCOOP_ST, HARD_TUNE_SCOOP_S, HARD_TUNE_VIBRATO_HZ, HARD_TUNE_VIBRATO_ST = 1.5, 0.08, 5.5, 0.7
SCALES = {"major": (0, 2, 4, 5, 7, 9, 11), "minor": (0, 2, 3, 5, 7, 8, 10)}  # semitones from the tonic
HARD_TUNE_XFADE_PERIODS = 1  # where tuning starts or stops inside the voice, the tuned audio fades over a period
HARD_TUNE_LEVEL_S = 0.04  # the tuned audio's loudness follows the input's, measured over this (Hann) window
HARD_TUNE_MAX_OFF = 6.0  # semitones: a note sung further than this from its score note is tuned to the key only
HARD_TUNE_MAX_GAIN_DB = 6.0  # the level follower never lifts the tuned audio by more than this (it raises instead)
HARD_TUNE_MIN_CORR = 0.5  # a period whose best normalised correlation is under this is not periodic: left untuned
HARD_TUNE_SEARCH = 0.15  # each input period is found within +-15 % of the period before it (or the tracker's)
HARD_TUNE_TRACK_OFF = 9.0  # semitones: a measured period this far from the tracker's ends the run (an octave slip)
SWELL_REVERB = dict(room_size=0.9, damping=0.4, wet_level=1.0, dry_level=0.0, width=1.0)


def _check(x: np.ndarray, sr: int, name: str = "audio") -> np.ndarray:
    x = np.asarray(x)
    if x.ndim != 2:
        raise ValueError(f"vocal fx: the {name} must be samples x channels, got shape {x.shape}")
    if len(x) == 0:
        raise ValueError(f"vocal fx: the {name} is empty")
    if sr != SR:
        raise ValueError(f"vocal fx: the sample rate must be {SR} Hz (the takes' rate), got {sr}")
    return x


def _beat(bpm: float) -> float:
    if not bpm > 0:
        raise ValueError(f"vocal fx: the tempo must be positive, got {bpm} bpm")
    return 60.0 / bpm


def _word(word_start_s: float, word_end_s: float) -> None:
    if not word_end_s > word_start_s:
        raise ValueError(f"vocal fx: the word ends ({word_end_s} s) before it starts ({word_start_s} s)")


def _bounds(n_take: int, sr: int, start_s: float, end_s: float, handle_s: float) -> tuple[int, int]:
    """Sample indices of [start_s - handle_s, end_s + handle_s], which must lie inside the take."""
    if not end_s > start_s:
        raise ValueError(f"vocal fx: the span ends ({end_s} s) before it starts ({start_s} s)")
    a, b = int(round((start_s - handle_s) * sr)), int(round((end_s + handle_s) * sr))
    if a < 0 or b > n_take:
        raise ValueError(f"vocal fx: the span {start_s}-{end_s} s with {handle_s} s handles runs outside the take "
                         f"(0-{n_take / sr} s)")
    return a, b


def span(take: np.ndarray, start_s: float, end_s: float, handle_s: float = XFADE_S) -> np.ndarray:
    """The take (at SR) over [start_s - handle_s, end_s + handle_s]."""
    take = _check(take, SR, "take")
    a, b = _bounds(len(take), SR, start_s, end_s, handle_s)
    return take[a:b]


def match_level(wet: np.ndarray, dry: np.ndarray) -> np.ndarray:
    """wet scaled to dry's loudness (levels.loud: the RMS of the singing parts), float32."""
    return match(wet, dry, 0.0, name="vocal fx: level matching").astype(np.float32)  # raises when either is silent


def _filt(x: np.ndarray, sr: int, btype: str, hz, order: int) -> np.ndarray:
    """Zero-phase Butterworth (forward and back) along the samples."""
    return sosfiltfilt(butter(order, hz, btype=btype, fs=sr, output="sos"), np.asarray(x, dtype=np.float64), axis=0)


def _fade(x: np.ndarray, sr: int, fade_in_s: float, fade_out_s: float) -> np.ndarray:
    x = np.array(x, dtype=np.float64)
    i, o = min(len(x), int(round(fade_in_s * sr))), min(len(x), int(round(fade_out_s * sr)))
    if i:
        x[:i] *= np.linspace(0, 1, i)[:, None]
    if o:
        x[-o:] *= np.linspace(1, 0, o)[:, None]
    return x


def telephone(x: np.ndarray, sr: int) -> np.ndarray:
    """x: samples x channels. A 300 Hz to 3.4 kHz band-pass with light saturation, at x's loudness."""
    x = _check(x, sr)
    band = (TELEPHONE_LOW_HZ, TELEPHONE_HIGH_HZ)
    y = _filt(x, sr, "bandpass", band, TELEPHONE_ORDER)
    peak = np.abs(y).max()
    if peak == 0:
        raise ValueError("vocal fx: telephone: the span is silent in the telephone band")
    y = np.tanh(TELEPHONE_DRIVE * y / peak) / np.tanh(TELEPHONE_DRIVE) * peak
    y = _filt(y, sr, "bandpass", band, TELEPHONE_ORDER)
    return match_level(y, x)


def underwater(x: np.ndarray, sr: int) -> np.ndarray:
    """x: samples x channels. An 800 Hz low-pass and a band-stop sweeping from 200 Hz to 800 Hz across x, at x's
    loudness."""
    x = _check(x, sr)
    y = _filt(x, sr, "lowpass", UNDERWATER_LOW_PASS_HZ, UNDERWATER_ORDER)
    hop = STFT_N // 4
    f, t, z = stft(y, fs=sr, nperseg=STFT_N, noverlap=STFT_N - hop, axis=0)  # z: freqs x channels x frames
    pos = np.clip(t / (len(x) / sr), 0, 1)
    centre = UNDERWATER_NOTCH_FROM_HZ * (UNDERWATER_NOTCH_TO_HZ / UNDERWATER_NOTCH_FROM_HZ) ** pos  # per frame
    octaves = np.log2(np.maximum(f, 1.0)[:, None] / centre[None, :])
    depth = 1 - 10 ** (UNDERWATER_NOTCH_DB / 20)
    mask = 1 - depth * np.exp(-0.5 * (octaves / (UNDERWATER_NOTCH_OCTAVES / 2)) ** 2)
    _, w = istft(z * mask[:, None, :], fs=sr, nperseg=STFT_N, noverlap=STFT_N - hop, time_axis=-1, freq_axis=0)
    w = w.T[: len(x)]  # istft gives channels x samples
    if len(w) != len(x):
        raise ValueError(f"vocal fx: underwater: the resynthesis is {len(w)} samples, want {len(x)}")
    return match_level(w, x)


def _stretch(take: np.ndarray, sr: int, i0: int, i1: int, n_out: int) -> np.ndarray:
    """take[i0:i1] time-stretched to exactly n_out samples (pitch kept), sample-aligned: Signalsmith Stretch, one
    process() call (the binding resets per call and removes its own latency, so the output's sample k is the input's
    sample k x factor). It is fed STRETCH_CONTEXT_S of the take either side (as much as the take has), so the stretch's
    first and last block lie outside the word, and the word's part is cut out of the result."""
    factor = (i1 - i0) / n_out
    pad = int(round(STRETCH_CONTEXT_S * sr))
    lo, hi = max(0, i0 - pad), min(len(take), i1 + pad)
    st = ps.Signalsmith.Stretch()
    st.preset(take.shape[1], sr)
    st.setTimeFactor(factor)
    y = st.process(np.ascontiguousarray(take[lo:hi].T, dtype=np.float32)).T
    k0 = int(round((i0 - lo) / factor))
    if len(y) < k0 + n_out:
        raise ValueError(f"vocal fx: the time stretch gave {len(y)} samples, want at least {k0 + n_out}")
    return np.asarray(y[k0:k0 + n_out], dtype=np.float64)


def _slice(take: np.ndarray, sr: int, onset_s: float, fade_in_s: float) -> np.ndarray:
    """The take's first STUTTER_SLICE_S from onset_s, faded in over fade_in_s and out over STUTTER_FADE_OUT_S."""
    a, b = _bounds(len(take), sr, onset_s, onset_s + STUTTER_SLICE_S, 0.0)
    return _fade(take[a:b], sr, fade_in_s, STUTTER_FADE_OUT_S)


def word_stutter(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float, first_note_end_s: float,
                 bpm: float, onset_s: float) -> tuple[np.ndarray, float, float]:
    """"d-d-dark": the word's first STUTTER_SLICE_S from its onset (onset_s, inside its first note: the consonant
    attack) played on each 1/16 note from the onset, WORD_STUTTER_REPEATS times (WORD_STUTTER_SHORT_REPEATS when its
    first note, which ends at first_note_end_s, is under WORD_STUTTER_SHORT_BEATS), each faded out over
    STUTTER_FADE_OUT_S; then the whole word (from word_start_s) time-compressed into the rest of its time, from
    word_start_s + repeats x 1/16 note to word_end_s, so it ends where it ended. The first note must hold the repeats,
    and the word is played at most WORD_STUTTER_MAX_FACTOR times faster. word_start_s is the span's start (the onset
    less ONSET_LEAD_S in the stage). A replace patch: returns (patch, word_start_s, word_end_s), the patch over
    [word_start_s - XFADE_S, word_end_s + XFADE_S], the take itself at the handles; the first slice is the take from the
    handle on (no fade in). The compressed word crossfades into the take over its last XFADE_S, so where the voice goes on
    past the word (legato) the join is the take's own. At a tempo where a 1/16 note is shorter than ONSET_LEAD_S +
    STUTTER_SLICE_S (over 166 bpm), the last slice's fade-out overlaps the word's start, and they add."""
    take = _check(take, sr, "take")
    _word(word_start_s, word_end_s)
    beat = _beat(bpm)
    if not word_start_s < first_note_end_s <= word_end_s:
        raise ValueError(f"vocal fx: word stutter: the first note ends at {first_note_end_s} s, outside the word "
                         f"({word_start_s}-{word_end_s} s)")
    if not word_start_s <= onset_s < first_note_end_s:
        raise ValueError(f"vocal fx: word stutter: the onset {onset_s} s lies outside the word's first note "
                         f"({word_start_s}-{first_note_end_s} s)")
    step_s = beat / STUTTER_SLICES_PER_BEAT
    first_s = first_note_end_s - word_start_s
    repeats = WORD_STUTTER_SHORT_REPEATS if first_s < WORD_STUTTER_SHORT_BEATS * beat else WORD_STUTTER_REPEATS
    if first_s < repeats * step_s:
        raise ValueError(f"vocal fx: word stutter: the first note of the word at {word_start_s}-{word_end_s} s lasts "
                         f"{first_s:.3f} s, shorter than its {repeats} repeats of a 1/16 note ({repeats * step_s:.3f} s)")
    a, b = _bounds(len(take), sr, word_start_s, word_end_s, XFADE_S)
    w0, w1 = int(round(word_start_s * sr)), int(round(word_end_s * sr))
    left_s = word_end_s - word_start_s - repeats * step_s  # the time the whole word is compressed into
    if left_s * WORD_STUTTER_MAX_FACTOR < word_end_s - word_start_s - 1e-9:
        factor = f"{(word_end_s - word_start_s) / left_s:.2f} times" if left_s > 0 else "infinitely"
        raise ValueError(f"vocal fx: word stutter: the word at {word_start_s}-{word_end_s} s would be played {factor} "
                         f"faster after its {repeats} repeats, over the limit {WORD_STUTTER_MAX_FACTOR:g}")
    body = int(round((word_start_s + repeats * step_s) * sr))
    h = int(round(XFADE_S * sr))
    if w1 - body < h:
        raise ValueError(f"vocal fx: word stutter: the word at {word_start_s}-{word_end_s} s leaves "
                         f"{(w1 - body) / sr:.4f} s after its {repeats} repeats, shorter than the {XFADE_S} s it "
                         f"crossfades into the take over")
    patch = np.array(take[a:b], dtype=np.float64)
    patch[w0 - a:w1 - a] = 0.0
    on = int(round(onset_s * sr))
    first = _slice(take, sr, onset_s, 0.0)  # the take from the word's start through its first slice: no fade in
    patch[w0 - a:on - a] = take[w0:on]
    patch[on - a:on - a + len(first)] += first
    piece = _slice(take, sr, onset_s, STUTTER_FADE_IN_S)
    for k in range(1, repeats):
        at = int(round((onset_s + k * step_s) * sr)) - a
        patch[at:at + len(piece)] += piece
    word = _fade(_stretch(take, sr, w0, w1, w1 - body), sr, STUTTER_FADE_IN_S, 0.0)
    ramp = np.linspace(0, 1, h)[:, None]
    word[-h:] = word[-h:] * (1 - ramp) + take[w1 - h:w1] * ramp
    patch[body - a:w1 - a] += word
    return patch.astype(np.float32), word_start_s, word_end_s


def stutter(take: np.ndarray, sr: int, onset_s: float, bpm: float) -> tuple[np.ndarray, float, float]:
    """The lead-in stutter, an add patch: the word's first STUTTER_SLICE_S from its onset (onset_s) retriggered on each
    1/16 note of the beat before the onset (STUTTER_SLICES_PER_BEAT slices), slices only (the word itself plays from the
    take, on time). Returns (patch, start_s, end_s): start_s is a beat before the onset and may be negative (the beat
    lies in the previous section), end_s the onset. A tempo whose 1/16 note is shorter than STUTTER_SLICE_S (over
    250 bpm) raises."""
    take = _check(take, sr, "take")
    beat = _beat(bpm)
    step_s = beat / STUTTER_SLICES_PER_BEAT
    start_s, end_s = onset_s - beat, onset_s
    if step_s < STUTTER_SLICE_S:
        raise ValueError(f"vocal fx: stutter: at {bpm:g} bpm a 1/16 note ({step_s:.3f} s) is shorter than a slice "
                         f"({STUTTER_SLICE_S} s), so the last slice would run into the word")
    piece = _slice(take, sr, onset_s, STUTTER_FADE_IN_S)
    on, p0 = int(round(onset_s * sr)), int(round(start_s * sr))
    patch = np.zeros((on - p0 + len(piece), take.shape[1]))
    for k in range(STUTTER_SLICES_PER_BEAT):
        at = int(round((start_s + k * step_s) * sr)) - p0
        patch[at:at + len(piece)] += piece
    if np.any(patch[on - p0:]):
        raise ValueError(f"vocal fx: stutter: the slices run past the word's onset ({onset_s} s)")
    return patch[:on - p0].astype(np.float32), start_s, end_s


def tape_stop(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float,
              bpm: float) -> tuple[np.ndarray, float, float]:
    """The word's last half beat slowed to a stop (the read rate falls linearly from 1 to 0, so pitch and speed fall
    together and the half beat lasts a whole beat). word_end_s is where the voice stops singing the word. Returns
    (patch, start_s, end_s): start_s is where the slowing starts; the slowing stops a beat later and the patch is silent
    from there to end_s, which is at least TAPE_STOP_RELEASE_S after word_end_s (the word's release must not come
    back dry after the stop)."""
    take = _check(take, sr, "take")
    _word(word_start_s, word_end_s)
    source_s = TAPE_STOP_BEATS * _beat(bpm)
    if word_end_s - word_start_s < source_s:
        raise ValueError(f"vocal fx: tape stop: the word at {word_start_s}-{word_end_s} s is shorter than the "
                         f"{source_s} s (half a beat) it slows")
    fall_s = 2 * source_s  # reading at a rate falling linearly to 0 consumes half the time it takes
    start_s = word_end_s - source_s
    end_s = max(start_s + fall_s, word_end_s + TAPE_STOP_RELEASE_S)
    a, b = _bounds(len(take), sr, start_s, end_s, XFADE_S)
    t = (a + np.arange(b - a)) / sr
    u = np.clip(t - start_s, 0, fall_s)
    pos = np.where(t < start_s, t, start_s + u - u * u / (2 * fall_s)) * sr  # source sample read at each output sample
    idx = np.arange(len(take))
    out = np.stack([np.interp(pos, idx, take[:, c].astype(np.float64)) for c in range(take.shape[1])], axis=1)
    p = (t - start_s) / fall_s
    g = np.where(p < TAPE_FADE_FROM, 1.0,
                 0.5 * (1 + np.cos(np.pi * np.clip((p - TAPE_FADE_FROM) / (1 - TAPE_FADE_FROM), 0, 1))))
    g[p >= 1] = 0.0
    return (out * g[:, None]).astype(np.float32), start_s, end_s


def _word_audio(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float) -> np.ndarray:
    _word(word_start_s, word_end_s)
    a, b = _bounds(len(take), sr, word_start_s, word_end_s, 0.0)
    w = _fade(take[a:b], sr, WORD_FADE_IN_S, WORD_FADE_OUT_S)
    if not np.isfinite(loud(w)):
        raise ValueError(f"vocal fx: the word at {word_start_s}-{word_end_s} s is silent (nothing above -60 dBFS)")
    return w


def delay_throw(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float, bpm: float) -> np.ndarray:
    """The echoes of the word only (no direct sound): dotted 1/8, DELAY_REPEATS repeats, band-passed and decaying.
    The patch starts at word_start_s and plays on top of the take."""
    take = _check(take, sr, "take")
    delay = int(round(DELAY_BEATS * _beat(bpm) * sr))
    word = _word_audio(take, sr, word_start_s, word_end_s)
    out = np.zeros((delay * DELAY_REPEATS + len(word), take.shape[1]))
    band = _filt(word, sr, "bandpass", (DELAY_LOW_HZ, DELAY_HIGH_HZ), 2)
    if not np.isfinite(loud(band)):
        raise ValueError(f"vocal fx: delay throw: the word at {word_start_s}-{word_end_s} s is silent between "
                         f"{DELAY_LOW_HZ} and {DELAY_HIGH_HZ} Hz (nothing above -60 dBFS)")
    echo = match(band, word, DELAY_FIRST_DB, "delay throw")
    for k in range(1, DELAY_REPEATS + 1):
        if k > 1:
            echo = _filt(echo, sr, "bandpass", (DELAY_LOW_HZ, DELAY_HIGH_HZ), 2) * 10 ** (DELAY_FEEDBACK_DB / 20)
        e = echo
        if take.shape[1] == 2:  # ping-pong: odd repeats lean left, even ones right (equal power)
            side = -DELAY_PAN if k % 2 else DELAY_PAN
            ang = (side + 1) * np.pi / 4
            e = echo * np.array([np.cos(ang), np.sin(ang)]) * np.sqrt(2)
        out[k * delay:k * delay + len(word)] += e
    return _fade(out, sr, 0.0, WORD_FADE_OUT_S).astype(np.float32)


def reverse_swell(take: np.ndarray, sr: int, onset_s: float, word_end_s: float,
                  bpm: float) -> tuple[np.ndarray, float]:
    """The word (from its onset, onset_s) reversed through a big reverb, then reversed back: SWELL_BEATS of reverb
    rising into the word and ending at its onset. Returns (patch, start_s); start_s may be negative (before the section
    start)."""
    take = _check(take, sr, "take")
    tail = int(round(SWELL_BEATS * _beat(bpm) * sr))
    word = _word_audio(take, sr, onset_s, word_end_s)
    rev = _filt(word[::-1], sr, "highpass", SWELL_HIGH_PASS_HZ, 2)
    padded = np.concatenate([rev, np.zeros((tail, take.shape[1]))])
    wet = Pedalboard([Reverb(**SWELL_REVERB)])(np.ascontiguousarray(padded.T, dtype=np.float32), sr).T
    swell = np.array(wet[len(rev):len(rev) + tail][::-1], dtype=np.float64)
    ramp = int(round(SWELL_FADE_IN * tail))
    swell[:ramp] *= (np.linspace(0, 1, ramp) ** 2)[:, None]
    swell = _fade(swell, sr, 0.0, SWELL_FADE_OUT_S)
    # level on the plain RMS of the last quarter (no -60 dBFS gate: a quiet, low word's tail may sit under it)
    top = float(np.sqrt(np.mean(np.square(swell[-tail // 4:]))))
    if not (np.isfinite(top) and top > 0):
        raise ValueError(f"vocal fx: reverse swell: the reverb of the word at {onset_s}-{word_end_s} s is silent")
    swell = swell * (loud(word) / top * 10 ** (SWELL_DB / 20))
    return swell.astype(np.float32), onset_s - tail / sr


def _pan(x: np.ndarray, side: float) -> np.ndarray:
    """x (stereo) panned equal power to `side` (-1 left, +1 right), at the same total loudness."""
    ang = (side + 1) * np.pi / 4
    return x * np.array([np.cos(ang), np.sin(ang)]) * np.sqrt(2)


def _delayed(x: np.ndarray, n: int) -> np.ndarray:
    """x moved n samples later, same length (what moves past the end is cut)."""
    y = np.zeros_like(x)
    if n < len(x):  # a repeat moved past the end lies wholly after the tail: none of it is heard
        y[n:] = x[:len(x) - n]
    return y


def echo(take: np.ndarray, sr: int, words_start_s: float, words_end_s: float, gap_start_s: float,
         bpm: float) -> tuple[np.ndarray, float, float]:
    """The words at [words_start_s, words_end_s] copied into the gap after them, as a second voice: band-passed (400 Hz
    to 5 kHz), a short bright reverb of their own, ECHO_DB under the words, panned ECHO_PAN right on a stereo take, and
    ECHO_TAIL_S of tail after the copy: the reverb ringing and ECHO_REPEATS further repeats ECHO_REPEAT_BEATS apart, each
    ECHO_REPEAT_DB fainter than the one before and band-passed again, at full level through the copy and faded (a half
    cosine) to silence at the tail's end.
    The copy is moved a whole number of 1/8 notes later from words_start_s (the words' refined start: their onset less
    ONSET_LEAD_S), the fewest that start it at or after gap_start_s, so it keeps its rhythm and its place on the beat
    grid (its start itself is not snapped to the grid). Returns (patch, start_s, copy_end_s): the copy ends at
    copy_end_s, the patch ECHO_TAIL_S later."""
    take = _check(take, sr, "take")
    if gap_start_s < words_end_s:
        raise ValueError(f"vocal fx: echo: the gap starts ({gap_start_s} s) before the words end ({words_end_s} s)")
    beat = _beat(bpm)
    words = _word_audio(take, sr, words_start_s, words_end_s)
    band = _filt(words, sr, "bandpass", (ECHO_LOW_HZ, ECHO_HIGH_HZ), 2)
    if not np.isfinite(loud(band)):
        raise ValueError(f"vocal fx: echo: the words at {words_start_s}-{words_end_s} s are silent between "
                         f"{ECHO_LOW_HZ} and {ECHO_HIGH_HZ} Hz (nothing above -60 dBFS)")
    tail = int(round(ECHO_TAIL_S * sr))
    padded = np.concatenate([band, np.zeros((tail, take.shape[1]))])
    wet = np.array(Pedalboard([Reverb(**ECHO_REVERB)])(np.ascontiguousarray(padded.T, dtype=np.float32), sr).T,
                   dtype=np.float64)
    wet = wet * (loud(words) / loud(wet[:len(words)]) * 10 ** (ECHO_DB / 20))  # the copy alone sets the level
    out, rep = wet.copy(), wet
    for k in range(1, ECHO_REPEATS + 1):  # the reverb is linear: a repeat is the copy's reverb, later and fainter
        rep = _filt(rep, sr, "bandpass", (ECHO_LOW_HZ, ECHO_HIGH_HZ), 2) * 10 ** (ECHO_REPEAT_DB / 20)
        out += _delayed(rep, int(round(k * ECHO_REPEAT_BEATS * beat * sr)))
    if take.shape[1] == 2:
        out = _pan(out, ECHO_PAN)
    u = np.clip((np.arange(len(out)) - len(words)) / (tail - 1), 0, 1)
    out = out * (0.5 * (1 + np.cos(np.pi * u)))[:, None]
    eighth = beat / 2
    start_s = words_start_s + float(np.ceil((gap_start_s - words_start_s) / eighth - 1e-9) * eighth)
    return out.astype(np.float32), start_s, start_s + len(words) / sr


def reverb_throw(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float, gap_end_s: float,
                 bpm: float) -> tuple[np.ndarray, float, float]:
    """The word into a big bright reverb (THROW_REVERB, about 5 s decay), wet only, its wash over the THROW_LEVEL_S
    after the word THROW_DB under the word; at full level to gap_end_s (where the next line starts), then faded (a half
    cosine) to silence REVERB_THROW_OVERHANG_S later, under the next line. Returns (patch, word_start_s, end_s), end_s
    being gap_end_s + REVERB_THROW_OVERHANG_S."""
    take = _check(take, sr, "take")
    _beat(bpm)
    if gap_end_s < word_end_s:
        raise ValueError(f"vocal fx: reverb throw: the gap after the word ends ({gap_end_s} s) before the word does "
                         f"({word_end_s} s)")
    end_s = gap_end_s + REVERB_THROW_OVERHANG_S
    word = _word_audio(take, sr, word_start_s, word_end_s)
    a = int(round(word_start_s * sr))
    padded = np.zeros((int(round(end_s * sr)) - a, take.shape[1]))
    padded[:len(word)] = _filt(word, sr, "highpass", THROW_HIGH_PASS_HZ, 2)
    wet = np.array(Pedalboard([Reverb(**THROW_REVERB)])(np.ascontiguousarray(padded.T, dtype=np.float32), sr).T,
                   dtype=np.float64)
    top = loud(wet[len(word):len(word) + int(round(THROW_LEVEL_S * sr))])
    if not np.isfinite(top):
        raise ValueError(f"vocal fx: reverb throw: the reverb of the word at {word_start_s}-{word_end_s} s is silent")
    wet = wet * (loud(word) / top * 10 ** (THROW_DB / 20))
    g = int(round(gap_end_s * sr)) - a  # the fade starts at the gap's end
    u = np.clip((np.arange(len(wet)) - g) / (len(wet) - 1 - g), 0, 1)
    return (wet * (0.5 * (1 + np.cos(np.pi * u)))[:, None]).astype(np.float32), word_start_s, end_s


@lru_cache(maxsize=1)
def _tracker():
    from .transcribe import PitchTracker

    return PitchTracker()


def _scale(key) -> tuple[int, ...]:
    """The pitch classes (0 = C .. 11 = B, sorted) of a key {"tonic": 0-11, "mode": "major" | "minor"}."""
    if not isinstance(key, dict) or set(key) != {"tonic", "mode"}:
        raise ValueError(f"vocal fx: the key must be {{'tonic': 0-11, 'mode': 'major' or 'minor'}}, got {key!r}")
    tonic, mode = key["tonic"], key["mode"]
    if isinstance(tonic, bool) or not isinstance(tonic, int) or not 0 <= tonic <= 11:
        raise ValueError(f"vocal fx: the key's tonic must be a pitch class, a whole number 0 (C) to 11 (B), got {tonic!r}")
    if mode not in SCALES:
        raise ValueError(f"vocal fx: the key's mode must be one of {sorted(SCALES)}, got {mode!r}")
    return tuple(sorted((tonic + i) % 12 for i in SCALES[mode]))


def _snap(midi: np.ndarray, scale: tuple[int, ...], extra: np.ndarray | None = None) -> np.ndarray:
    """Each (fractional) MIDI pitch moved to the nearest allowed note, the lower one on a tie. Allowed: the notes of the
    scale (pitch classes) and, where `extra` (one MIDI note per pitch, NaN for none) has one, that note too (the score's
    note playing then: a melody note outside the key stays on its pitch)."""
    near = np.floor(midi)[:, None] + np.arange(-2, 4)[None, :]  # a diatonic scale's notes are at most 2 apart
    ok = np.isin(np.mod(near, 12), scale)
    if extra is not None:
        ok |= near == np.asarray(extra, dtype=np.float64)[:, None]  # NaN equals nothing
    dist = np.where(ok, np.abs(near - midi[:, None]), np.inf)
    return near[np.arange(len(midi)), np.argmin(dist, axis=1)]  # argmin takes the first, the lower, on a tie


def _contour(n: int, notes, offset: int) -> np.ndarray:
    """Hard tune's deliberate pitch contour in semitones, per sample of a signal of n samples whose sample `offset` is
    the notes' time 0: inside each note, a scoop rising linearly from HARD_TUNE_SCOOP_ST under over HARD_TUNE_SCOOP_S,
    then a vibrato of +-HARD_TUNE_VIBRATO_ST at HARD_TUNE_VIBRATO_HZ (from the scoop's end, rising first); 0 elsewhere."""
    c = np.zeros(n)
    for start, end, _ in notes:
        i0, i1 = offset + int(round(start * SR)), offset + int(round(end * SR))
        u = (np.arange(i0, i1) - i0) / SR
        scoop = -HARD_TUNE_SCOOP_ST * (1 - np.clip(u / HARD_TUNE_SCOOP_S, 0, 1))
        vib = HARD_TUNE_VIBRATO_ST * np.sin(2 * np.pi * HARD_TUNE_VIBRATO_HZ * np.maximum(u - HARD_TUNE_SCOOP_S, 0))
        c[i0:i1] = scoop + vib
    return c


def _key_target(marks: np.ndarray, contour: np.ndarray, scale: tuple[int, ...], note_of: np.ndarray,
                n: int) -> np.ndarray:
    """The target pitch (Hz) per sample over a run of analysis marks (NaN elsewhere, n samples): the voice's own pitch
    there (its period, measured mark to mark, interpolated between the periods' centres) plus the contour, snapped to the
    nearest note of the scale or the score note playing then (note_of, MIDI per sample, NaN outside the notes and under
    a note sung far from its score note; coordinator's ruling 2026-11-29: a chromatic melody note keeps its pitch). Zero retune time: the target jumps where
    the snapped note changes."""
    periods = np.diff(marks)
    centres = (marks[1:] + marks[:-1]) / 2
    idx = np.arange(int(np.floor(marks[0])), int(np.ceil(marks[-1])) + 1)
    sung = 69 + 12 * np.log2(SR / np.interp(idx, centres, periods) / 440)
    out = np.full(n, np.nan)
    out[idx] = 440 * 2 ** ((_snap(sung + contour[idx], scale, note_of[idx]) - 69) / 12)
    return out


def _notes(notes, seconds: float) -> list[tuple[float, float, int]]:
    if not notes:
        raise ValueError("vocal fx: hard tune: no notes given")
    out = []
    for start, end, midi in notes:
        if not end > start:
            raise ValueError(f"vocal fx: hard tune: the note {midi} ends ({end} s) before it starts ({start} s)")
        if start < 0 or end > seconds:
            raise ValueError(f"vocal fx: hard tune: the note {midi} at {start}-{end} s lies outside the span "
                             f"(0-{seconds} s)")
        if start < XFADE_S - 0.5 / SR or end > seconds - XFADE_S + 0.5 / SR:
            raise ValueError(f"vocal fx: hard tune: the note ({start}, {end}, {midi}) covers the span's {XFADE_S} s "
                             f"handles (0-{XFADE_S} s or {seconds - XFADE_S:g}-{seconds:g} s), which stay dry")
        if int(midi) != midi:
            raise ValueError(f"vocal fx: hard tune: the note at {start}-{end} s has a pitch {midi} that is not a "
                             f"whole MIDI note")
        out.append((float(start), float(end), int(midi)))
    out.sort()
    for (s0, e0, m0), (s1, e1, m1) in zip(out, out[1:]):
        if s1 < e0:
            raise ValueError(f"vocal fx: hard tune: the notes {m0} at {s0}-{e0} s and {m1} at {s1}-{e1} s overlap")
    return out


def _marks(mono: np.ndarray, a: int, b: int, guide: np.ndarray) -> list[np.ndarray]:
    """Analysis marks over mono[a:b], one input period apart (fractional samples), as runs of periodic audio: each next
    mark is where the waveform best repeats the period starting at the last one (normalised cross-correlation, refined
    to a fraction of a sample). So the marks follow the true period, vibrato included, not the tracker's smoothed,
    slightly biased reading.
    The lag is searched within HARD_TUNE_SEARCH of the period just measured: the waveform's own last period follows a
    scoop, a fall or a step between notes period by period, where the pitch tracker's 16 ms frames lag behind it (or
    call the audio unvoiced). The tracker's period (`guide`) starts each run, and is searched around again when the
    measured period's search fails; a measured period more than HARD_TUNE_TRACK_OFF semitones from the guide ends the
    run (an octave slip of the search).
    A period that cannot be measured ends the run, and the next run starts a guide period later (the audio between is
    left untuned, as unvoiced audio is): its best correlation is under HARD_TUNE_MIN_CORR (breath, noise), or the best
    lag is at the edge of the search window around the guide."""
    runs, marks, m, last = [], [float(a)], float(a), None

    def search(i: int, p0: float):
        lo, hi = int(np.floor(p0 * (1 - HARD_TUNE_SEARCH))), int(np.ceil(p0 * (1 + HARD_TUNE_SEARCH)))
        w = int(round(p0))
        ref = mono[i:i + w]
        seg = mono[i + lo - 1:i + hi + 2 + w]
        win = np.lib.stride_tricks.sliding_window_view(seg, w)  # lags lo-1 .. hi+1
        num = win @ ref
        den = np.sqrt(np.sum(win * win, axis=1) * np.dot(ref, ref))
        r = np.divide(num, den, out=np.zeros_like(num), where=den > 0)  # silence repeats nothing: correlation 0
        k = 1 + int(np.argmax(r[1:-1]))
        if r[k] < HARD_TUNE_MIN_CORR or k in (1, len(r) - 2):
            return None
        d = r[k - 1] - 2 * r[k] + r[k + 1]
        frac = 0.5 * (r[k - 1] - r[k + 1]) / d if d < 0 else 0.0
        return lo - 1 + k + frac

    while True:
        i = int(round(m))
        pg = SR / guide[i]
        p = search(i, last) if last is not None else None
        if p is None:
            p = search(i, pg)
        if p is not None and abs(12 * np.log2(p / pg)) > HARD_TUNE_TRACK_OFF:
            p = None
        if p is None:
            runs.append(np.array(marks))
            last = None
            m = m + pg
            if m >= b:
                return runs
            marks = [m]
            continue
        last = p
        m = m + p
        if m >= b:
            runs.append(np.array(marks))
            return runs
        marks.append(m)


def _grain(x: np.ndarray, centre: float, at: float, half: int) -> tuple[int, np.ndarray]:
    """The grain of x centred on `centre` (fractional), Hann-windowed over +-half samples, laid on the output grid
    centred on `at` (fractional): (first output index, samples x channels)."""
    i0 = int(np.floor(at)) - half
    u = np.arange(i0, i0 + 2 * half + 2) - at  # output offsets from the grain's centre
    w = np.where(np.abs(u) < half, 0.5 * (1 + np.cos(np.pi * u / half)), 0.0)
    pos = centre + u
    j = np.floor(pos).astype(int)
    f = (pos - j)[:, None]
    return i0, (x[j] * (1 - f) + x[j + 1] * f) * w[:, None]


def _psola(x: np.ndarray, marks: np.ndarray, target_hz: np.ndarray) -> tuple[np.ndarray, int, int]:
    """Pitch-synchronous overlap-add over a run of analysis marks (at least three): grains two input periods long
    (Hann) cut at the marks, laid down one target period apart (zero retune time: the spacing follows target_hz sample
    by sample), each scaled by (target period / input period) so the overlap keeps the level. Returns (tuned audio over
    x, first and last sample where it is complete). x is padded by the caller, so every grain lies inside it."""
    periods = np.diff(marks)
    y = np.zeros_like(x)
    s = marks[0]
    while s <= marks[-1]:
        j = int(np.clip(np.searchsorted(marks, s), 1, len(marks) - 1))
        j = j if marks[j] - s < s - marks[j - 1] else j - 1
        p_in = periods[min(j, len(periods) - 1)]
        p_out = SR / target_hz[int(round(s))]
        i0, g = _grain(x, marks[j], s, int(round(p_in)))
        y[i0:i0 + len(g)] += g * (p_out / p_in)
        last = s
        s += p_out
    return y, int(np.ceil(marks[0])), int(np.floor(last))


def _follow_level(y: np.ndarray, x: np.ndarray, lo: int, hi: int, pad: int) -> np.ndarray:
    """y over [lo, hi] scaled so its loudness (RMS over a HARD_TUNE_LEVEL_S Hann window, all channels) follows x's:
    re-pitched grains no longer sit on the voice's harmonics, so PSOLA loses a little level, more the larger the
    shift. A lift of more than HARD_TUNE_MAX_GAIN_DB raises (pad: x's padding, to name the time)."""
    box = np.hanning(int(round(HARD_TUNE_LEVEL_S * SR)))
    box /= box.sum()
    c = (len(box) - 1) // 2  # "full" convolution trimmed to the run, centred (also when the run is shorter than box)
    ex = np.sqrt(np.convolve(np.mean(x[lo:hi + 1] ** 2, axis=1), box)[c:c + hi + 1 - lo])
    ey = np.sqrt(np.convolve(np.mean(y[lo:hi + 1] ** 2, axis=1), box)[c:c + hi + 1 - lo])
    if not (ey > 0).all():
        at = (lo + np.argmin(ey) - pad) / SR
        raise ValueError(f"vocal fx: hard tune: the tuned audio is silent around {at:.3f} s while the voice is not")
    gain = ex / ey
    worst = int(np.argmax(gain))
    if 20 * np.log10(gain[worst]) > HARD_TUNE_MAX_GAIN_DB:
        raise ValueError(f"vocal fx: hard tune: at {(lo + worst - pad) / SR:.3f} s the tuned audio is "
                         f"{20 * np.log10(gain[worst]):.1f} dB under the voice, more than the "
                         f"{HARD_TUNE_MAX_GAIN_DB:g} dB the level follower may lift")
    y = y.copy()
    y[lo:hi + 1] *= gain[:, None]
    return y


def hard_tune(x: np.ndarray, sr: int, notes, key) -> tuple[np.ndarray, list[tuple[int, float]]]:
    """x: samples x channels, a span with its XFADE_S handles. notes: [(start_s, end_s, midi)] relative to x's start.
    key: the song's key, {"tonic": 0-11, "mode": "major" | "minor"}. Returns (the tuned audio, the far notes): each
    note sung more than HARD_TUNE_MAX_OFF semitones from its score note, as (its index in notes, its median sung
    pitch in MIDI).

    The "Believe" warble (owner 2026-11-29): a synthetic singer is already on pitch, so snapping it to its notes is hardly
    heard. So a deliberate pitch contour is put on the voice inside each note (_contour: a scoop up from
    HARD_TUNE_SCOOP_ST semitones under over HARD_TUNE_SCOOP_S, then a +-HARD_TUNE_VIBRATO_ST vibrato at
    HARD_TUNE_VIBRATO_HZ), and the result is snapped with zero retune time (_key_target) to the nearest allowed note: the
    notes of the song's key, plus the score's note playing at that moment (so a melody note outside the key stays where
    the melody has it, while the scoop and vibrato around it step through the key's notes): the scoop and the vibrato's peaks (where the next note of the scale is a semitone
    away) come out as stair steps, and so does any glide of the voice between notes. The pitch snapped is the voice's own,
    measured period by period (_marks), so where the singer moves the output steps through the scale's notes.

    The notes say where the voice is tuned and where each scoop starts. A note whose median sung pitch (over its voiced
    frames) is more than HARD_TUNE_MAX_OFF semitones from its score note was sung differently from the score (the
    owner's run 2026-11-29: SoulX sang a 9-semitone drop as a step up): it is still tuned, but to the key's notes only
    (its score note is not allowed there, as a real Auto-Tune knows no score), and it is returned among the far notes
    so the caller can say so; it is not an error (coordinator's ruling 2026-11-29). A pitch tracker's octave slip on a
    few frames is a tracking artefact, so inside a note the tracker's reading is moved by whole octaves to the one
    nearest the note before it (for a far note, nearest its median sung pitch) guides the period search; it moves
    nothing.
    If nothing at all could be tuned (every note over silence, breath or audio too short to hold three periods), that
    raises; one such note among others is fine (a syllable may be only consonants). Aperiodic moments (consonants,
    breaths: the period search finds no period there, whatever the tracker says), and moments no note covers (the
    handles, as the caller passes them), are x itself; where tuning starts or stops inside the voice, the tuned audio
    crossfades with x over one period. The output is sample-aligned with x (no latency); its loudness follows x's over
    40 ms windows (_follow_level), so the span is not level matched as a whole (that would alter the untouched handles).

    Pitch: SwiftF0 (pipeline.transcribe.PitchTracker, 16 ms frames) says where the voice is pitched and roughly at what
    pitch; it is steady to a few cents on sung tones, so RMVPE is not needed. Each input period is then located in the
    waveform itself (_marks), since SwiftF0 reads a few cents off and smooths vibrato to about half its depth.

    Shifting: our own TD-PSOLA (pitch-synchronous overlap-add, _psola), not python_stretch. The python_stretch 0.3.1
    binding (Signalsmith Stretch) resets on every process() call (each call is a separate, latency-compensated
    stretch), so a per-block transpose cannot be streamed through it, and independently stretched blocks do not line up
    in phase (they comb when overlapped); it also has no formant control. PSOLA moves the period without resampling the
    grains, so the formants (the vowel's colour) are kept, and its output lines up with its input by construction."""
    x = _check(x, sr)
    scale = _scale(key)
    notes = _notes(notes, len(x) / sr)
    from .transcribe import to_mono16k

    times, midi = _tracker().track(to_mono16k(x.mean(axis=1), sr))
    t = np.arange(len(x)) / sr
    voiced = np.isfinite(midi)
    if not voiced.any():
        raise ValueError("vocal fx: hard tune: no pitched singing found in the span")
    sung = np.interp(t, times[voiced], midi[voiced])
    far = []
    note_of = np.full(len(x), np.nan)  # the score note per sample (NaN outside the notes): where to tune
    allowed = np.full(len(x), np.nan)  # the score note allowed besides the key's notes (NaN: none, a far note)
    fold_to = np.full(len(x), np.nan)  # the pitch the tracker's octave slips are folded towards
    for i, (start, end, m) in enumerate(notes):
        on = voiced & (times >= start) & (times < end)
        median = float(np.median(midi[on])) if on.any() else None
        i0, i1 = int(round(start * sr)), int(round(end * sr))
        note_of[i0:i1] = m
        if median is not None and abs(median - m) > HARD_TUNE_MAX_OFF:
            far.append((i, median))
            fold_to[i0:i1] = median
        else:
            allowed[i0:i1] = m
            fold_to[i0:i1] = m
    # Every moment inside a note is tuned where its audio is periodic (_marks decides, period by period): the tracker
    # calls fast pitch changes unvoiced (on SoulX takes, up to 100 ms of a step between notes at full level), and those
    # are the moments a hard tune is heard at.
    active = np.isfinite(note_of)
    # octave slips are folded to the note frame by frame, before interpolating (an interpolated slip has in-between
    # pitches that no folding can repair)
    at = np.clip(np.round(times * sr).astype(int), 0, len(x) - 1)
    frame_note = fold_to[at]
    folded = np.where(np.isfinite(frame_note), midi + 12 * np.round((frame_note - midi) / 12), midi)
    guided = np.where(active, np.interp(t, times[voiced], folded[voiced]), sung)

    # the longest input period, in samples: a measured period may drift up to HARD_TUNE_TRACK_OFF under the guide
    longest = sr / (440 * 2 ** ((guided.min() - HARD_TUNE_TRACK_OFF - 69) / 12))
    pad = int(np.ceil(2.3 * longest)) + 4
    xp = np.pad(np.asarray(x, dtype=np.float64), ((pad, pad), (0, 0)))
    mono = xp.mean(axis=1)
    guide = np.pad(440 * 2 ** ((guided - 69) / 12), pad, mode="edge")
    contour = _contour(len(xp), notes, pad)
    allowed_pad = np.pad(allowed, pad, constant_values=np.nan)
    out = xp.copy()
    tuned_any = False
    edges = np.flatnonzero(np.diff(np.concatenate([[0], active.astype(np.int8), [0]])))
    for a, b in zip(edges[::2] + pad, edges[1::2] + pad):
        for marks in _marks(mono, a, b, guide):
            if len(marks) < 3:
                continue  # fewer than three periods: nothing to tune here
            y, lo, hi = _psola(xp, marks, _key_target(marks, contour, scale, allowed_pad, len(xp)))
            k0, k1 = (int(round(HARD_TUNE_XFADE_PERIODS * SR / guide[i])) for i in (lo, hi))
            if hi - lo < k0 + k1:
                continue  # too short to fade in and out: nothing to tune here
            y = _follow_level(y, xp, lo, hi, pad)
            c = np.zeros(len(xp))
            c[lo:hi + 1] = 1.0
            c[lo:lo + k0] = np.linspace(0, 1, k0)
            c[hi + 1 - k1:hi + 1] = np.linspace(1, 0, k1)
            out = out * (1 - c)[:, None] + y * c[:, None]
            tuned_any = True
    if not tuned_any:
        raise ValueError(f"vocal fx: hard tune: nothing could be tuned under the notes {notes}: no periodic singing "
                         f"of three periods or more lies under any of them")
    return out[pad:pad + len(x)].astype(np.float32), far


# ---- the stage ----------------------------------------------------------------------------------------------------
ONSET_SEARCH_S = 0.08  # a word's start is looked for this far either side of where the score puts it
ONSET_LEAD_S = 0.03  # the span starts this long before the onset found (tightening puts the vowel on the beat)
REPLACE_EFFECTS = ("telephone", "underwater", "hard_tune", "tape_stop", "word_stutter")
ADD_EFFECTS = ("delay_throw", "reverse_swell", "stutter", "echo", "reverb_throw")
EFFECTS = REPLACE_EFFECTS + ADD_EFFECTS
# The extra params some effects' moments carry (seconds from the section start, as word_start_s): the echo's copied
# words start at words_start_s (its word_start_s..word_end_s is its last word); the gap after the line runs from
# gap_start_s (the line's sung end) to gap_end_s (the next singing). An echo's copied words end by gap_end_s (its tail
# rings on up to ECHO_TAIL_S past it); a reverb throw rings on REVERB_THROW_OVERHANG_S past it.
GAP_PARAMS = {"echo": ("words_start_s", "gap_start_s", "gap_end_s"), "reverb_throw": ("gap_end_s",)}
NO_ONSET = "no clear start of the word in the audio"


def _need(d: dict, keys, where: str) -> None:
    for k in keys:
        if k not in d:
            raise ValueError(f"fx: missing param {k!r} in {where}")


def _number(v, name: str) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not np.isfinite(v):
        raise ValueError(f"fx: param {name!r} must be a number, got {v!r}")
    return float(v)


def _onsets(take: np.ndarray) -> np.ndarray:
    """The take's onset times (s), each backtracked to the start of its rise."""
    import librosa

    return librosa.onset.onset_detect(y=take.mean(axis=1), sr=SR, backtrack=True, units="time")


def _refine(onsets: np.ndarray, word_start_s: float):
    """The onset nearest word_start_s within ONSET_SEARCH_S, less ONSET_LEAD_S; None when there is none."""
    near = [t for t in onsets if abs(t - word_start_s) <= ONSET_SEARCH_S]
    if not near:
        return None
    return float(min(near, key=lambda t: abs(t - word_start_s))) - ONSET_LEAD_S


def _tune_notes(notes, start_s: float, span_len: int) -> tuple[list, list[int]]:
    """The moment's notes (s from the section start) as seconds in the span audio, kept inside its handles, and each
    kept note's index among `notes` (a note wholly outside the span is left out)."""
    lo, hi = XFADE_S, span_len / SR - XFADE_S
    out, idx = [], []
    for i, (s, e, m) in enumerate(notes):
        s, e = max(s - start_s + XFADE_S, lo), min(e - start_s + XFADE_S, hi)
        if e > s:
            out.append((s, e, m))
            idx.append(i)
    return out, idx


def _onset_of(m: dict) -> float:
    """Where a moment's audio starts, before refining: an echo's copied words, else its word."""
    return m["words_start_s"] if m["effect"] == "echo" else m["word_start_s"]


def _apply(m: dict, take: np.ndarray, start_s: float, bpm: float, key: dict, far_notes: list):
    """-> (patch, start_s, end_s, preview_start_s) of the effect on the moment's range, start_s being the refined start
    (of _onset_of: the onset found less ONSET_LEAD_S). preview_start_s is None for a replace effect; for an add effect
    it is where its preview starts. A hard tune appends to far_notes each note sung far from its score note (hard_tune),
    as {"note": its index in the moment's notes, "sung": the median sung pitch, MIDI}."""
    effect, end_s = m["effect"], m["word_end_s"]
    onset_s = start_s + ONSET_LEAD_S  # the onset found: where the word's attack starts (a stutter's slices, a swell's end)
    if effect in ("telephone", "underwater", "hard_tune"):
        x = span(take, start_s, end_s)
        if effect == "hard_tune":
            tune, idx = _tune_notes(m["notes"], start_s, len(x))
            y, far = hard_tune(x, SR, tune, key)
            far_notes.extend({"note": idx[i], "sung": round(sung, 2)} for i, sung in far)
        else:
            y = {"telephone": telephone, "underwater": underwater}[effect](x, SR)
        return y, start_s, end_s, None
    if effect == "tape_stop":
        return (*tape_stop(take, SR, start_s, end_s, bpm), None)
    if effect == "word_stutter":
        return (*word_stutter(take, SR, start_s, end_s, m["notes"][0][1], bpm, onset_s), None)
    if effect == "stutter":
        patch, at, to = stutter(take, SR, onset_s, bpm)
        return patch, at, to, at
    if effect == "reverse_swell":
        patch, at = reverse_swell(take, SR, onset_s, end_s, bpm)
        return patch, at, at + len(patch) / SR, at
    # These add effects read the word's audio from its refined start. A word on the section's first beat can have its
    # refined start (the onset less ONSET_LEAD_S) before the take's first sample, where no audio exists: the word's
    # audio then starts at the take's real start, 0.
    start_s = max(0.0, start_s)
    if effect == "delay_throw":
        patch = delay_throw(take, SR, start_s, end_s, bpm)
        return patch, start_s, start_s + len(patch) / SR, start_s
    if effect == "echo":
        patch, at, copy_end = echo(take, SR, start_s, end_s, m["gap_start_s"], bpm)
        if copy_end > m["gap_end_s"] + 0.5 / SR:
            raise ValueError(f"the copied words end at {copy_end:.3f} s, after the gap ends (gap_end_s "
                             f"{m['gap_end_s']} s); only their {ECHO_TAIL_S} s tail may ring on past it")
        return patch, at, at + len(patch) / SR, start_s
    patch, at, p1 = reverb_throw(take, SR, start_s, end_s, m["gap_end_s"], bpm)  # it rings on past the gap's end
    return patch, at, p1, start_s


# A section's "previous" left out of the params (not null): a preview that starts before the section raises.
_NOT_SENT = object()


def _previous(sec: dict, channels: int):
    """The section's "previous" param: _NOT_SENT when it is left out, None (null: no take sang in the section before
    it), or (audio, start_s): the previous section's take and its start in seconds from this section's (negative)."""
    if "previous" not in sec:
        return _NOT_SENT
    prev = sec["previous"]
    if prev is None:
        return None
    where = f"the 'previous' of section {sec['segment']!r}"
    if not isinstance(prev, dict):
        raise ValueError(f"fx: {where} must be an object {{audio, start_s}} or null, got {type(prev).__name__}")
    _need(prev, ("audio", "start_s"), where)
    start_s = _number(prev["start_s"], "start_s")
    if not start_s < 0:
        raise ValueError(f"fx: param 'start_s' of {where} must be negative (the previous section starts before this "
                         f"one), got {start_s}")
    import soundfile as sf
    try:
        audio, sr = sf.read(io.BytesIO(base64.b64decode(prev["audio"], validate=True)), dtype="float32", always_2d=True)
    except Exception as e:
        raise ValueError(f"fx: the audio of {where} is not a readable WAV file: {e}") from e
    if sr != SR:
        raise ValueError(f"fx: the audio of {where} must be at {SR} Hz, got {sr}")
    if audio.shape[1] != channels:
        raise ValueError(f"fx: the audio of {where} has {audio.shape[1]} channels, the section's take {channels}")
    return audio, start_s


def _heard(take: np.ndarray, previous, from_s: float, end_s: float) -> np.ndarray:
    """The audio of the section from from_s to end_s (seconds from its start) as the song plays it: the take from 0,
    and the previous section's take at its place (previous: _previous), which the engine plays whole: before 0 (from_s
    negative) and its tail running past 0, mixed under the take. Silence where neither has audio, or where none sang
    before (previous None). Past the take's end: silence."""
    if not end_s > 0:
        raise ValueError(f"vocal fx: the preview ends at or before the section start ({from_s}-{end_s} s)")
    a, b = int(round(from_s * SR)), int(round(end_s * SR))
    seg = np.zeros((b - a, take.shape[1]), dtype=np.float64)
    lo = max(0, a)
    have = take[lo:b]
    seg[lo - a:lo - a + len(have)] = have
    if a < 0 and previous is _NOT_SENT:
        raise ValueError(f"vocal fx: the preview starts before the section ({from_s} s), but the section has no "
                         f"'previous' (the previous section's take, or null where none sang)")
    if previous is not _NOT_SENT and previous is not None:
        audio, start_s = previous
        off = int(round(start_s * SR))  # the previous take's first sample, in this section's samples
        # section sample i (a <= i < b) is the previous take's sample i - off
        j0, j1 = max(0, a - off), min(len(audio), b - off)
        if j1 > j0:
            seg[j0 + off - a:j1 + off - a] += audio[j0:j1]
    return seg


def _preview(take: np.ndarray, patch: np.ndarray, start_s: float, from_s: float, end_s: float,
             previous=_NOT_SENT) -> tuple[np.ndarray, np.ndarray]:
    """-> (with, without): the section's audio from from_s to end_s (_heard: the previous section's take before 0), with
    the patch (starting at start_s) mixed in, and without it. end_s is the later of the patch's end and the word's sung
    end (a reverse swell's patch ends where its word starts, and the word belongs in its preview); from_s is the
    patch's start, or an echo's copied words (before it)."""
    a, p = int(round(from_s * SR)), int(round(start_s * SR))
    b = int(round(end_s * SR))
    if p < a:
        raise ValueError(f"vocal fx: the preview starts ({from_s} s) after the patch does ({start_s} s)")
    if b < p + len(patch):
        raise ValueError(f"vocal fx: the preview ends ({end_s} s) before the patch does ({(p + len(patch)) / SR} s)")
    dry = _heard(take, previous, from_s, end_s)
    wet = dry.copy()
    wet[p - a:p - a + len(patch)] += patch
    return wet.astype(np.float32), dry.astype(np.float32)


def run(params: dict, out_dir, job):
    import soundfile as sf

    _need(params, ("bpm", "key", "sections"), "the params")
    bpm = _number(params["bpm"], "bpm")
    if bpm <= 0:
        raise ValueError(f"fx: param 'bpm' must be positive, got {bpm}")
    key = params["key"]  # the song's key, {"tonic": 0-11, "mode": "major" | "minor"}: hard tune snaps to its scale
    try:
        _scale(key)
    except ValueError as e:
        raise ValueError(f"fx: param 'key': {e}") from e
    sections = params["sections"]
    if not isinstance(sections, list) or not sections:
        raise ValueError("fx: param 'sections' must be a non-empty list")
    seen = set()
    for si, sec in enumerate(sections):
        if not isinstance(sec, dict):
            raise ValueError(f"fx: sections[{si}] must be an object, got {type(sec).__name__}")
        _need(sec, ("segment", "audio", "moments"), f"sections[{si}]")
        if not isinstance(sec["moments"], list) or not sec["moments"]:
            raise ValueError(f"fx: param 'moments' of section {sec['segment']!r} must be a non-empty list")
        for mi, m in enumerate(sec["moments"]):
            if not isinstance(m, dict):
                raise ValueError(f"fx: sections[{si}].moments[{mi}] must be an object, got {type(m).__name__}")
            _need(m, ("id", "effect", "word_start_s", "word_end_s", "notes", "words"), f"sections[{si}].moments[{mi}]")
            mid = m["id"]
            if not isinstance(mid, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]+", mid) or ".." in mid:
                raise ValueError(f"fx: param 'id' must be a non-empty string of letters, digits and _ . : - "
                                 f"(no '..'), got {mid!r}")
            if mid in seen:
                raise ValueError(f"fx: param 'id' {mid!r} is used by more than one moment")
            seen.add(mid)
            if m["effect"] not in EFFECTS:
                raise ValueError(f"fx: unknown effect {m['effect']!r} (moment {m['id']}); expected one of {list(EFFECTS)}")
            _number(m["word_start_s"], "word_start_s")
            _number(m["word_end_s"], "word_end_s")
            if not isinstance(m["notes"], list):
                raise ValueError(f"fx: param 'notes' of moment {m['id']} must be a list")
            if not isinstance(m["words"], str):
                raise ValueError(f"fx: param 'words' of moment {m['id']} must be a string")
            extra = GAP_PARAMS.get(m["effect"], ())
            _need(m, extra, f"sections[{si}].moments[{mi}] ({m['effect']})")
            for k in extra:
                _number(m[k], k)
            if m["effect"] == "echo" and m["words_start_s"] > m["word_start_s"]:
                raise ValueError(f"fx: param 'words_start_s' of moment {m['id']} ({m['words_start_s']} s) must be at or "
                                 f"before its last word's start, word_start_s ({m['word_start_s']} s)")
            if m["effect"] == "word_stutter":
                ok = (m["notes"] and isinstance(m["notes"][0], list) and len(m["notes"][0]) == 3
                      and not isinstance(m["notes"][0][1], bool) and isinstance(m["notes"][0][1], (int, float)))
                if not ok:
                    raise ValueError(f"fx: param 'notes' of moment {m['id']} (word_stutter) must start with the word's "
                                     f"first note [start_s, end_s, midi], got {m['notes']!r}")
    out = Path(out_dir)
    patches, dropped = [], []

    for sec in sections:
        job.check_cancelled()
        segment, moments = sec["segment"], sec["moments"]
        try:
            take, sr = sf.read(io.BytesIO(base64.b64decode(sec["audio"], validate=True)), dtype="float32", always_2d=True)
        except Exception as e:
            raise ValueError(f"fx: the take of {segment!r} is not a readable WAV file: {e}") from e
        if sr != SR:
            raise ValueError(f"fx: the take of {segment!r} must be at {SR} Hz, got {sr}")
        if len(take) == 0:
            raise ValueError(f"fx: the take of {segment!r} is empty")
        previous = _previous(sec, take.shape[1])
        st = job.step(segment, f"{segment}: {len(moments)} effects")
        onsets = _onsets(take)
        files, placed, lost = [], 0, []
        for m in moments:
            job.check_cancelled()
            start = _refine(onsets, _onset_of(m))
            if start is None:
                dropped.append({"id": m["id"], "why": NO_ONSET})
                lost.append(f"{m['id']} ({m['effect']}, '{m['words']}')")
                continue
            try:
                far_notes = []
                patch, p0, p1, from_s = _apply(m, take, start, bpm, key, far_notes)
                entry = {"id": m["id"], "segment": segment, "file": f"{m['id']}.wav"}
                if m["effect"] == "hard_tune":
                    entry["far_notes"] = far_notes
                sf.write(out / entry["file"], patch, SR, subtype="FLOAT")
                files.append(entry["file"])
                if m["effect"] in ADD_EFFECTS:
                    entry["preview_file"] = f"{m['id']}_preview.wav"
                    entry["without_file"] = f"{m['id']}_without.wav"
                    preview_end = max(p1, float(m["word_end_s"]))
                    wet, dry = _preview(take, patch, p0, from_s, preview_end, previous)
                    sf.write(out / entry["preview_file"], wet, SR, subtype="FLOAT")
                    sf.write(out / entry["without_file"], dry, SR, subtype="FLOAT")
                    files += [entry["preview_file"], entry["without_file"]]
                    entry["preview_start_s"] = from_s
                    entry["preview_end_s"] = preview_end
            except Exception as e:
                raise ValueError(f"fx: {m['id']} ({m['effect']}, {segment}, '{m['words']}'): {e}") from e
            entry["start_s"] = p0
            entry["end_s"] = p1
            patches.append(entry)
            placed += 1
        text = f"{segment}: {placed} effects"
        if lost:
            text += "; dropped, " + NO_ONSET + ": " + ", ".join(lost)
        st.done(text, {"placed": placed, "dropped": len(lost)}, files)

    if not patches:
        raise ValueError("fx: no moment could be placed: " + "; ".join(f"{d['id']}: {d['why']}" for d in dropped))
    path = out / "fx.json"
    path.write_text(json.dumps({"patches": patches, "dropped": dropped}, indent=2))
    return {"file": str(path), "kind": "json"}
