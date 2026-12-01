"""Vocal FX: word-painting effects on the sung lead take, rendered offline as short patches
(docs/superpowers/specs/2026-11-29-vocal-fx-design.md, section 3).

All audio is samples x channels, float32. The app plays the patches as clips on the take's lane:
- a replace patch covers section time [start_s - XFADE_S, end_s + XFADE_S] and is linearly crossfaded with the take over
  each XFADE_S handle, so its handles are either the dry take or the effect over audio that lines up with the take
  (every filter here is zero-phase, so the crossfade never combs);
- an add patch (lead-in stutter, ping-pong stutter, delay throw, reverse swell, echo, reverb throw, syllable delay, reverb
  bloom, rhyme stack, low double) plays on top of the whole take and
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
- ping-pong stutter (add; owner 2026-11-29, the listening spike's demo G2): the word's first 1/16 note from its onset,
  summed to mono, on each 1/16 note of the beat before the onset, hard left, right, left, right (2 ms fade in, 5 ms
  out); the patch is stereo on a mono take too, and the word itself plays from the take, on time;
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
- syllable delay (add): the delay throw's echoes of the line's last word's last note alone (from its onset found, so
  nothing of the syllable before), only the echoes that end by the gap's end (the next sung note);
- reverb bloom (add): the words (high-passed at 200 Hz) into a big bright reverb (about 3 s decay), wet only, rising in
  over the words to their loudness, then its tail faded to silence REVERB_THROW_OVERHANG_S after them, or by the next
  sung note when sooner;
- hard tune: WORLD (pyworld) resynthesis at 1 ms frames with every voiced frame's pitch locked to a written note (the
  note playing, else the nearest in time), so each note change is an instant step, no scoop, no vibrato (see
  hard_tune).

The rap's own effects (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R3), on a rap take (ACE-Step's audio, its words
lined up by rap_align):
- rhyme stack (add): the line's last word doubled twice, hard left 12 ms late and +8 cents, hard right 20 ms late and
  -8 cents, each 6 dB under the word; the detune is WORLD's (pyworld) resynthesis with the pitch track scaled (no
  resampling, the length kept sample for sample; Signalsmith Stretch, tried first, shifts -8 cents by only -2.8);
- low double (add): the word an octave down by WORLD (its pitch track halved, its spectral envelope and aperiodicity
  kept, so the formants stay), in the centre, 9 dB under the word;
- beat repeat (replace): from the last half bar of a rap section, the span's start repeated on every 1/16 note
  (each repeat cut where the next starts, so the span's first 1/16 note is heard; a last sliver under a 1/32 note goes
  to the repeat before), the last two repeats 3 dB and 6 dB down, ending at the section end or at
  the end of the last word starting in the half bar when later; placed on the grid it is sent, with no onset search.
"""
from __future__ import annotations

import base64
import io
import json
import re
import warnings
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
# The ping-pong stutter (owner 2026-11-29, demo G2 of the listening spike's pingpong2.py): each slice is a whole 1/16
# note of the word from its onset, summed to mono, faded in over PING_PONG_FADE_IN_S and out over PING_PONG_FADE_OUT_S,
# one per 1/16 note of the beat before the onset (STUTTER_SLICES_PER_BEAT), in the left channel, then the right, in turn.
PING_PONG_FADE_IN_S, PING_PONG_FADE_OUT_S = 0.002, 0.005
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
# The reverb bloom (owner 2026-11-30: "over the title words drive up reverb significantly"): THROW_HIGH_PASS_HZ on the
# words, BLOOM_REVERB (about 3 s of decay, RT60), wet only, rising in linearly over the words to its top at their end,
# where its level (over the words' last BLOOM_LEVEL_S) is BLOOM_DB from theirs, then faded (a half cosine) to silence REVERB_THROW_OVERHANG_S after them, or by the next sung note
# when sooner; it needs at least BLOOM_MIN_TAIL_S for that fade. Mirrored in the brain (vocal-fx-moments.ts
# REVERB_BLOOM_MIN_TAIL_SEC).
BLOOM_DB, BLOOM_LEVEL_S, BLOOM_MIN_TAIL_S = 0.0, 0.25, 0.1
BLOOM_REVERB = dict(room_size=0.85, damping=0.1, wet_level=1.0, dry_level=0.0, width=1.0)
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
# Hard tune (the listening spike's "B3-hard-steps", owner 2026-11-29): WORLD at 1 ms frames, every voiced frame locked.
HARD_TUNE_FRAME_MS = 1.0  # WORLD's frame period: it interpolates the pitch between frames, so a note change takes 1 ms
HARD_TUNE_F0_FLOOR, HARD_TUNE_F0_CEIL = 70.0, 1000.0  # harvest's pitch search range, Hz
HARD_TUNE_REACH_S = 0.75  # a voiced frame up to this far from the nearest written note is locked to it (1.5 beats at
# 120 bpm: on the spike's chorus that covers every phrase-end extension SoulX sings past its last note)
HARD_TUNE_NOISY_HZ, HARD_TUNE_NOISY_AP, HARD_TUNE_NOISY_DB = 4000.0, 0.6, -15.0  # a loud voiced frame whose mean
# aperiodicity under 4 kHz is over 0.6 comes out of WORLD as noise: it is made pitched again (_periodic_again)
HARD_TUNE_REPAIR_S = 0.1  # from the nearest periodic voiced frame within this
HARD_TUNE_MAX_OFF = 6.0  # semitones: a note sung further than this from its written note is reported (still locked)
HARD_TUNE_MAX_GAIN_DB = 6.0  # the level match never lifts WORLD's resynthesis by more than this (it raises instead)
HARD_TUNE_EDGE_S = 0.005  # the tuned audio fades in and out of the dry span over this, just inside the handles
SWELL_REVERB = dict(room_size=0.9, damping=0.4, wet_level=1.0, dry_level=0.0, width=1.0)
# The rhyme stack (rap FX plan, Task R3): its two copies of the word as (channel: 0 left, 1 right; delay in seconds; detune
# in cents), each RHYME_STACK_DB under the word.
RHYME_STACK_COPIES = ((0, 0.012, 8.0), (1, 0.020, -8.0))
RHYME_STACK_DB = -6.0
# The low double (Task R3): the word an octave down (WORLD, its pitch halved), LOW_DOUBLE_DB under the word.
LOW_DOUBLE_DB = -9.0
# Both rap pitch effects' WORLD analysis (_world_analysis): 1 ms frames (the rhyme stack's copies keep the rap's attacks
# sharp), harvest searching WORLD_F0_FLOOR to WORLD_F0_CEIL Hz.
WORLD_FRAME_MS, WORLD_F0_FLOOR, WORLD_F0_CEIL = 1.0, 70.0, 1000.0
# The beat repeat (Task R3): from the last BEAT_REPEAT_BEATS (half a bar), the span's start repeated every
# BEAT_REPEAT_STEP_BEATS (a 1/16 note), each repeat as long as its step (cut where the next starts), so what is heard is
# the span's first 1/16 note; a last step shorter than BEAT_REPEAT_MIN_LAST_BEATS (a 1/32 note) is given to the repeat
# before it (fix round 1: the faded last repeat ends the roll). Each repeat is faded in over BEAT_REPEAT_FADE_IN_S (not
# the first: it is the take itself) and out over BEAT_REPEAT_FADE_OUT_S; each of the last BEAT_REPEAT_FADED repeats is
# BEAT_REPEAT_FADE_DB under the one before. Mirrored in the brain (vocal-fx-moments.ts BEAT_REPEAT_BEATS).
BEAT_REPEAT_BEATS, BEAT_REPEAT_STEP_BEATS, BEAT_REPEAT_MIN_LAST_BEATS = 2.0, 0.25, 0.125
BEAT_REPEAT_FADED, BEAT_REPEAT_FADE_DB = 2, -3.0
BEAT_REPEAT_FADE_IN_S, BEAT_REPEAT_FADE_OUT_S = 0.002, 0.005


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


def ping_pong_stutter(take: np.ndarray, sr: int, onset_s: float, bpm: float) -> tuple[np.ndarray, float, float]:
    """The ping-pong stutter, an add patch (demo G2): the word's first 1/16 note from its onset (onset_s), summed to
    mono and faded in over PING_PONG_FADE_IN_S and out over PING_PONG_FADE_OUT_S, on each 1/16 note of the beat before
    the onset (STUTTER_SLICES_PER_BEAT slices), the first hard left, the next hard right, in turn; slices only (the word
    itself plays from the take, on time) at the word's own level. The patch is stereo whatever the take's channels.
    Returns (patch, start_s, end_s): start_s is a beat before the onset and may be negative (the beat lies in the
    previous section), end_s the onset."""
    take = _check(take, sr, "take")
    beat = _beat(bpm)
    step_s = beat / STUTTER_SLICES_PER_BEAT
    start_s, end_s = onset_s - beat, onset_s
    a, b = _bounds(len(take), sr, onset_s, onset_s + step_s, 0.0)
    piece = _fade(take[a:b].mean(axis=1, keepdims=True), sr, PING_PONG_FADE_IN_S, PING_PONG_FADE_OUT_S)[:, 0]
    on, p0 = int(round(onset_s * sr)), int(round(start_s * sr))
    patch = np.zeros((on - p0 + len(piece), 2))
    for k in range(STUTTER_SLICES_PER_BEAT):
        at = int(round((start_s + k * step_s) * sr)) - p0
        patch[at:at + len(piece), k % 2] += piece  # 0 left, 1 right
    if np.any(patch[on - p0:]):
        raise ValueError(f"vocal fx: ping-pong stutter: the slices run past the word's onset ({onset_s} s)")
    return patch[:on - p0].astype(np.float32), start_s, end_s


def _world_analysis(mono: np.ndarray, sr: int, what: str) -> tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    """mono (float64) analysed by WORLD (pyworld): harvest's pitch at WORLD_FRAME_MS frames (searching WORLD_F0_FLOOR to
    WORLD_F0_CEIL Hz), CheapTrick's spectral envelope and D4C's aperiodicity, with mono's length: (f0, sp, ap, n).
    Raises, naming `what`, when WORLD finds no voiced frame (nothing to shift)."""
    with warnings.catch_warnings():  # pyworld 0.3.5 imports the deprecated pkg_resources for its version string
        warnings.filterwarnings("ignore", message="pkg_resources is deprecated as an API", category=UserWarning)
        import pyworld as pw

    mono = np.ascontiguousarray(mono, dtype=np.float64)
    f0, t = pw.harvest(mono, sr, f0_floor=WORLD_F0_FLOOR, f0_ceil=WORLD_F0_CEIL, frame_period=WORLD_FRAME_MS)
    if not (f0 > 0).any():
        raise ValueError(f"vocal fx: {what} has no pitched voice (WORLD finds no voiced frame in it)")
    return f0, pw.cheaptrick(mono, f0, t, sr), pw.d4c(mono, f0, t, sr), len(mono)


def _world_shifted(analysis: tuple[np.ndarray, np.ndarray, np.ndarray, int], sr: int, factor: float) -> np.ndarray:
    """The analysed audio (_world_analysis) resynthesised by WORLD with its pitch track times `factor` and its spectral
    envelope and aperiodicity as they are (the formants kept; unvoiced frames, the consonants, stay WORLD's noise).
    Exactly as long as the analysed audio and sample-aligned with it (WORLD's synthesis has no latency)."""
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="pkg_resources is deprecated as an API", category=UserWarning)
        import pyworld as pw

    f0, sp, ap, n = analysis
    y = pw.synthesize(np.ascontiguousarray(f0 * factor), sp, ap, sr, frame_period=WORLD_FRAME_MS)
    if len(y) < n:
        y = np.concatenate([y, np.zeros(n - len(y))])
    return y[:n]

def rhyme_stack(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float) -> tuple[np.ndarray, float, float]:
    """The rhyme stack, an add patch (rap FX plan, Task R3): the word (word_start_s to word_end_s, faded in over
    WORD_FADE_IN_S and out over WORD_FADE_OUT_S) summed to mono and doubled twice (RHYME_STACK_COPIES): hard left
    12 ms late and +8 cents, hard right 20 ms late and -8 cents (WORLD: the word analysed once, _world_analysis, and each copy
    resynthesised from it, _world_shifted: no resampling, the length kept
    sample for sample), each RHYME_STACK_DB under the word's
    loudness. Stereo whatever the take's channels. Returns (patch, word_start_s, end_s): the patch starts at the word and
    runs on to the later copy's end."""
    take = _check(take, sr, "take")
    w = _word_audio(take, sr, word_start_s, word_end_s)
    a, b = _bounds(len(take), sr, word_start_s, word_end_s, 0.0)
    mono = np.asarray(take[a:b], dtype=np.float64).mean(axis=1)
    analysis = _world_analysis(mono, sr, f"rhyme stack: the word at {word_start_s}-{word_end_s} s")  # once, for both copies
    last = max(int(round(d * sr)) for _, d, _ in RHYME_STACK_COPIES)
    patch = np.zeros((b - a + last, 2))
    for channel, delay_s, cents in RHYME_STACK_COPIES:
        shifted = _world_shifted(analysis, sr, 2 ** (cents / 1200))
        copy = _fade(shifted[:, None], sr, WORD_FADE_IN_S, WORD_FADE_OUT_S)
        copy = match(copy, w, RHYME_STACK_DB, name="vocal fx: rhyme stack")
        d = int(round(delay_s * sr))
        patch[d:d + b - a, channel] = copy[:, 0]
    return patch.astype(np.float32), word_start_s, word_start_s + len(patch) / sr


def low_double(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float) -> tuple[np.ndarray, float, float]:
    """The low double, an add patch (rap FX plan, Task R3): the word (word_start_s to word_end_s) an octave down, by
    WORLD (_world_analysis, _world_shifted): the word summed to mono, resynthesised with its pitch halved and its spectral envelope and
    aperiodicity as they are (the formants kept; unvoiced frames, the consonants, stay WORLD's noise). It is LOW_DOUBLE_DB under the
    word's loudness, faded in over WORD_FADE_IN_S and out over WORD_FADE_OUT_S, in the centre: every channel of the
    take gets the same audio. Exactly as long as the word. Returns (patch, word_start_s, word_end_s). Raises when the
    word is silent, or WORLD finds no voiced frame in it (nothing to put an octave down)."""
    take = _check(take, sr, "take")
    w = _word_audio(take, sr, word_start_s, word_end_s)
    a, b = _bounds(len(take), sr, word_start_s, word_end_s, 0.0)
    mono = np.asarray(take[a:b], dtype=np.float64).mean(axis=1)
    y = _world_shifted(_world_analysis(mono, sr, f"low double: the word at {word_start_s}-{word_end_s} s"), sr, 0.5)
    y = _fade(y[:, None], sr, WORD_FADE_IN_S, WORD_FADE_OUT_S)
    y = match(y, w, LOW_DOUBLE_DB, name="vocal fx: low double")
    return np.repeat(y, take.shape[1], axis=1).astype(np.float32), word_start_s, word_end_s


def beat_repeat(take: np.ndarray, sr: int, start_s: float, end_s: float, bpm: float) -> tuple[np.ndarray, float, float]:
    """The beat repeat, a replace patch (rap FX plan, Task R3) from the start of a section's last half bar, start_s, to
    end_s: the section's end, or later (rulings round: the end of the last word starting in the half bar, so no word
    comes back in after the roll); end_s - start_s is at least BEAT_REPEAT_BEATS beats. The take from start_s is
    repeated on every 1/16 note (BEAT_REPEAT_STEP_BEATS) to end_s, each repeat as long as its step (cut where the next
    starts: the span's first 1/16 note is what is heard), faded out over BEAT_REPEAT_FADE_OUT_S and in over
    BEAT_REPEAT_FADE_IN_S but the first (the take itself); the last step runs to end_s, and a remainder under
    BEAT_REPEAT_MIN_LAST_BEATS (a 1/32 note) lengthens the repeat before it instead of making a sliver (fix round 1).
    The last BEAT_REPEAT_FADED repeats of the roll are each BEAT_REPEAT_FADE_DB under the one before. The patch covers
    [start_s - XFADE_S, end_s + XFADE_S]: the take at the handle before, silence at the handle after (the take comes
    back in under the engine's crossfade, after the last repeat's fade). Returns (patch, start_s, end_s). Raises when
    the span is shorter than half a bar, runs outside the take with its handles, or its first 1/16 note is silent."""
    take = _check(take, sr, "take")
    beat = _beat(bpm)
    if (end_s - start_s) < BEAT_REPEAT_BEATS * beat - 0.5 / sr:
        raise ValueError(f"vocal fx: beat repeat: the span {start_s}-{end_s} s must be at least the last half bar "
                         f"({BEAT_REPEAT_BEATS * beat:.4f} s at {bpm:g} bpm), not {end_s - start_s:.4f} s")
    a, b = _bounds(len(take), sr, start_s, end_s, XFADE_S)
    s0, e0 = int(round(start_s * sr)), int(round(end_s * sr))
    step_s = BEAT_REPEAT_STEP_BEATS * beat
    if not np.isfinite(loud(take[s0:s0 + int(round(step_s * sr))])):
        raise ValueError(f"vocal fx: beat repeat: the first 1/16 note of the span at {start_s} s is silent (nothing "
                         f"above -60 dBFS)")
    steps = int(np.ceil((end_s - start_s) / step_s - 1e-9))
    if (end_s - start_s) - (steps - 1) * step_s < BEAT_REPEAT_MIN_LAST_BEATS * beat - 0.5 / sr:
        steps -= 1  # the sliver goes to the repeat before
    patch = np.zeros((b - a, take.shape[1]))
    patch[:s0 - a] = take[a:s0]
    for k in range(steps):
        k0 = int(round((start_s + k * step_s) * sr))
        k1 = e0 if k == steps - 1 else int(round((start_s + (k + 1) * step_s) * sr))
        piece = _fade(take[s0:s0 + k1 - k0], sr, 0.0 if k == 0 else BEAT_REPEAT_FADE_IN_S, BEAT_REPEAT_FADE_OUT_S)
        faded = max(0, k - (steps - 1 - BEAT_REPEAT_FADED))
        patch[k0 - a:k1 - a] = piece * 10 ** (BEAT_REPEAT_FADE_DB * faded / 20)
    return patch.astype(np.float32), start_s, end_s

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
    return _echoes(take, sr, word_start_s, word_end_s, int(round(DELAY_BEATS * _beat(bpm) * sr)), DELAY_REPEATS)


def syllable_delay(take: np.ndarray, sr: int, note_start_s: float, note_end_s: float, gap_end_s: float,
                   bpm: float) -> tuple[np.ndarray, float, float]:
    """The delay throw's echoes (delay_throw: dotted 1/8 apart, band-passed and decaying, no direct sound) of one note,
    the last of a line's last word: of the take from note_start_s (its onset as found: nothing of the syllable before)
    to note_end_s (where the voice stops). Echo k ends k x DELAY_BEATS after note_end_s; only those that end by
    gap_end_s (the next sung note, or the section's end) are in it, DELAY_REPEATS at most. Returns (patch, note_start_s,
    end_s). Raises when not even the first echo ends by gap_end_s."""
    take = _check(take, sr, "take")
    _word(note_start_s, note_end_s)
    delay = int(round(DELAY_BEATS * _beat(bpm) * sr))
    room = int(round(gap_end_s * sr)) - int(round(note_end_s * sr))
    repeats = min(DELAY_REPEATS, room // delay)
    if repeats < 1:
        raise ValueError(f"vocal fx: syllable delay: the gap after the note at {note_start_s}-{note_end_s} s ends at "
                         f"{gap_end_s} s, before its first echo ends ({DELAY_BEATS} beats after the note, at "
                         f"{note_end_s + delay / sr:.3f} s)")
    patch = _echoes(take, sr, note_start_s, note_end_s, delay, repeats)
    return patch, note_start_s, note_start_s + len(patch) / sr


def _echoes(take: np.ndarray, sr: int, word_start_s: float, word_end_s: float, delay: int, repeats: int) -> np.ndarray:
    """The delay throw's echoes of take[word_start_s:word_end_s]: `repeats` of them, `delay` samples apart, the first
    DELAY_FIRST_DB under the word and each further one DELAY_FEEDBACK_DB fainter and band-passed again, ping-ponged on a
    stereo take, faded out at the end."""
    word = _word_audio(take, sr, word_start_s, word_end_s)
    out = np.zeros((delay * repeats + len(word), take.shape[1]))
    band = _filt(word, sr, "bandpass", (DELAY_LOW_HZ, DELAY_HIGH_HZ), 2)
    if not np.isfinite(loud(band)):
        raise ValueError(f"vocal fx: delay throw: the word at {word_start_s}-{word_end_s} s is silent between "
                         f"{DELAY_LOW_HZ} and {DELAY_HIGH_HZ} Hz (nothing above -60 dBFS)")
    echo = match(band, word, DELAY_FIRST_DB, "delay throw")
    for k in range(1, repeats + 1):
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


def reverb_bloom(take: np.ndarray, sr: int, words_start_s: float, words_end_s: float, gap_end_s: float,
                 bpm: float) -> tuple[np.ndarray, float, float]:
    """The words at [words_start_s, words_end_s] (high-passed at THROW_HIGH_PASS_HZ) into a big bright reverb
    (BLOOM_REVERB, about 3 s decay), wet only: rising in linearly over the words to its top at their end, its level
    over the words' last BLOOM_LEVEL_S (all of them when shorter) BLOOM_DB from the words', then faded (a half cosine) to silence at end_s, REVERB_THROW_OVERHANG_S after the words or gap_end_s (the
    next sung note) when sooner. Returns (patch, words_start_s, end_s). Raises when the gap leaves its tail less than
    BLOOM_MIN_TAIL_S."""
    take = _check(take, sr, "take")
    _beat(bpm)
    if gap_end_s - words_end_s < BLOOM_MIN_TAIL_S:
        raise ValueError(f"vocal fx: reverb bloom: the gap after the words at {words_start_s}-{words_end_s} s ends at "
                         f"{gap_end_s} s, leaving its tail less than {BLOOM_MIN_TAIL_S} s to fade out")
    end_s = min(words_end_s + REVERB_THROW_OVERHANG_S, gap_end_s)
    words = _word_audio(take, sr, words_start_s, words_end_s)
    a = int(round(words_start_s * sr))
    padded = np.zeros((int(round(end_s * sr)) - a, take.shape[1]))
    padded[:len(words)] = _filt(words, sr, "highpass", THROW_HIGH_PASS_HZ, 2)
    wet = np.array(Pedalboard([Reverb(**BLOOM_REVERB)])(np.ascontiguousarray(padded.T, dtype=np.float32), sr).T,
                   dtype=np.float64)
    k = len(words)
    shape = np.empty(len(wet))
    shape[:k] = np.linspace(0, 1, k)  # rising in over the words
    u = np.clip((np.arange(len(wet) - k) + 1) / (len(wet) - k), 0, 1)  # the tail's half cosine, 0 at its last sample
    shape[k:] = 0.5 * (1 + np.cos(np.pi * u))
    wet *= shape[:, None]
    top = loud(wet[max(0, k - int(round(BLOOM_LEVEL_S * sr))):k])
    if not np.isfinite(top):
        raise ValueError(f"vocal fx: reverb bloom: the reverb of the words at {words_start_s}-{words_end_s} s is silent")
    wet *= loud(words) / top * 10 ** (BLOOM_DB / 20)
    return wet.astype(np.float32), words_start_s, end_s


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


def _hard_tune_targets(t: np.ndarray, notes) -> np.ndarray:
    """The note (MIDI) each frame time t (s) is locked to: inside a written note [start, end) that note; outside every
    note the note nearest in time (a gap's first half the note before, its second half the note after; before the first
    note and past the last one, those), up to HARD_TUNE_REACH_S away; NaN beyond (left as sung)."""
    out = np.full(len(t), np.nan)
    best = np.full(len(t), np.inf)
    for start, end, m in notes:
        d = np.where(t < start, start - t, np.where(t >= end, t - end + 1e-9, 0.0))  # a tie goes to the later note
        k = (d < best) & (d <= HARD_TUNE_REACH_S)
        out[k] = m
        best[k] = d[k]
    return out


def _locked_f0(f0: np.ndarray, target: np.ndarray, lock: np.ndarray) -> np.ndarray:
    """The pitch track (Hz per frame, 0 unvoiced) with every frame in `lock` (voiced, with a target: target is
    _hard_tune_targets' MIDI per frame) set exactly to its target note; the other frames as they are."""
    out = f0.copy()
    out[lock] = 440 * 2 ** ((target[lock] - 69) / 12)
    return out


def _periodic_again(f0: np.ndarray, sp: np.ndarray, ap: np.ndarray, sr: int, frame_ms: float) -> tuple[np.ndarray, int]:
    """WORLD's D4C calls some loud voiced frames almost fully aperiodic (on SoulX takes 17 % of the voiced frames: its
    voiced consonants and fast note changes). WORLD resynthesises those as noise, so their new pitch is barely heard.
    Each voiced frame whose mean aperiodicity under HARD_TUNE_NOISY_HZ is over HARD_TUNE_NOISY_AP, at a level within
    HARD_TUNE_NOISY_DB of the span's loudest frame, takes the aperiodicity of the nearest periodic voiced frame (mean
    aperiodicity there at most HARD_TUNE_NOISY_AP) within HARD_TUNE_REPAIR_S; with none that near it stays as it is.
    Returns (the aperiodicity, the number of frames changed)."""
    nb = int(HARD_TUNE_NOISY_HZ / (sr / 2) * (ap.shape[1] - 1))
    low = ap[:, :nb].mean(axis=1)
    level = 10 * np.log10(sp.sum(axis=1) + 1e-20)
    level -= level.max()
    voiced = f0 > 0
    noisy = np.flatnonzero(voiced & (low > HARD_TUNE_NOISY_AP) & (level > HARD_TUNE_NOISY_DB))
    clean = np.flatnonzero(voiced & (low <= HARD_TUNE_NOISY_AP))
    ap = ap.copy()
    if len(noisy) == 0 or len(clean) == 0:
        return ap, 0
    after = np.clip(np.searchsorted(clean, noisy), 0, len(clean) - 1)  # the first clean frame after, or the last
    before = np.maximum(after - 1, 0)
    near = np.where(np.abs(clean[before] - noisy) <= np.abs(clean[after] - noisy), clean[before], clean[after])
    ok = np.abs(near - noisy) <= int(round(HARD_TUNE_REPAIR_S * 1000 / frame_ms))
    ap[noisy[ok]] = ap[near[ok]]
    return ap, int(ok.sum())


def hard_tune(x: np.ndarray, sr: int, notes) -> tuple[np.ndarray, list[tuple[int, float]]]:
    """x: samples x channels, a span with its XFADE_S handles. notes: [(start_s, end_s, midi)] relative to x's start,
    inside the handles. Returns (the tuned audio, the far notes): each note whose median sung pitch is more than
    HARD_TUNE_MAX_OFF semitones from its written note, as (its index in notes, that median pitch in MIDI). A far note is
    locked to its written note like any other (the singer sang the melody differently from the score there, e.g. SoulX
    singing a 9-semitone drop as a step up): it is not an error, it is reported so the caller can say so.

    The method is the listening spike's "B3-hard-steps" (owner's pick, 2026-11-29): WORLD (pyworld) analysis at
    HARD_TUNE_FRAME_MS frames (harvest pitch, CheapTrick spectral envelope, D4C aperiodicity), every voiced frame's
    pitch set exactly to its note (_hard_tune_targets: inside a written note that note, in gaps, before the first note
    and past the last the nearest written note in time), the loud voiced frames WORLD reads as noise given the
    aperiodicity of a periodic neighbour so they come out pitched (_periodic_again), and WORLD's resynthesis. WORLD
    interpolates the pitch linearly between frames, so at 1 ms frames each change of note is a 1 ms step: no scoop, no
    vibrato, no glide. Unvoiced frames (consonants, breaths) keep their pitch track (none) and are resynthesised as
    WORLD's noise. The spectral envelope is the voice's own, so the vowels keep their colour (WORLD adds a buzzier,
    vocoded tone: that is part of the effect).

    The pitch is measured on the channels' mean; each distinct channel is resynthesised from its own envelope and
    aperiodicity with that one pitch track. The resynthesis is level matched to x by one gain over the interior's sung
    samples (those of frames WORLD finds voiced in x). It replaces x only inside the handles: the handles are x itself,
    sample for sample (the engine crossfades them with the untouched take), and the tuned audio crossfades in and out
    of x linearly over HARD_TUNE_EDGE_S just inside them (WORLD's output is not x at the edges). The output is
    sample-aligned with x (WORLD's synthesis has no latency) and as long.
    The span may run past its last written note (through the sung extension and release of a phrase end): the voice
    there is locked to the last note, up to HARD_TUNE_REACH_S past it.
    Raises when nothing could be tuned: no frame of the span WORLD finds voiced lies under or near (HARD_TUNE_REACH_S)
    the notes (silence, breath, or noise only), or only the handles are voiced; and when the level match would lift
    the resynthesis by more than HARD_TUNE_MAX_GAIN_DB."""
    with warnings.catch_warnings():  # pyworld 0.3.5 imports the deprecated pkg_resources for its version string
        warnings.filterwarnings("ignore", message="pkg_resources is deprecated as an API", category=UserWarning)
        import pyworld as pw

    x = _check(x, sr)
    notes = _notes(notes, len(x) / sr)
    h, edge = int(round(XFADE_S * sr)), int(round(HARD_TUNE_EDGE_S * sr))
    if len(x) - 2 * h < 2 * edge:
        raise ValueError(f"vocal fx: hard tune: the span inside its handles is {(len(x) - 2 * h) / sr:.3f} s, shorter "
                         f"than its two {HARD_TUNE_EDGE_S} s fades")
    xd = np.asarray(x, dtype=np.float64)
    mono = np.ascontiguousarray(xd.mean(axis=1))
    fp = HARD_TUNE_FRAME_MS
    f0, t = pw.harvest(mono, sr, f0_floor=HARD_TUNE_F0_FLOOR, f0_ceil=HARD_TUNE_F0_CEIL, frame_period=fp)
    voiced = f0 > 0
    target = _hard_tune_targets(t, notes)
    lock = voiced & np.isfinite(target)
    if not lock.any():
        raise ValueError(f"vocal fx: hard tune: nothing could be tuned under the notes {notes}: WORLD finds no voiced "
                         f"singing in the span within {HARD_TUNE_REACH_S} s of them")
    sung = np.where(voiced, 69 + 12 * np.log2(np.maximum(f0, 1e-9) / 440), np.nan)
    far = []
    for i, (start, end, m) in enumerate(notes):
        k = voiced & (t >= start) & (t < end)
        if k.any():
            median = float(np.median(sung[k]))
            if abs(median - m) > HARD_TUNE_MAX_OFF:
                far.append((i, median))
    # the level match below is over the interior's sung samples (each sample belongs to the frame nearest it)
    frame = np.minimum(np.round(np.arange(len(x)) / sr * 1000 / fp).astype(int), len(f0) - 1)
    on = voiced[frame]
    on[:h] = on[len(x) - h:] = False
    if not on.any():
        raise ValueError(f"vocal fx: hard tune: nothing could be tuned under the notes {notes}: WORLD finds no voiced "
                         f"singing inside the handles (only in the {XFADE_S} s handles, which stay dry)")
    f0_new = _locked_f0(f0, target, lock)

    y = np.empty_like(xd)
    done: list[tuple[int, np.ndarray]] = []
    for c in range(xd.shape[1]):
        same = next((z for j, z in done if np.array_equal(xd[:, j], xd[:, c])), None)
        if same is None:
            ch = np.ascontiguousarray(xd[:, c])
            sp = pw.cheaptrick(ch, f0, t, sr)
            ap, _ = _periodic_again(f0, sp, pw.d4c(ch, f0, t, sr), sr, fp)
            z = pw.synthesize(f0_new, sp, ap, sr, frame_period=fp)[:len(x)]
            same = np.pad(z, (0, len(x) - len(z)))
            done.append((c, same))
        y[:, c] = same

    # level: one gain over the interior's sung samples
    ey = float(np.mean(y[on] ** 2))
    if not ey > 0:
        raise ValueError(f"vocal fx: hard tune: WORLD's resynthesis is silent where the voice sings (notes {notes})")
    gain = np.sqrt(float(np.mean(xd[on] ** 2)) / ey)
    if 20 * np.log10(gain) > HARD_TUNE_MAX_GAIN_DB:
        raise ValueError(f"vocal fx: hard tune: over the span of {len(x) / sr:.3f} s (notes {notes}) WORLD's "
                         f"resynthesis is {20 * np.log10(gain):.1f} dB under the voice, more than the "
                         f"{HARD_TUNE_MAX_GAIN_DB:g} dB the level match may lift")
    y *= gain

    w = np.zeros(len(x))
    w[h:len(x) - h] = 1.0
    w[h:h + edge] = np.linspace(0, 1, edge)
    w[len(x) - h - edge:len(x) - h] = np.linspace(1, 0, edge)
    out = xd * (1 - w)[:, None] + y * w[:, None]
    out[:h], out[len(x) - h:] = xd[:h], xd[len(x) - h:]  # the handles are x, sample for sample
    return out.astype(np.float32), far


# ---- the stage ----------------------------------------------------------------------------------------------------
ONSET_SEARCH_S = 0.08  # a word's start is looked for this far either side of where the score puts it
ONSET_LEAD_S = 0.03  # the span starts this long before the onset found (tightening puts the vowel on the beat)
REPLACE_EFFECTS = ("telephone", "underwater", "hard_tune", "tape_stop", "word_stutter", "beat_repeat")
ADD_EFFECTS = ("delay_throw", "reverse_swell", "stutter", "echo", "reverb_throw", "syllable_delay", "reverb_bloom",
               "ping_pong_stutter", "rhyme_stack", "low_double")
# Effects placed exactly where they are sent, with no onset search: the beat repeat's span is the grid's last half bar.
ON_THE_GRID = ("beat_repeat",)
EFFECTS = REPLACE_EFFECTS + ADD_EFFECTS
# The extra params some effects' moments carry (seconds from the section start, as word_start_s): the echo's copied
# words start at words_start_s (its word_start_s..word_end_s is its last word); the gap after the line runs from
# gap_start_s (the line's sung end) to gap_end_s (the next singing). An echo's copied words end by gap_end_s (its tail
# rings on up to ECHO_TAIL_S past it); a reverb throw rings on REVERB_THROW_OVERHANG_S past it; a syllable delay's
# echoes and a reverb bloom's tail end by it (gap_end_s: the next sung note after their last note).
GAP_PARAMS = {"echo": ("words_start_s", "gap_start_s", "gap_end_s"), "reverb_throw": ("gap_end_s",),
              "syllable_delay": ("gap_end_s",), "reverb_bloom": ("gap_end_s",)}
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


def _apply(m: dict, take: np.ndarray, start_s: float, bpm: float, far_notes: list):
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
            y, far = hard_tune(x, SR, tune)
            far_notes.extend({"note": idx[i], "sung": round(sung, 2)} for i, sung in far)
        else:
            y = {"telephone": telephone, "underwater": underwater}[effect](x, SR)
        return y, start_s, end_s, None
    if effect == "tape_stop":
        return (*tape_stop(take, SR, start_s, end_s, bpm), None)
    if effect == "word_stutter":
        return (*word_stutter(take, SR, start_s, end_s, m["notes"][0][1], bpm, onset_s), None)
    if effect == "beat_repeat":
        return (*beat_repeat(take, SR, start_s, end_s, bpm), None)
    if effect == "stutter":
        patch, at, to = stutter(take, SR, onset_s, bpm)
        return patch, at, to, at
    if effect == "ping_pong_stutter":
        patch, at, to = ping_pong_stutter(take, SR, onset_s, bpm)
        return patch, at, to, at
    if effect == "reverse_swell":
        patch, at = reverse_swell(take, SR, onset_s, end_s, bpm)
        return patch, at, at + len(patch) / SR, at
    if effect == "syllable_delay":
        # from the note's onset found, without the lead before it: that would be the end of the syllable before
        patch, at, to = syllable_delay(take, SR, onset_s, end_s, m["gap_end_s"], bpm)
        return patch, at, to, at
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
    if effect == "reverb_bloom":
        patch, at, p1 = reverb_bloom(take, SR, start_s, end_s, m["gap_end_s"], bpm)
        return patch, at, p1, start_s
    if effect == "rhyme_stack":
        patch, at, p1 = rhyme_stack(take, SR, start_s, end_s)
        return patch, at, p1, start_s
    if effect == "low_double":
        patch, at, p1 = low_double(take, SR, start_s, end_s)
        return patch, at, p1, start_s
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
    if dry.shape[1] == 1 and patch.shape[1] == 2:
        # a stereo patch (a ping-pong stutter) over a mono take: the take is heard in both speakers, as the engine plays it
        dry = np.repeat(dry, 2, axis=1)
    if dry.shape[1] != patch.shape[1]:
        raise ValueError(f"vocal fx: the patch has {patch.shape[1]} channels and the take {dry.shape[1]}; they cannot be "
                         f"mixed for the preview")
    wet = dry.copy()
    wet[p - a:p - a + len(patch)] += patch
    return wet.astype(np.float32), dry.astype(np.float32)


def run(params: dict, out_dir, job):
    import soundfile as sf

    _need(params, ("bpm", "sections"), "the params")
    if "key" in params:
        raise ValueError("fx: param 'key' is no longer taken: hard tune locks the voice to the moment's written notes, "
                         "not to the song's key (the caller must stop sending it)")
    bpm = _number(params["bpm"], "bpm")
    if bpm <= 0:
        raise ValueError(f"fx: param 'bpm' must be positive, got {bpm}")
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
            # a beat repeat is on the grid: its span is the half bar sent, not a word's start
            start = float(m["word_start_s"]) if m["effect"] in ON_THE_GRID else _refine(onsets, _onset_of(m))
            if start is None:
                dropped.append({"id": m["id"], "why": NO_ONSET})
                lost.append(f"{m['id']} ({m['effect']}, '{m['words']}')")
                continue
            try:
                far_notes = []
                patch, p0, p1, from_s = _apply(m, take, start, bpm, far_notes)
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
