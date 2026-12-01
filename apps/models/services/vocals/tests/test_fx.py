"""Vocal FX patches (pipeline.fx): word-painting effects rendered as short patches of the sung take.

A replace patch covers [start_s - XFADE_S, end_s + XFADE_S] and is crossfaded with the take over each XFADE_S handle;
an add patch plays on top of the take. The tests run on a synthetic sung take at 120 bpm (a beat is 0.5 s).
"""
import warnings

import numpy as np
import pytest
from pathlib import Path

from pipeline import fx
from pipeline.levels import loud

SR = fx.SR
BPM = 120.0
BEAT = 60.0 / BPM
X = fx.XFADE_S

# The synthetic take's words (seconds): a long held note, a gap of two beats, a short word, then 2 s of silence.
LONG = (0.5, 1.5)
SHORT = (2.5, 2.8)
TAKE_S = SHORT[1] + 2.0


def _note(t, start, end, f0=220.0):
    """A band-limited saw (6 harmonics) with vibrato and an attack/release envelope, zero outside [start, end]."""
    vib = 2 ** (0.3 / 12 * np.sin(2 * np.pi * 5.5 * (t - start)))
    phase = 2 * np.pi * np.cumsum(f0 * vib) / SR
    saw = sum(np.sin(k * phase) / k for k in range(1, 7)) * (2 / np.pi)
    env = np.clip((t - start) / 0.02, 0, 1) * np.clip((end - t) / 0.04, 0, 1)
    return 0.25 * saw * env


def sung_take():
    t = np.arange(int(TAKE_S * SR)) / SR
    x = _note(t, *LONG) + _note(t, *SHORT, f0=247.0)
    return np.stack([x, x], axis=1).astype(np.float32)


TAKE = sung_take()


def n(s):
    return int(round(s * SR))


def rms(x):
    return float(np.sqrt(np.mean(np.square(np.asarray(x, dtype=np.float64)))))


def db(a, b):
    return 20 * np.log10(loud(a) / loud(b))


def max_jump(x):
    return float(np.abs(np.diff(np.asarray(x, dtype=np.float64), axis=0)).max())


def played(take, patch, start_s, end_s):
    """The take as the engine plays it with a replace patch: the take fades out over [start_s - X, start_s] while the
    patch fades in, and fades back in over [end_s, end_s + X] while the patch fades out (linear fades)."""
    out = take.astype(np.float64).copy()
    a, b = n(start_s - X), n(end_s + X)
    assert len(patch) == b - a
    h = n(X)
    w = np.ones(b - a)
    w[:h] = np.linspace(0, 1, h)
    w[-h:] = np.linspace(1, 0, h)
    out[a:b] = take[a:b] * (1 - w)[:, None] + patch * w[:, None]
    return out


def test_the_synthetic_take_itself_has_no_jumps_near_the_threshold():
    assert max_jump(TAKE) < 0.04


def test_span_takes_the_handles():
    s = fx.span(TAKE, 0.7, 1.2)
    assert s.shape == (n(1.2 + X) - n(0.7 - X), 2)
    assert np.array_equal(s, TAKE[n(0.7 - X):n(1.2 + X)])


@pytest.mark.parametrize("start,end", [(0.005, 1.0), (1.0, TAKE_S - 0.005), (1.0, 1.0), (1.2, 1.0)])
def test_span_outside_the_take_or_empty_raises(start, end):
    with pytest.raises(ValueError):
        fx.span(TAKE, start, end)


@pytest.mark.parametrize("effect", ["telephone", "underwater"])
def test_replace_effects_keep_length_and_level(effect):
    dry = fx.span(TAKE, 0.6, 1.4)
    wet = getattr(fx, effect)(dry, SR)
    assert wet.shape == (n(1.4 + X) - n(0.6 - X), 2)
    assert wet.dtype == np.float32
    assert abs(db(wet, dry)) < 1.0


def _band_db(wet, dry, keep):
    """Energy of wet vs dry in the frequencies where keep(f) is true, in dB."""
    f = np.fft.rfftfreq(len(dry), 1 / SR)
    pw = np.abs(np.fft.rfft(wet.mean(1))) ** 2
    pd = np.abs(np.fft.rfft(dry.mean(1))) ** 2
    m = keep(f)
    return 10 * np.log10(pw[m].sum() / pd[m].sum())


def _noise(seconds=1.0):
    x = np.random.default_rng(1).normal(0, 0.1, int(seconds * SR))
    return np.stack([x, x], axis=1).astype(np.float32)


def test_telephone_band():
    dry = _noise()
    wet = fx.telephone(dry, SR)
    assert _band_db(wet, dry, lambda f: f < 200) <= -20
    assert _band_db(wet, dry, lambda f: f > 5000) <= -20
    assert _band_db(wet, dry, lambda f: (f > 600) & (f < 2500)) > -3


def test_underwater_is_dark():
    dry = _noise()
    wet = fx.underwater(dry, SR)
    assert _band_db(wet, dry, lambda f: f > 2000) <= -20


def test_underwater_band_stop_sweeps():
    """The notch moves across the span: it cuts a low band near the start and a higher band near the end, or the
    other way round, but never the same band all through."""
    dry = _noise(2.0)
    wet = fx.underwater(dry, SR)
    half = len(dry) // 2
    lo = lambda f: (f > 180) & (f < 260)
    hi = lambda f: (f > 550) & (f < 750)
    first = _band_db(wet[:half], dry[:half], lo) - _band_db(wet[:half], dry[:half], hi)
    second = _band_db(wet[half:], dry[half:], lo) - _band_db(wet[half:], dry[half:], hi)
    assert abs(first - second) > 6


def test_stutter_fills_the_beat_before():
    """The lead-in stutter is an add patch: the word's first STUTTER_SLICE_S (0.06 s, its consonant attack: "d-d-d-dark",
    not "da-da-da") from its onset, retriggered on each 1/16 note of the beat before the onset, slices only (the take is
    not in it), each faded out over STUTTER_FADE_OUT_S (about 3 ms), starting and ending at silence."""
    ws = SHORT[0]  # the synthetic word's attack starts here: its onset
    patch, start, end = fx.stutter(TAKE, SR, ws, BPM)
    assert fx.STUTTER_SLICE_S == 0.06 and fx.STUTTER_FADE_OUT_S == pytest.approx(0.003)
    assert start == pytest.approx(ws - BEAT)
    assert end == pytest.approx(ws)
    assert len(patch) == n(end) - n(start)
    t0 = n(start)
    sixteenth = BEAT / 4
    for k in range(4):
        onset = start + k * sixteenth
        before = patch[max(n(onset - 0.004) - t0, 0):n(onset) - t0]
        after = patch[n(onset + 0.01) - t0:n(onset + 0.04) - t0]
        assert (len(before) == 0 or rms(before) < 0.1 * rms(after)), f"no retrigger at {onset:.3f} s"
        # each slice is the word's first 0.06 s from its onset
        i, length = n(onset + 0.005) - t0, n(0.045)
        assert np.corrcoef(patch[i:i + length, 0], TAKE[n(ws + 0.005):n(ws + 0.005) + length, 0])[0, 1] > 0.99
    # slices only: silent from each slice's end (0.06 s after its grid point) to the next grid point
    for k in range(4):
        at = n(start + k * sixteenth) - t0
        assert np.abs(patch[at + n(fx.STUTTER_SLICE_S) + 1:n(start + (k + 1) * sixteenth) - t0]).max() == 0.0
        assert rms(patch[at + n(0.045):at + n(0.055)]) > 0.1 * rms(patch[at + n(0.01):at + n(0.04)])  # not gated early
    assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-3


def test_stutter_may_start_before_the_section():
    """A word 0.3 s into its section: the beat before it lies in the previous section (C-C-C-Casper on a chorus)."""
    patch, start, end = fx.stutter(TAKE, SR, 0.3, BPM)
    assert start == pytest.approx(0.3 - BEAT) and start < 0
    assert end == pytest.approx(0.3)
    assert len(patch) == n(end) - n(start)


# --- word stutter: a two-note word ("no-tice") in its own take ---
WS_A = 1.0  # the word starts here


def _word_take(first_s, second_s, tail_s=0.0):
    """A take with one two-note word at WS_A: 220 Hz for first_s, then 262 Hz for second_s (phase continuous), a 20 ms
    attack and a 40 ms release ending at the word's end; tail_s: the voice goes on at 262 Hz past the word's end (the
    next word, legato), its release then at the end of the tail."""
    t = np.arange(int((WS_A + first_s + second_s + tail_s + 1.5) * SR)) / SR
    ws, mid, we = WS_A, WS_A + first_s, WS_A + first_s + second_s
    stop = we + tail_s
    f0 = np.where(t < mid, 220.0, 262.0)
    phase = 2 * np.pi * np.cumsum(f0) / SR
    saw = sum(np.sin(k * phase) / k for k in range(1, 7)) * (2 / np.pi)
    env = np.clip((t - ws) / 0.02, 0, 1) * np.clip((stop - t) / 0.04, 0, 1)
    x = 0.25 * saw * env
    return np.stack([x, x], axis=1).astype(np.float32), (ws, mid, we)


def _last_sound(x, thresh):
    m = np.abs(np.asarray(x, dtype=np.float64)).max(axis=1)
    return (int(np.flatnonzero(m > thresh)[-1]) + 1) / SR


@pytest.mark.parametrize("first_s, repeats", [(0.4, 3), (0.3, 2)])
def test_word_stutter_repeats_the_first_slice_then_the_word_ends_on_time(first_s, repeats):
    """n-n-notice: the first 1/16 slice played `repeats` times (3, or 2 when the first note is under 3/4 of a beat),
    then the whole word time-compressed so it ends where it ended (within 5 ms); the handles are the take."""
    take, (ws, mid, we) = _word_take(first_s, 0.35)
    patch, start, end = fx.word_stutter(take, SR, ws, we, mid, BPM, ws)
    assert (start, end) == (ws, we)
    a = n(ws - X)
    assert len(patch) == n(we + X) - a
    assert patch.dtype == np.float32
    assert np.array_equal(patch[:n(X)], take[a:n(ws)]) and np.allclose(patch[-n(X):], take[n(we):n(we + X)], atol=1e-6)
    sixteenth = BEAT / 4
    for k in range(1, repeats + 1):  # a retrigger after each slice's gap, and the word itself after the last
        onset = ws + k * sixteenth
        before = patch[n(onset - 0.004) - a:n(onset) - a]
        after = patch[n(onset + 0.01) - a:n(onset + 0.03) - a]
        assert rms(before) < 0.1 * rms(after), f"no retrigger at {onset:.3f} s"
    # each slice is the word's first STUTTER_SLICE_S from its onset (here its start), silent after it to the next 1/16
    for k in range(repeats):
        s = patch[n(ws + k * sixteenth + 0.01) - a:n(ws + k * sixteenth + 0.05) - a, 0]
        assert np.corrcoef(s, take[n(ws + 0.01):n(ws + 0.05), 0])[0, 1] > 0.99
        gap = patch[n(ws + k * sixteenth + fx.STUTTER_SLICE_S) + 1 - a:n(ws + (k + 1) * sixteenth) - a]
        assert np.abs(gap).max() == 0.0, f"slice {k} is not cut at {fx.STUTTER_SLICE_S} s"
    # the compressed word ends where the dry word did: measured on the patch up to the word's end, and on the body
    # alone before its end crossfade into the take (which could hide an early end)
    thresh = 0.01 * np.abs(take).max()
    dry_end = _last_sound(take[:n(we)], thresh)
    assert abs(_last_sound(patch[:n(we) - a], thresh) + (ws - X) - dry_end) < 0.005
    body_only = patch[:n(we - X) - a]
    if dry_end < we - X:  # the dry word's sound stops before the crossfade starts
        assert abs(_last_sound(body_only, thresh) + (ws - X) - dry_end) < 0.005
    else:  # it sounds into the crossfade: the body must too, right up to it
        assert _last_sound(body_only, thresh) + (ws - X) > we - X - 0.002
    # and its second note starts where the compression puts it (the stretch adds no delay; the stretch blends the two
    # pitches over a few ms, so the first period on the new note reads 8-10 ms late, measured 2026-11-29, where the dry
    # take's reads 2 ms late)
    body = ws + repeats * sixteenth
    factor = (we - ws) / (we - body)
    want = body + (mid - ws) / factor
    t, m = _periods(patch)
    t = t + ws - X
    on_second = t[(m > 59.5) & (m < 60.5) & (t > body) & (t < we - 0.02)]  # 262 Hz is MIDI 60
    assert abs(on_second.min() - want) < 0.015
    assert abs(db(patch, fx.span(take, ws, we))) < 1.0


def test_word_stutter_has_no_click_where_the_voice_goes_on_past_the_word():
    """The next word is sung legato: the voice is loud at the word's end. The compressed word meets the take there
    without a jump, and the patch through its crossfades adds none."""
    take, (ws, mid, we) = _word_take(0.4, 0.35, tail_s=0.5)
    patch, start, end = fx.word_stutter(take, SR, ws, we, mid, BPM, ws)
    out = played(take, patch, start, end)
    assert max_jump(out[n(ws - 0.05):n(we + 0.05)]) < 0.05


@pytest.mark.parametrize("we", [1.375, 1.38, 1.40, 1.70])
def test_word_stutter_compressed_past_its_limit_raises(we):
    """At 120 bpm, a one-note word from 1.0 s gets 3 slices (0.375 s): what is left must take the word at most
    WORD_STUTTER_MAX_FACTOR times faster. 1.375 s leaves nothing, 1.38 s less than the end crossfade, 1.40 s a 16x
    stretch, 1.70 s 2.15x: each raises naming the word's times, the factor and the limit."""
    take, _ = _word_take(0.9, 0.0)
    with pytest.raises(ValueError, match=rf"word at 1\.0-{we:g} s.*limit {fx.WORD_STUTTER_MAX_FACTOR:g}"):
        fx.word_stutter(take, SR, 1.0, we, we, BPM, 1.0)


def test_word_stutter_at_its_compression_limit_is_fine():
    take, _ = _word_take(0.9, 0.0)
    patch, _, _ = fx.word_stutter(take, SR, 1.0, 1.75, 1.75, BPM, 1.0)  # 0.75 s into 0.375 s: exactly 2x
    assert len(patch) == n(1.75 + X) - n(1.0 - X)


def test_word_stutter_whose_body_is_shorter_than_its_end_crossfade_raises():
    """Only reachable at an extreme tempo (6000 bpm: a 1/16 is 2.5 ms): a 15 ms word keeps 7.5 ms after its 3 slices,
    within the compression limit but under the 10 ms crossfade into the take."""
    take, _ = _word_take(0.9, 0.0)
    with pytest.raises(ValueError, match=r"word at 1\.0-1\.015 s leaves 0\.0075 s .* crossfades"):
        fx.word_stutter(take, SR, 1.0, 1.015, 1.015, 6000.0, 1.0)


def test_word_stutter_whose_first_note_is_shorter_than_its_slices_raises():
    take, (ws, mid, we) = _word_take(0.2, 0.35)  # under 3/4 beat: 2 repeats of a 1/16 note, 0.25 s
    with pytest.raises(ValueError, match=r"first note .* lasts 0\.200 s, shorter than its 2 repeats of a 1/16 note"):
        fx.word_stutter(take, SR, ws, we, mid, BPM, ws)
    with pytest.raises(ValueError, match="first note"):
        fx.word_stutter(take, SR, ws, we, we + 0.1, BPM, ws)  # the first note ends after the word


def test_word_stutter_onset_must_lie_in_the_first_note():
    take, (ws, mid, we) = _word_take(0.4, 0.35)
    for onset in (ws - 0.01, mid):
        with pytest.raises(ValueError, match="onset"):
            fx.word_stutter(take, SR, ws, we, mid, BPM, onset)


# --- echo ---
GAP = (SHORT[1] + 0.05, TAKE_S - 0.1)  # the gap after the short word: from its sung end (plus a little) to the take end


def test_echo_lands_in_the_gap_panned_and_quieter():
    ws, we = SHORT
    patch, start, copy_end = fx.echo(TAKE, SR, ws, we, GAP[0], BPM)
    eighth = BEAT / 2
    assert start >= GAP[0] and copy_end == pytest.approx(start + we - ws)
    k = (start - ws) / eighth
    assert abs(k - round(k)) < 1e-9 and start - eighth < GAP[0]  # a whole number of 1/8 later: the first that fits
    assert patch.dtype == np.float32 and patch.shape[1] == 2
    left, right = rms(patch[:, 0]), rms(patch[:, 1])
    assert abs(20 * np.log10(right / left) - 20 * np.log10(np.tan((0.3 + 1) * np.pi / 4))) < 0.3  # 30 % off centre
    word = TAKE[n(ws):n(we)]
    assert abs(db(patch[:n(we - ws)], word) - fx.ECHO_DB) < 1.0
    assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-3


def test_echo_on_a_mono_take_is_not_panned():
    mono = TAKE[:, :1].copy()
    patch, start, _ = fx.echo(mono, SR, *SHORT, GAP[0], BPM)
    assert patch.shape[1] == 1 and start >= GAP[0]
    assert abs(db(patch[:n(SHORT[1] - SHORT[0])], mono[n(SHORT[0]):n(SHORT[1])]) - fx.ECHO_DB) < 1.0


def test_echo_is_band_passed():
    take = np.concatenate([_noise(1.0), np.zeros((n(2.0), 2), np.float32)])
    patch, _, _ = fx.echo(take, SR, 0.0, 1.0, 1.0, BPM)
    w = patch[:n(1.0)]
    assert _band_db(w, take[:n(1.0)], lambda f: f < 150) < -15
    assert _band_db(w, take[:n(1.0)], lambda f: f > 12000) < -15


def test_echo_tail_rings_with_fainter_repeats_to_silence():
    """The copy rings on for ECHO_TAIL_S (1.2 s) after it ends: its reverb and ECHO_REPEATS further repeats a dotted 1/8
    apart, each ECHO_REPEAT_DB fainter, faded to silence at the patch end (a real echo, not a short blip)."""
    ws, we = SHORT
    patch, start, copy_end = fx.echo(TAKE, SR, ws, we, GAP[0], BPM)
    assert fx.ECHO_TAIL_S == 1.2
    assert len(patch) == n(we - ws) + n(fx.ECHO_TAIL_S)
    d = fx.ECHO_REPEAT_BEATS * BEAT
    copy = rms(patch[n(0.02):n(we - ws)])
    levels = []
    for k in range(1, fx.ECHO_REPEATS + 1):
        before = rms(patch[n(k * d - 0.04):n(k * d - 0.005)])
        after = rms(patch[n(k * d + 0.02):n(k * d + 0.1)])
        assert after > 1.3 * before, f"no repeat {k} at {k * d:.3f} s into the echo"
        levels.append(after)
    assert copy > levels[0] > levels[1]
    assert rms(patch[n(0.85):n(1.0)]) > 0.05 * copy  # the last repeat still rings 0.7 s after the copy ends
    assert np.abs(patch[-1]).max() < 1e-6 and max_jump(patch) < 0.05


def test_echo_into_the_words_raises():
    with pytest.raises(ValueError, match="gap"):
        fx.echo(TAKE, SR, *SHORT, SHORT[1] - 0.1, BPM)


# --- reverb throw ---
def test_reverb_throw_is_wet_and_fades_to_silence_by_its_end():
    """The patch runs from the word to REVERB_THROW_OVERHANG_S (2 s) past the gap's end, at full level up to the gap's
    end and faded to silence by the patch end; the wash just after the word is THROW_DB under the word (clearly heard)."""
    ws, we = SHORT
    gap_end = we + 0.6
    patch, start, p_end = fx.reverb_throw(TAKE, SR, ws, we, gap_end, BPM)
    assert fx.REVERB_THROW_OVERHANG_S == 2.0
    assert (start, p_end) == (ws, pytest.approx(gap_end + 2.0))
    assert len(patch) == n(p_end) - n(ws)
    assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-6
    wash = patch[n(we - ws):n(we - ws + fx.THROW_LEVEL_S)]
    assert abs(db(wash, TAKE[n(ws):n(we)]) - fx.THROW_DB) < 0.5
    assert fx.THROW_DB >= -3.0
    assert rms(patch[n(gap_end - ws - 0.2):n(gap_end - ws)]) > 0.3 * rms(wash)  # not faded within the gap
    assert rms(patch[n(gap_end - ws + 1.0):n(gap_end - ws + 1.2)]) > 0.02 * rms(wash)  # rings on under the next line
    assert max_jump(patch) < 0.05
    # wet only: the word's direct sound is not in it (it correlates poorly with the dry word)
    dry = TAKE[n(ws):n(we), 0].astype(np.float64)
    assert abs(np.corrcoef(patch[:len(dry), 0], dry)[0, 1]) < 0.5


def test_reverb_throw_decays_over_about_5_seconds():
    """The throw's reverb (impulse response): its decay from -5 dB to -35 dB, doubled (RT60), is about 5 s."""
    from pedalboard import Pedalboard, Reverb

    x = np.zeros((2, SR * 12), np.float32)
    x[:, 100] = 1
    y = Pedalboard([Reverb(**fx.THROW_REVERB)])(x, SR)[0].astype(np.float64)
    e = np.convolve(y * y, np.ones(n(0.05)) / n(0.05), "same")
    d = 10 * np.log10(e / e.max() + 1e-30)
    pk = int(np.argmax(e))
    rt60 = (np.argmax(d[pk:] < -35) - np.argmax(d[pk:] < -5)) / SR * 2
    assert 4.5 < rt60 < 5.5, rt60


def test_reverb_throw_whose_gap_ends_before_the_word_raises():
    with pytest.raises(ValueError, match="gap"):
        fx.reverb_throw(TAKE, SR, *SHORT, SHORT[1] - 0.1, BPM)


def _f0(x, at_s):
    import librosa

    y = np.asarray(x, dtype=np.float32).mean(1)
    f = librosa.yin(y, fmin=50, fmax=600, sr=SR, frame_length=2048, hop_length=256, center=True)
    return float(f[int(round(at_s * SR / 256))])


def test_tape_stop_falls():
    ws, we = LONG
    patch, start, end = fx.tape_stop(TAKE, SR, ws, we, BPM)
    assert start == pytest.approx(we - BEAT / 2)
    assert end > start
    assert len(patch) == n(end + X) - n(start - X)
    d = end - start
    at = lambda s: X + s  # patch time of section time start + s
    assert _f0(patch, at(0.03)) > 190
    late = _f0(patch, at(0.6 * d))
    assert late <= 110, f"pitch {late:.1f} Hz near the stop, want at most an octave under 220 Hz"
    assert rms(patch[n(at(0.55 * d)):n(at(0.65 * d))]) > 0.01  # still audible while it falls
    assert rms(patch[n(at(d)):]) == 0.0  # stopped


def test_delay_throw_is_echo_only():
    ws, we = SHORT
    patch = fx.delay_throw(TAKE, SR, ws, we, BPM)
    d = 0.75 * BEAT
    assert d == pytest.approx(0.375)
    peak = np.abs(patch).max()
    assert np.abs(patch[:n(d - 0.005)]).max() < 1e-3 * peak  # no direct sound
    first = int(np.argmax(np.abs(patch).max(1) > 0.01 * peak)) / SR
    assert d - 0.005 <= first <= d + 0.02
    levels = [rms(patch[n(k * d):n(k * d + 0.3)]) for k in range(1, 5)]
    assert all(b < a for a, b in zip(levels, levels[1:])), levels
    assert levels[-1] > 0.05 * levels[0]  # about 4 repeats
    assert len(patch) < n(4 * d + (we - ws) + 0.05)  # and no more


def test_reverse_swell_ends_at_word():
    """SWELL_BEATS (2) of reverb rising into the word, ending at its onset."""
    ws, we = SHORT
    patch, start = fx.reverse_swell(TAKE, SR, ws, we, BPM)
    assert fx.SWELL_BEATS == 2
    assert start == pytest.approx(ws - 2 * BEAT, abs=1 / SR)
    assert len(patch) == n(ws) - n(start)  # nothing after the word's onset
    hop = n(0.01)
    frames = np.array([rms(patch[i:i + hop]) for i in range(0, len(patch) - hop + 1, hop)])
    peak_at = (np.argmax(frames) * hop + hop / 2) / SR
    dur = len(patch) / SR
    assert peak_at >= 0.9 * dur, f"peak at {peak_at:.3f} of {dur:.3f} s"
    assert frames[: len(frames) // 4].max() < 0.25 * frames.max()  # it swells


def test_reverse_swell_may_start_before_the_section():
    patch, start = fx.reverse_swell(TAKE, SR, 0.5, 1.5, BPM)
    assert start < 0
    assert len(patch) == n(0.5) - n(start)


def _patches():
    ws, we = SHORT
    tele = fx.telephone(fx.span(TAKE, 0.6, 1.4), SR)
    under = fx.underwater(fx.span(TAKE, 0.6, 1.4), SR)
    st, s0, s1 = fx.stutter(TAKE, SR, ws, BPM)
    tp, t0, t1 = fx.tape_stop(TAKE, SR, *LONG, BPM)
    wst, w0, w1 = fx.word_stutter(TAKE, SR, LONG[0], LONG[0] + 0.8, LONG[0] + 0.8, BPM, LONG[0])
    return {
        "telephone": (tele, (0.6, 1.4)),
        "underwater": (under, (0.6, 1.4)),
        "word_stutter": (wst, (w0, w1)),
        "stutter": (st, None),
        "ping_pong_stutter": (fx.ping_pong_stutter(TAKE, SR, ws, BPM)[0], None),
        "tape_stop": (tp, (t0, t1)),
        "delay_throw": (fx.delay_throw(TAKE, SR, ws, we, BPM), None),
        "reverse_swell": (fx.reverse_swell(TAKE, SR, ws, we, BPM)[0], None),
        "echo": (fx.echo(TAKE, SR, ws, we, GAP[0], BPM)[0], None),
        "reverb_throw": (fx.reverb_throw(TAKE, SR, ws, we, we + 1.0, BPM)[0], None),
        "hard_tune": (fx.hard_tune(fx.span(TAKE, 0.7, 1.3), SR, [(X, 0.6 + X, A3)])[0], (0.7, 1.3)),
    }


EFFECTS = ["telephone", "underwater", "word_stutter", "stutter", "ping_pong_stutter", "tape_stop", "delay_throw", "reverse_swell", "echo",
           "reverb_throw", "hard_tune"]


@pytest.fixture(scope="module")
def patches():
    return _patches()


@pytest.mark.parametrize("effect", ["word_stutter", "stutter", "ping_pong_stutter", "tape_stop", "delay_throw", "reverse_swell", "echo",
                                    "reverb_throw"])
def test_no_clicks(effect, patches):
    """Patches whose edges are silence or the dry take: the largest sample-to-sample jump in the first and last 10 ms
    is below 0.05 (the take's own largest jump is about 0.034)."""
    patch, where = patches[effect]
    assert max_jump(patch[:n(0.01)]) < 0.05
    assert max_jump(patch[-n(0.01):]) < 0.05
    if where is None:  # an add patch: no jump anywhere, and it starts and ends at silence
        assert max_jump(patch) < 0.05
        assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-3


@pytest.mark.parametrize("effect", ["telephone", "underwater", "word_stutter", "tape_stop", "hard_tune"])
def test_no_clicks_through_the_crossfades(effect, patches):
    """A replace patch as played: through each crossfade the jump is no larger than the larger of the take's and the
    patch's own there (the crossfade adds no step). A fixed 0.05 does not fit telephone: its band-passed, level-matched
    sound has jumps of about 0.055 everywhere, from its 3.4 kHz content, not from a click."""
    patch, (start, end) = patches[effect]
    out = played(TAKE, patch, start, end)
    a = n(start - X)
    for lo, hi in [(n(start - 2 * X), n(start + X)), (n(end - X), n(end + 2 * X))]:
        own = max(max_jump(TAKE[lo:hi]), max_jump(patch[max(lo - a, 0):hi - a]))
        assert max_jump(out[lo:hi]) <= own * 1.02 + 1e-4


@pytest.mark.parametrize("effect", EFFECTS)
def test_float32_stereo(effect, patches):
    patch, _ = patches[effect]
    assert patch.dtype == np.float32 and patch.ndim == 2 and patch.shape[1] == 2
    assert np.isfinite(patch).all()


def test_match_level():
    dry = fx.span(TAKE, 0.6, 1.4)
    assert db(fx.match_level(dry * 0.5, dry), dry) == pytest.approx(0, abs=0.25)  # loud's -60 dBFS gate moves a little
    with pytest.raises(ValueError):
        fx.match_level(np.zeros_like(dry), dry)


@pytest.mark.parametrize("call", [
    lambda: fx.stutter(TAKE, SR, TAKE_S - 0.05, BPM),  # its slice runs past the take
    lambda: fx.stutter(TAKE, SR, -0.1, BPM),  # the word starts before the take
    lambda: fx.stutter(TAKE, SR, 2.5, 0),
    lambda: fx.tape_stop(TAKE, SR, 1.5, 0.5, BPM),
    lambda: fx.tape_stop(TAKE, SR, 3.5, TAKE_S, BPM),  # the stop runs past the take
    lambda: fx.delay_throw(TAKE, SR, 2.8, 2.5, BPM),
    lambda: fx.reverse_swell(TAKE, SR, 2.5, 2.5, BPM),
    lambda: fx.telephone(TAKE[:, 0], SR),  # not samples x channels
])
def test_invalid_input_raises(call):
    with pytest.raises(ValueError):
        call()


def test_reverse_swell_of_a_quiet_low_word_is_levelled_not_nan():
    """An 80 Hz word just over levels.loud's -60 dBFS gate: after the 250 Hz high-pass its reverb tail sits under the
    gate, so the swell is levelled on a gate-safe measure."""
    t = np.arange(int(3.0 * SR)) / SR
    x = _note(t, 1.5, 2.0, f0=80.0) * (0.004 / 0.25)
    take = np.stack([x, x], axis=1).astype(np.float32)
    patch, start = fx.reverse_swell(take, SR, 1.5, 2.0, BPM)
    assert np.isfinite(patch).all()
    assert 0 < np.abs(patch).max() < 0.05


def test_reverse_swell_of_silence_raises():
    take = np.zeros((int(3.0 * SR), 2), dtype=np.float32)
    with pytest.raises(ValueError):
        fx.reverse_swell(take, SR, 1.5, 2.0, BPM)


@pytest.mark.parametrize("effect", ["telephone", "underwater"])
def test_filters_keep_the_timing(effect):
    """Zero-phase: the cross-correlation of input and output peaks at lag 0."""
    dry = fx.span(TAKE, 0.6, 1.4)
    wet = getattr(fx, effect)(dry, SR)
    a, b = dry.mean(1).astype(np.float64), wet.mean(1).astype(np.float64)
    m = 1 << int(np.ceil(np.log2(2 * len(a))))
    xc = np.fft.irfft(np.fft.rfft(b, m) * np.conj(np.fft.rfft(a, m)), m)
    lags = np.r_[np.arange(0, 200), np.arange(-200, 0)]
    vals = np.r_[xc[:200], xc[-200:]]
    assert lags[np.argmax(vals)] == 0


def test_other_sample_rates_raise():
    with pytest.raises(ValueError):
        fx.telephone(fx.span(TAKE, 0.6, 1.4), 48000)


def test_tape_stop_of_a_word_shorter_than_half_a_beat_raises():
    with pytest.raises(ValueError):
        fx.tape_stop(TAKE, SR, 2.5, 2.7, BPM)


def _faint_take():
    """The synthetic take scaled so its peak is about -70 dBFS: nonzero, but under levels.loud's -60 dBFS gate."""
    return (TAKE * (10 ** (-70 / 20) / np.abs(TAKE).max())).astype(np.float32)


@pytest.mark.parametrize("call", [
    lambda t: fx.reverse_swell(t, SR, *SHORT, BPM),
    lambda t: fx.delay_throw(t, SR, *SHORT, BPM),
    lambda t: fx.telephone(fx.span(t, 0.6, 1.4), SR),
    lambda t: fx.underwater(fx.span(t, 0.6, 1.4), SR),
    lambda t: fx.echo(t, SR, *SHORT, GAP[0], BPM),
    lambda t: fx.reverb_throw(t, SR, *SHORT, SHORT[1] + 0.5, BPM),
    lambda t: fx.match_level(fx.span(TAKE, 0.6, 1.4), fx.span(t, 0.6, 1.4)),
    lambda t: fx.match_level(fx.span(t, 0.6, 1.4), fx.span(TAKE, 0.6, 1.4)),
])
def test_a_word_under_the_gate_raises_instead_of_nan(call):
    t = _faint_take()
    assert 0 < np.abs(t).max() < 10 ** (-60 / 20)
    with pytest.raises(ValueError, match="silent"):
        call(t)


def test_the_faint_word_error_names_its_time():
    with pytest.raises(ValueError, match=r"2\.5-2\.8 s"):
        fx.reverse_swell(_faint_take(), SR, *SHORT, BPM)
    with pytest.raises(ValueError, match=r"2\.5-2\.8 s"):
        fx.delay_throw(_faint_take(), SR, *SHORT, BPM)


def test_delay_throw_of_a_word_with_nothing_in_the_echo_band_raises():
    t = np.arange(int(4.0 * SR)) / SR
    x = _note(t, 2.0, 2.4, f0=60.0) * 0.004 / 0.25  # a faint 60 Hz hum: over the gate, gone after the band-pass
    take = np.stack([x, x], axis=1).astype(np.float32)
    with pytest.raises(ValueError, match="2.0-2.4 s"):
        fx.delay_throw(take, SR, 2.0, 2.4, BPM)


# --- hard tune -------------------------------------------------------------------------------------------------------
# Hard tune (owner 2026-11-29, "B3-hard-steps" of the listening spike): WORLD analysis and resynthesis at 1 ms frames,
# every voiced frame's pitch locked to a note (inside a written note that note; in gaps and past the notes the nearest
# written note in time), so each note change is an instant step: no scoop, no vibrato.

A3, C4, D4, E4 = 57, 60, 62, 64
EDGE = fx.HARD_TUNE_EDGE_S  # the tuned audio fades in and out over this, just inside the handles


def _sung(f0, seconds=1.2):
    """A stereo span (handles included) of a band-limited saw (6 harmonics) whose pitch follows f0(t) in Hz, with a
    20 ms attack and 40 ms release, float32."""
    t = np.arange(n(seconds)) / SR
    phase = 2 * np.pi * np.cumsum(f0(t)) / SR
    saw = sum(np.sin(k * phase) / k for k in range(1, 7)) * (2 / np.pi)
    env = np.clip(t / 0.02, 0, 1) * np.clip((seconds - t) / 0.04, 0, 1)
    x = 0.25 * saw * env
    return np.stack([x, x], axis=1).astype(np.float32)


def _hz(m):
    return 440 * 2 ** ((m - 69) / 12)


def _steady(midi, seconds=1.2, vib_cents=30.0):
    """A voice held near `midi` (fractional) with a +-vib_cents vibrato at 5.5 Hz."""
    return _sung(lambda t: _hz(midi) * 2 ** (vib_cents / 1200 * np.sin(2 * np.pi * 5.5 * t)), seconds)


def _world_pitch(y, frame_ms=5.0):
    """WORLD's (harvest) re-measured pitch of y: (frame times in s, MIDI, NaN where unvoiced)."""
    import pyworld as pw

    mono = np.ascontiguousarray(np.asarray(y, dtype=np.float64).mean(axis=1))
    f0, t = pw.harvest(mono, SR, f0_floor=70.0, f0_ceil=1000.0, frame_period=frame_ms)
    return t, np.where(f0 > 0, 69 + 12 * np.log2(np.maximum(f0, 1e-9) / 440), np.nan)


def _cents_off(y, target, lo, hi):
    """|cents| from `target` (MIDI) of every voiced re-measured frame of y between lo and hi seconds."""
    t, m = _world_pitch(y)
    sel = (t >= lo) & (t <= hi) & np.isfinite(m)
    assert sel.sum() >= 10, f"only {sel.sum()} voiced frames between {lo} and {hi} s"
    return np.abs(m[sel] - target) * 100


def _periods(x, hi_hz=400.0, every=1):
    """(time in s, MIDI pitch) of every period of x's fundamental, from the rising zero crossings of x low-passed at
    hi_hz (zero-phase): a pitch measure with one-period time resolution, unlike a tracker's frames (every: the pitch
    over that many periods at a time, sliding by one)."""
    from scipy.signal import butter, sosfiltfilt

    y = sosfiltfilt(butter(4, hi_hz, btype="lowpass", fs=SR, output="sos"), np.asarray(x, dtype=np.float64).mean(1))
    up = np.flatnonzero((y[:-1] < 0) & (y[1:] >= 0))
    at = up + (-y[up]) / (y[up + 1] - y[up])  # sub-sample crossing
    return (at[every:] + at[:-every]) / 2 / SR, 69 + 12 * np.log2(SR * every / (at[every:] - at[:-every]) / 440)


def test_hard_tune_locks_every_voiced_frame_to_its_note():
    """A voice 40 cents sharp of A3 with a +-30 cent vibrato, under one A3: every voiced frame comes out within 10 cents
    of A3 (the vibrato is gone: no scoop, no vibrato is added)."""
    seconds = 1.2
    x = _steady(57.4, seconds)
    y = fx.hard_tune(x, SR, [(X, seconds - X, A3)])[0]
    cents = _cents_off(y, A3, X + EDGE + 0.02, seconds - X - EDGE - 0.05)
    assert cents.max() < 10, f"worst frame {cents.max():.1f} cents off A3"
    dry = _cents_off(x, A3, X + EDGE + 0.02, seconds - X - EDGE - 0.05)
    assert dry.max() > 60  # the input really was off


def test_hard_tune_takes_the_written_note_even_far_from_the_voice():
    """A voice on A3 under a C4 note: it is moved the 3 semitones to C4 (the written note, not the nearest note of any
    key)."""
    seconds = 1.2
    y = fx.hard_tune(_steady(57.0, seconds), SR, [(X, seconds - X, C4)])[0]
    cents = _cents_off(y, C4, X + EDGE + 0.02, seconds - X - EDGE - 0.05)
    assert cents.max() < 10, f"worst frame {cents.max():.1f} cents off C4"


def test_hard_tune_targets_step_at_the_note_boundary_within_a_frame():
    """The per-frame target (1 ms frames): the note playing at each frame, so the step between two touching notes falls
    within one frame (1 ms) of their boundary."""
    t = np.arange(0, 1.2, fx.HARD_TUNE_FRAME_MS / 1000)
    tg = fx._hard_tune_targets(t, [(0.1, 0.6, A3), (0.6, 1.1, C4)])
    step = t[np.flatnonzero(np.diff(tg) != 0) + 1]
    assert len(step) == 1 and abs(step[0] - 0.6) <= 0.001 + 1e-9, step


def test_hard_tune_steps_at_the_note_boundary_in_the_audio():
    """A voice held on A3 under an A3 then a C4: the per-period pitch of the output is A3 up to the boundary and C4
    from it, an instant step: the measured pitch crosses the half-way point within 2 ms of the boundary, and the
    periods more than 6 ms either side are on their notes: their median within 5 cents, each within 25 (WORLD lays its
    pulses on whole samples, so one period may read a sample long or short: 10 cents of C4's 168-sample period)."""
    seconds, mid = 1.2, 0.6
    y = fx.hard_tune(_steady(57.0, seconds, vib_cents=0.0), SR, [(X, mid, A3), (mid, seconds - X, C4)])[0]
    tp, m = _periods(y)
    near = (tp > mid - 0.03) & (tp < mid + 0.03)
    k = np.flatnonzero(near)
    cross = [i for i in k[:-1] if m[i] < 58.5 <= m[i + 1]]
    assert len(cross) == 1, list(zip(tp[near], m[near]))
    i = cross[0]
    at = tp[i] + (58.5 - m[i]) / (m[i + 1] - m[i]) * (tp[i + 1] - tp[i])
    assert abs(at - mid) <= 0.002, f"the step lands {1000 * (at - mid):+.1f} ms from the boundary"
    before = (tp > X + EDGE + 0.02) & (tp < mid - 0.006)
    after = (tp > mid + 0.006) & (tp < seconds - X - EDGE - 0.05)
    for sel, note in [(before, A3), (after, C4)]:
        cents = (m[sel] - note) * 100
        assert abs(np.median(cents)) < 5 and np.abs(cents).max() < 25, (note, cents)


def test_hard_tune_targets_gaps_and_ends_take_the_nearest_note_in_time():
    """Outside the written notes a frame takes the note nearest in time (a gap's first half the note before, its second
    half the note after; before the first note that note; past the last note that note), up to HARD_TUNE_REACH_S away;
    further away it has no target (NaN)."""
    reach = fx.HARD_TUNE_REACH_S
    t = np.array([0.05, 0.2, 0.55, 0.65, 0.9, 1.0 + reach - 0.01, 1.0 + reach + 0.01])
    tg = fx._hard_tune_targets(t, [(0.1, 0.5, A3), (0.7, 1.0, C4)])
    assert list(tg[:6]) == [A3, A3, A3, C4, C4, C4] and np.isnan(tg[6]), tg


def test_hard_tune_locks_the_voice_in_a_gap_between_notes():
    """A voice gliding from A3 up to C4 across a 0.2 s gap between an A3 and a C4 note: the gap's audio is locked too,
    to A3 in its first half and C4 in its second (frames well clear of the step)."""
    seconds = 1.2
    f = lambda t: _hz(57 + 3 * np.clip((t - 0.5) / 0.2, 0, 1))
    y = fx.hard_tune(_sung(f, seconds), SR, [(X, 0.5, A3), (0.7, seconds - X, C4)])[0]
    assert _cents_off(y, A3, 0.51, 0.57).max() < 10  # 30 ms clear of the step: harvest's window spans ~3 periods
    assert _cents_off(y, C4, 0.63, 0.69).max() < 10


def test_hard_tune_makes_noisy_voiced_frames_pitched_again():
    """A loud voiced frame that WORLD reads as mostly aperiodic (its aperiodicity under 4 kHz over 0.6) would come out
    as noise whatever its new pitch: it takes the aperiodicity of the nearest periodic voiced frame within 100 ms. A
    noisy frame further than that, a quiet one (more than 15 dB under the loudest), and unvoiced frames stay."""
    frames, bins = 400, 513
    f0 = np.full(frames, 220.0)
    f0[300:] = 0.0  # unvoiced
    sp = np.ones((frames, bins))
    sp[250] *= 10 ** (-20 / 10)  # quiet
    ap = np.full((frames, bins), 0.1)
    ap[40:60] = 0.9  # noisy, beside the clean frames
    ap[100:300] = 0.9  # noisy; its middle lies over 100 frames (100 ms) from any clean voiced frame
    ap[300:] = 0.95  # unvoiced
    ap[99] = 0.2  # the clean frame nearest the long noisy run's start
    rep, count = fx._periodic_again(f0, sp, ap, SR, 1.0)
    assert np.array_equal(rep[40:60], np.full((20, bins), 0.1))
    assert np.array_equal(rep[100:200], np.full((100, bins), 0.2))  # frames 100-199 are within 100 frames of frame 99
    assert np.array_equal(rep[200:300], ap[200:300]) and np.array_equal(rep[300:], ap[300:])
    assert np.array_equal(rep[250], ap[250])
    assert count == 20 + 100


def test_hard_tune_re_pitches_the_noisy_voiced_frames(monkeypatch):
    """A voice on A3 under a C4 note, breathy (loud noise over it) from 0.4 to 0.6 s, where WORLD reads its voiced
    frames as noise: hard tune gives them a periodic neighbour's aperiodicity (_periodic_again), so the breathy stretch
    comes out pitched at C4: the output there repeats at C4's period (normalised correlation over 0.3), where the same
    resynthesis without the repair is noise (under a fifth of that)."""
    x = _steady(57.0, 1.2, vib_cents=0.0).astype(np.float64)
    t = np.arange(len(x)) / SR
    breathy = (t > 0.4) & (t < 0.6)
    x[breathy] *= 0.6
    x = (x + (np.random.default_rng(0).standard_normal(len(x)) * 0.2 * breathy)[:, None]).astype(np.float32)
    real, got = fx._periodic_again, {}

    def spy(*a):
        out = real(*a)
        got["repaired"] = out[1]
        return out

    def periodicity(z):
        z = np.asarray(z[n(0.42):n(0.58), 0], dtype=np.float64)
        lag = int(round(SR / _hz(C4)))
        a, b = z[:-lag], z[lag:]
        return float(np.dot(a, b) / np.sqrt(np.dot(a, a) * np.dot(b, b)))

    monkeypatch.setattr(fx, "_periodic_again", spy)
    y = fx.hard_tune(x, SR, [(X, 1.2 - X, C4)])[0]
    assert got["repaired"] >= 150, got  # the 200 ms stretch at 1 ms frames
    monkeypatch.setattr(fx, "_periodic_again", lambda f0, sp, ap, sr, frame_ms: (ap.copy(), 0))
    y0 = fx.hard_tune(x, SR, [(X, 1.2 - X, C4)])[0]
    assert periodicity(y) > 0.3 and periodicity(y) > 5 * periodicity(y0), (periodicity(y), periodicity(y0))


def test_hard_tune_locks_a_phrase_end_sung_past_the_last_note():
    """The stage's span may run past the line's last written note, through SoulX's sung extension and release: a span
    ending 0.4 s after its last note (the stage's own path, _apply) locks the voice there to that last note."""
    take = TAKE.copy()  # its long note: 220 Hz with a +-30 cent vibrato, 0.5-1.5 s
    m = {"id": "t", "effect": "hard_tune", "word_start_s": 0.5, "word_end_s": 1.5, "notes": [[0.5, 1.1, A3]],
         "words": "la"}
    start = 0.47
    far = []
    y, p0, p1, _ = fx._apply(m, take, start, BPM, far)
    assert (p0, p1) == (start, 1.5) and far == []
    tail = (1.1 - start + X + 0.03, 1.5 - start + X - 0.06)  # in the patch's time: the 0.4 s past the note, clear of
    # the step and of the release
    cents = _cents_off(y, A3, *tail)
    assert cents.max() < 10, f"worst frame past the last note {cents.max():.1f} cents off A3"
    assert _cents_off(fx.span(take, start, 1.5), A3, *tail).max() > 20  # the dry voice there has its vibrato


def test_hard_tune_voiced_only_in_the_handles_raises():
    """A voice only in the 0.01 s handles (the interior silent): nothing inside them to tune, and that is the error."""
    x = _steady(57.0, 1.0)
    x[n(X):n(1.0 - X)] = 0
    with pytest.raises(ValueError, match="no voiced singing inside the handles"):
        fx.hard_tune(x, SR, [(0.3, 0.6, A3)])


def test_hard_tune_lifting_the_resynthesis_more_than_6_db_raises(monkeypatch):
    """The level match never lifts WORLD's resynthesis by more than HARD_TUNE_MAX_GAIN_DB: a resynthesis 10 dB too
    quiet raises, naming the span."""
    import pyworld as pw

    real = pw.synthesize
    monkeypatch.setattr(pw, "synthesize", lambda *a, **k: real(*a, **k) * 10 ** (-10 / 20))
    with pytest.raises(ValueError, match=r"span of 1\.200 s .* more than the 6 dB"):
        fx.hard_tune(_steady(57.0, 1.2), SR, [(X, 1.2 - X, A3)])


def test_hard_tune_keeps_level():
    seconds = 1.2
    x = _steady(57.16, seconds)
    y = fx.hard_tune(x, SR, [(X, 0.6, A3), (0.6, seconds - X, C4)])[0]
    assert abs(db(y, x)) < 0.5


def test_hard_tune_adds_no_delay_and_leaves_the_handles():
    """A tone pulsing in loudness five times a second, under one A3: its loudness envelope comes out at the same time as
    the input's (no latency, within 1 ms), and the handles are the input itself, sample for sample."""
    seconds = 1.0
    x = _steady(57.16, seconds, vib_cents=0.0)
    t = np.arange(len(x)) / SR
    x = (x * (0.65 + 0.35 * np.sign(np.sin(2 * np.pi * 5 * t)))[:, None]).astype(np.float32)
    y = fx.hard_tune(x, SR, [(X, seconds - X, A3)])[0]
    assert y.shape == x.shape and y.dtype == np.float32
    hop = n(0.001)

    def env(z):
        z = np.asarray(z[n(0.1):n(0.9), 0], dtype=np.float64)
        e = np.sqrt(np.convolve(z * z, np.ones(n(0.005)) / n(0.005), "same"))[::hop]
        return e - e.mean()

    ex, ey = env(x), env(y)
    lags = range(-10, 11)
    best = max(lags, key=lambda k: float(np.dot(np.roll(ey, -k), ex)))
    assert abs(best) <= 1, f"the output lags the input by {best} ms"
    assert np.array_equal(y[:n(X)], x[:n(X)]) and np.array_equal(y[-n(X):], x[-n(X):])


def test_hard_tune_on_the_take_has_no_clicks_through_the_crossfades():
    """On the synthetic take's long note, played with the engine's crossfades: no jump larger than the take's own."""
    start, end = 0.7, 1.3
    patch = fx.hard_tune(fx.span(TAKE, start, end), SR, [(X, end - start + X, A3)])[0]
    out = played(TAKE, patch, start, end)
    assert max_jump(out) < 0.05


@pytest.mark.parametrize("notes, what", [
    ([], "no notes"),
    ([(0.1, 0.1, A3)], "ends"),
    ([(0.1, 0.5, A3), (0.4, 0.8, C4)], "overlap"),
    ([(0.1, 5.0, A3)], "outside"),
    ([(-0.1, 0.5, A3)], "outside"),
    ([(0.1, 0.5, 57.5)], "whole MIDI note"),
])
def test_hard_tune_bad_notes_raise(notes, what):
    with pytest.raises(ValueError, match=what):
        fx.hard_tune(_steady(57.0, 1.0), SR, notes)


def test_hard_tune_notes_over_the_handles_raise():
    x = _steady(57.0, 1.0)
    with pytest.raises(ValueError, match="handles"):
        fx.hard_tune(x, SR, [(0.0, 0.5, A3)])
    with pytest.raises(ValueError, match="handles"):
        fx.hard_tune(x, SR, [(0.5, 1.0, A3)])


def test_hard_tune_other_sample_rates_raise():
    with pytest.raises(ValueError, match="44100"):
        fx.hard_tune(_steady(57.0, 1.0), 48000, [(0.1, 0.5, A3)])


def test_hard_tune_of_silence_raises_and_names_the_notes():
    x = np.zeros((n(1.2), 2), dtype=np.float32)
    with pytest.raises(ValueError, match=r"nothing could be tuned under the notes \[\(0\.35, 0\.85, 57\)\]"):
        fx.hard_tune(x, SR, [(0.35, 0.85, A3)])


def test_hard_tune_note_over_silence_beside_a_sung_one_is_fine():
    x = _steady(57.16, 1.2)
    x[n(0.7):] = 0
    y = fx.hard_tune(x, SR, [(X, 0.6, A3), (0.75, 1.1, C4)])[0]
    assert _cents_off(y, A3, X + EDGE + 0.02, 0.55).max() < 10


def test_hard_tune_reports_a_note_sung_far_from_its_written_note_and_still_locks_it():
    """A voice on A3 under an A3 then an A4 note (12 semitones over what is sung): no error; the A4 note is returned
    among the far notes (its index and median sung pitch, so the step text can say so) and is locked to A4 all the
    same."""
    seconds, mid = 1.2, 0.6
    y, far = fx.hard_tune(_steady(57.0, seconds, vib_cents=0.0), SR, [(X, mid, A3), (mid, seconds - X, 69)])
    assert len(far) == 1 and far[0][0] == 1 and abs(far[0][1] - 57.0) < 0.2, far
    # the pitch over 4 periods at a time (harvest misreads this resynthesis an octave low: a 220 Hz voice's envelope
    # played at 440 Hz; and at A4's 100-sample period WORLD's whole-sample pulses jitter single periods by ~30 cents)
    tp, m = _periods(y, 600.0, every=4)
    cents = (m[(tp > mid + 0.02) & (tp < seconds - X - EDGE - 0.05)] - 69) * 100
    assert abs(np.median(cents)) < 5 and np.abs(cents).max() < 25, cents


def test_hard_tune_reports_nothing_when_the_notes_match():
    seconds = 1.2
    _, far = fx.hard_tune(_steady(57.16, seconds), SR, [(X, seconds - X, A3)])
    assert far == []


FIXTURE_TAKE = Path(__file__).resolve().parents[5] / "packages/engine-adapter/test/fixtures/vocal-fx-split/take.ogg"


def _take_notes(x):
    """Notes for the fixture SoulX take (it has no score here), from its own pitch: WORLD's (harvest, 5 ms) pitch
    median-filtered over 7 frames, rounded to the semitone, runs of 60 ms or more; touching notes meet halfway, and
    notes less than 0.12 s apart too (as a score's notes meet within a phrase)."""
    from scipy.ndimage import median_filter

    t, m = _world_pitch(x)
    v = np.isfinite(m)
    q = np.where(v, np.round(median_filter(np.where(v, m, 0), 7)), -1)
    q[~v] = -1
    dt, notes, i = t[1] - t[0], [], 0
    while i < len(q):
        j = i
        while j < len(q) and q[j] == q[i]:
            j += 1
        if q[i] > 0 and (j - i) * dt >= 0.06:
            notes.append([t[i] - dt / 2, t[j - 1] + dt / 2, int(q[i])])
        i = j
    for a, b in zip(notes, notes[1:]):
        if b[0] - a[1] < 0.12:
            a[1] = b[0] = (a[1] + b[0]) / 2
    end = len(x) / SR - 0.02
    return [(max(a, 0.02), min(b, end), mm) for a, b, mm in notes if min(b, end) > max(a, 0.02)]


@pytest.fixture(scope="module")
def fixture_tuned():
    x, sr = sf.read(FIXTURE_TAKE, dtype="float32", always_2d=True)
    assert sr == SR
    notes = _take_notes(x)
    return x, notes, fx.hard_tune(x, SR, notes)[0]


def test_hard_tune_on_a_real_soulx_take_plays_every_voiced_frame_on_its_note():
    """The pitch track WORLD resynthesises the fixture take with (its harvest analysis at 1 ms frames, locked): every
    voiced frame under or near (HARD_TUNE_REACH_S) a note is exactly on its target (within 0.01 cent), each change of
    note is one frame (1 ms), and the unvoiced frames stay unvoiced."""
    import pyworld as pw

    x, sr = sf.read(FIXTURE_TAKE, dtype="float32", always_2d=True)
    notes = _take_notes(x)
    mono = np.ascontiguousarray(x.mean(axis=1).astype(np.float64))
    f0, t = pw.harvest(mono, SR, f0_floor=fx.HARD_TUNE_F0_FLOOR, f0_ceil=fx.HARD_TUNE_F0_CEIL,
                       frame_period=fx.HARD_TUNE_FRAME_MS)
    target = fx._hard_tune_targets(t, notes)
    lock = (f0 > 0) & np.isfinite(target)
    new = fx._locked_f0(f0, target, lock)
    assert lock.mean() > 0.4  # a sung take: lots to lock
    assert np.abs(1200 * np.log2(new[lock] / _hz(target[lock]))).max() < 0.01
    assert np.array_equal(new[f0 == 0], f0[f0 == 0]) and np.array_equal(new[~lock], f0[~lock])
    for s, e, m in notes:  # inside every note, the locked track holds the note: the step is at its edge
        k = lock & (t >= s) & (t < e)
        assert np.all(np.round(69 + 12 * np.log2(new[k] / 440), 6) == m)


def test_hard_tune_on_a_real_soulx_take_sounds_on_its_notes(fixture_tuned):
    """The fixture SoulX take, tuned whole, re-measured (harvest, 5 ms) inside each note of 0.15 s or more, 25 ms clear
    of its edges (harvest's window reaches over the step), where the dry take is voiced: every note's median within 15
    cents, nearly every frame within 10 cents. The rest is harvest's own noise on the resynthesis (its pitch track is
    exact: the test above), as the spike measured (B3 read about 85 % within 30 cents on its chorus)."""
    x, notes, y = fixture_tuned
    td, md = _world_pitch(x)
    tw, mw = _world_pitch(y)
    per_note, dry_note, all_dev, all_dry = [], [], [], []
    for s, e, m in notes:
        k = (tw > s + 0.025) & (tw < e - 0.025) & np.isfinite(md) & np.isfinite(mw)
        if e - s < 0.15 or k.sum() < 5:
            continue
        dev = np.abs(mw[k] - m) * 100
        per_note.append(np.median(dev))
        dry_note.append(np.median(np.abs(md[k] - m) * 100))
        all_dev.append(dev)
        all_dry.append(np.abs(md[k] - m) * 100)
    within = float(np.mean(np.concatenate(all_dev) < 10))
    dry_within = float(np.mean(np.concatenate(all_dry) < 10))
    print(f"fixture hard tune: {len(per_note)} notes, per-note median |dev| tuned {np.median(per_note):.1f} "
          f"(worst {max(per_note):.1f}) vs dry {np.median(dry_note):.1f} (worst {max(dry_note):.1f}) cents; frames "
          f"within 10 cents tuned {within:.1%}, dry {dry_within:.1%}")
    # measured 2026-11-29: 24 notes, tuned median 2.0 (worst 10.2) vs dry 7.9 (worst 20.5); within 10 cents 96.5 % vs 65.3 %
    assert len(per_note) >= 20
    assert max(per_note) < 15, sorted(per_note)[-5:]
    assert within >= 0.9, f"{within:.1%} of the tuned frames within 10 cents of their note"


def test_hard_tune_on_a_real_soulx_take_keeps_level_and_handles(fixture_tuned):
    x, _, y = fixture_tuned
    assert y.shape == x.shape
    assert abs(db(y, x)) < 0.5
    assert np.array_equal(y[:n(X)], x[:n(X)]) and np.array_equal(y[-n(X):], x[-n(X):])


def test_hard_tune_on_a_real_soulx_take_has_no_clicks_through_the_crossfades(fixture_tuned):
    """Spans of the fixture take hard-tuned as the stage does (the span with its handles, notes inside them), played
    with the engine's crossfades: through each crossfade and the tuned audio's own fade just inside it, no jump larger
    than the larger of the take's and the patch's own nearby."""
    x, notes, _ = fixture_tuned
    for start, end in [(1.0, 2.0), (4.3, 5.1), (9.0, 10.2)]:
        p = fx.span(x, start, end)
        tune, _ = fx._tune_notes(notes, start, len(p))
        patch = fx.hard_tune(p, SR, tune)[0]
        out = played(x, patch, start, end)
        # the patch's fully tuned audio for 30 ms past its fade in, and before its fade out
        tuned = {"start": patch[n(X + EDGE):n(X + EDGE + 0.03)], "end": patch[-n(X + EDGE + 0.03):-n(X + EDGE)]}
        for side, lo, hi in [("start", n(start - 2 * X), n(start + EDGE + X)),
                             ("end", n(end - EDGE - X), n(end + 2 * X))]:
            own = max(max_jump(x[lo:hi]), max_jump(tuned[side]))
            assert max_jump(out[lo:hi]) <= own * 1.02 + 1e-4, (start, end, side)


# ---- the fx stage -------------------------------------------------------------------------------------------------
import base64
import io
import json

import soundfile as sf


class FakeJob:
    def __init__(self):
        self.steps = []

    def check_cancelled(self):
        pass

    def step(self, step_id, label):
        job = self

        class Step:
            def done(self, text, numbers, files):
                job.steps.append((step_id, label, text, list(files)))

        return Step()


def _b64(y, sr=SR):
    buf = io.BytesIO()
    sf.write(buf, y, sr, format="WAV", subtype="FLOAT")
    return base64.b64encode(buf.getvalue()).decode()


def _moment(i, effect, ws, we, notes=(), words="la"):
    return {"id": i, "effect": effect, "word_start_s": ws, "word_end_s": we, "notes": [list(x) for x in notes],
            "words": words}


_NO_PREVIOUS = object()


def _params(moments, take=None, sr=SR, previous=None):
    """previous: the section's "previous" (None: no take sang before it; _NO_PREVIOUS: the key left out)."""
    take = TAKE if take is None else take
    sec = {"segment": "Chorus 1", "audio": _b64(take, sr), "moments": moments}
    if previous is not _NO_PREVIOUS:
        sec["previous"] = previous
    return {"stage": "fx", "bpm": BPM, "sections": [sec]}


def test_run_writes_patches_and_json(tmp_path):
    job = FakeJob()
    res = fx.run(_params([_moment("m1", "telephone", LONG[0], LONG[1]),
                          _moment("m2", "delay_throw", SHORT[0], SHORT[1])]), tmp_path, job)
    assert res == {"file": str(tmp_path / "fx.json"), "kind": "json"}
    data = json.loads((tmp_path / "fx.json").read_text())
    assert data["dropped"] == []
    p1, p2 = data["patches"]
    assert p1["id"] == "m1" and p1["segment"] == "Chorus 1" and p1["file"] == "m1.wav" and "preview_file" not in p1 and "preview_end_s" not in p1
    assert abs(p1["start_s"] - (LONG[0] - 0.03)) < 0.05 and p1["end_s"] == LONG[1]
    y, sr = sf.read(tmp_path / "m1.wav", always_2d=True)
    assert sr == SR and abs(len(y) / SR - (p1["end_s"] - p1["start_s"] + 2 * X)) < 2 / SR
    assert p2["file"] == "m2.wav" and p2["preview_file"] == "m2_preview.wav"
    assert p2["end_s"] > p2["start_s"] and abs(p2["start_s"] - (SHORT[0] - 0.03)) < 0.05
    d, _ = sf.read(tmp_path / "m2.wav", always_2d=True)
    pv, _ = sf.read(tmp_path / "m2_preview.wav", always_2d=True)
    assert len(pv) == len(d) and np.abs(pv).max() > 0
    assert len(job.steps) == 1 and job.steps[0][2].startswith("Chorus 1: 2 effects")
    assert p2["without_file"] == "m2_without.wav" and "without_file" not in p1
    wo, _ = sf.read(tmp_path / "m2_without.wav", always_2d=True)
    assert len(wo) == len(pv)
    assert set(job.steps[0][3]) == {"m1.wav", "m2.wav", "m2_preview.wav", "m2_without.wav"}


def test_run_runs_every_effect(tmp_path):
    notes = [(LONG[0] - 0.03, LONG[1], 57)]
    ms = [_moment("a", "underwater", LONG[0], LONG[1]), _moment("b", "stutter", SHORT[0], SHORT[1]),
          _moment("c", "tape_stop", LONG[0], LONG[1]), _moment("d", "hard_tune", LONG[0], LONG[1], notes),
          _moment("e", "reverse_swell", SHORT[0], SHORT[1])]
    fx.run(_params(ms), tmp_path, FakeJob())
    data = json.loads((tmp_path / "fx.json").read_text())
    assert [p["id"] for p in data["patches"]] == list("abcde")
    assert "preview_file" in data["patches"][4] and "preview_file" in data["patches"][1]  # the stutter is an add effect
    assert "preview_file" not in data["patches"][0]


def _echo_moment(i="m", gap=GAP):
    m = _moment(i, "echo", *SHORT, words="yet")
    m.update(words_start_s=SHORT[0], gap_start_s=gap[0], gap_end_s=gap[1])
    return m


def test_run_new_effects(tmp_path):
    """Each new effect through the fx stage: replace ones without previews, add ones with a preview, its start and its
    end."""
    ws = _moment("w", "word_stutter", LONG[0], LONG[0] + 0.8, [(LONG[0], LONG[0] + 0.8, 57)])
    rt = _moment("r", "reverb_throw", LONG[0], LONG[1])
    rt["gap_end_s"] = SHORT[0] - 0.1
    st = _moment("s", "stutter", SHORT[0], SHORT[1])
    (tmp_path / "1").mkdir()
    fx.run(_params([ws]), tmp_path / "1", FakeJob())
    w = json.loads((tmp_path / "1" / "fx.json").read_text())["patches"][0]
    assert "preview_file" not in w and "preview_start_s" not in w
    y, _ = sf.read(tmp_path / "1" / "w.wav", always_2d=True)
    assert abs(len(y) - (w["end_s"] - w["start_s"] + 2 * X) * SR) <= 2
    fx.run(_params([rt, st, _echo_moment("e")]), tmp_path, FakeJob())
    r, s, e = json.loads((tmp_path / "fx.json").read_text())["patches"]
    # the reverb throw runs from its word into the gap and on REVERB_THROW_OVERHANG_S past the gap's end
    assert abs(r["start_s"] - (LONG[0] - 0.03)) < 0.05
    assert r["end_s"] == pytest.approx(SHORT[0] - 0.1 + fx.REVERB_THROW_OVERHANG_S)
    assert r["preview_start_s"] == r["start_s"] and r["preview_end_s"] == r["end_s"]
    # the lead-in stutter: the beat before the word's onset (the refined start plus ONSET_LEAD_S), its preview to the
    # word's sung end
    onset = fx._refine(fx._onsets(TAKE), SHORT[0]) + fx.ONSET_LEAD_S
    assert s["end_s"] == pytest.approx(onset) and s["start_s"] == pytest.approx(onset - BEAT)
    assert s["preview_end_s"] == SHORT[1] and s["preview_start_s"] == s["start_s"]
    # the echo: its copy in the gap, its tail ringing on ECHO_TAIL_S after the copy; its preview from the copied words
    # to the echo's end
    assert e["start_s"] >= GAP[0] and e["end_s"] <= GAP[1]
    assert abs(e["preview_start_s"] - (SHORT[0] - 0.03)) < 0.05 and e["preview_end_s"] == e["end_s"]
    for p in (r, s, e):
        pv, _ = sf.read(tmp_path / p["preview_file"], always_2d=True)
        assert abs(len(pv) - (p["preview_end_s"] - p["preview_start_s"]) * SR) <= 2
    pv, _ = sf.read(tmp_path / e["preview_file"], always_2d=True)
    assert rms(pv[n(0.05):n(0.25)]) > 0.05  # the copied words are heard first


def test_run_echo_tail_may_ring_past_the_gap_end(tmp_path):
    """The copied words must end by the gap's end; the tail rings on under the next line, up to ECHO_TAIL_S past it."""
    ws, we = SHORT
    shift = np.ceil((GAP[0] - (ws - 0.03)) / (BEAT / 2) - 1e-9) * BEAT / 2  # the copy moves whole 1/8 notes later
    copy_end = we + shift
    fx.run(_params([_echo_moment(gap=(GAP[0], copy_end + 0.01))]), tmp_path, FakeJob())
    (e,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    assert e["end_s"] > copy_end + 0.01 and e["end_s"] <= copy_end + 0.01 + fx.ECHO_TAIL_S + 1e-6


def test_run_echo_whose_copy_runs_past_the_gap_end_raises(tmp_path):
    with pytest.raises(ValueError, match=r"fx: m \(echo.*copied words end at .* after the gap ends \(gap_end_s"):
        fx.run(_params([_echo_moment(gap=(GAP[0], GAP[0] + 0.2))]), tmp_path, FakeJob())


def test_run_reverb_throw_whose_gap_ends_before_its_word_raises(tmp_path):
    rt = _moment("m", "reverb_throw", *SHORT)
    rt["gap_end_s"] = SHORT[1] - 0.2
    with pytest.raises(ValueError, match=r"fx: m \(reverb_throw.*gap"):
        fx.run(_params([rt]), tmp_path, FakeJob())


@pytest.mark.parametrize("effect, key", [("echo", "words_start_s"), ("echo", "gap_start_s"), ("echo", "gap_end_s"),
                                         ("reverb_throw", "gap_end_s")])
def test_run_echo_and_throw_need_their_gap_params(tmp_path, effect, key):
    m = _echo_moment() if effect == "echo" else {**_moment("m", "reverb_throw", *SHORT), "gap_end_s": GAP[1]}
    del m[key]
    with pytest.raises(ValueError, match=f"missing param '{key}'"):
        fx.run(_params([m]), tmp_path, FakeJob())
    m[key] = "soon"
    with pytest.raises(ValueError, match=f"param '{key}' must be a number"):
        fx.run(_params([m]), tmp_path, FakeJob())


def test_run_echo_words_must_start_by_its_word(tmp_path):
    m = _echo_moment()
    m["words_start_s"] = SHORT[0] + 0.1
    with pytest.raises(ValueError, match="'words_start_s'"):
        fx.run(_params([m]), tmp_path, FakeJob())


def test_run_word_stutter_needs_its_notes(tmp_path):
    with pytest.raises(ValueError, match="notes"):
        fx.run(_params([_moment("m", "word_stutter", LONG[0], LONG[1])]), tmp_path, FakeJob())


def test_run_drops_a_moment_without_onset(tmp_path):
    job = FakeJob()
    fx.run(_params([_moment("m1", "telephone", LONG[0], LONG[1]), _moment("m2", "telephone", 3.5, 3.9)]),
           tmp_path, job)
    data = json.loads((tmp_path / "fx.json").read_text())
    assert [p["id"] for p in data["patches"]] == ["m1"]
    assert data["dropped"] == [{"id": "m2", "why": "no clear start of the word in the audio"}]
    assert "m2" in job.steps[0][2]


def test_run_fails_when_all_dropped(tmp_path):
    with pytest.raises(ValueError, match="fx: no moment could be placed.*m2"):
        fx.run(_params([_moment("m2", "telephone", 3.5, 3.9)]), tmp_path, FakeJob())


def test_run_rejects_unknown_effect(tmp_path):
    with pytest.raises(ValueError, match="effect"):
        fx.run(_params([_moment("m1", "flanger", LONG[0], LONG[1])]), tmp_path, FakeJob())
    # band stop was dropped (owner 2026-11-29)
    assert "band_stop" not in fx.EFFECTS and not hasattr(fx, "band_stop")
    with pytest.raises(ValueError, match="unknown effect 'band_stop'"):
        fx.run(_params([_moment("m1", "band_stop", LONG[0], LONG[1])]), tmp_path, FakeJob())


def test_run_reports_hard_tune_notes_sung_far_from_the_score(tmp_path):
    """A hard tune whose note the singer sang far from its score note (the take's A3 under an A4 note) is placed, not
    failed, and fx.json names that note (its index among the moment's notes as sent: a note outside the span, which
    is not tuned, still counts) and the median sung pitch. A hard tune whose notes match reports none."""
    far = [(0.0, 0.2, 57), (LONG[0] - 0.03, LONG[1], 69)]
    near = [(LONG[0] - 0.03, LONG[1], 57)]
    for d in ("far", "near", "tel"):
        (tmp_path / d).mkdir()
    fx.run(_params([_moment("t", "hard_tune", LONG[0], LONG[1], far, words="la la")]), tmp_path / "far", FakeJob())
    (p,) = json.loads((tmp_path / "far" / "fx.json").read_text())["patches"]
    assert [f["note"] for f in p["far_notes"]] == [1] and abs(p["far_notes"][0]["sung"] - 57) < 0.3
    fx.run(_params([_moment("t", "hard_tune", LONG[0], LONG[1], near)]), tmp_path / "near", FakeJob())
    (p,) = json.loads((tmp_path / "near" / "fx.json").read_text())["patches"]
    assert p["far_notes"] == []
    fx.run(_params([_moment("m", "telephone", LONG[0], LONG[1])]), tmp_path / "tel", FakeJob())
    (p,) = json.loads((tmp_path / "tel" / "fx.json").read_text())["patches"]
    assert "far_notes" not in p


def test_run_rejects_the_key_it_no_longer_takes(tmp_path):
    """Hard tune locks the voice to the moment's notes, not to the song's key: a 'key' param is an error that says so
    (a caller still sending it has not been updated), not silently ignored."""
    p = _params([_moment("m1", "telephone", LONG[0], LONG[1])])
    p["key"] = {"tonic": 0, "mode": "major"}
    with pytest.raises(ValueError, match="param 'key' is no longer taken"):
        fx.run(p, tmp_path, FakeJob())


def test_run_rejects_missing_param_and_wrong_rate(tmp_path):
    p = _params([_moment("m1", "telephone", LONG[0], LONG[1])])
    del p["bpm"]
    with pytest.raises(ValueError, match="bpm"):
        fx.run(p, tmp_path, FakeJob())
    p = _params([_moment("m1", "telephone", LONG[0], LONG[1])])
    del p["sections"][0]["moments"][0]["words"]
    with pytest.raises(ValueError, match="words"):
        fx.run(p, tmp_path, FakeJob())
    with pytest.raises(ValueError, match="44100"):
        fx.run(_params([_moment("m1", "telephone", LONG[0], LONG[1])], take=TAKE[::2], sr=22050), tmp_path, FakeJob())


def test_run_names_the_moment_when_an_effect_fails(tmp_path):
    with pytest.raises(ValueError, match=r"fx: m1 \(tape_stop, Chorus 1, 'la'\): "):
        fx.run(_params([_moment("m1", "tape_stop", SHORT[0], SHORT[0] + 0.1)]), tmp_path, FakeJob())


# ---- review fixes ---------------------------------------------------------------------------------------------------
def test_hard_tune_notes_are_relative_to_the_span_with_its_handles(tmp_path, monkeypatch):
    got = {}

    def fake(x, sr, notes):
        got["x"], got["notes"] = len(x), notes
        return x, []

    monkeypatch.setattr(fx, "hard_tune", fake)
    start = fx._refine(fx._onsets(TAKE), LONG[0])
    fx.run(_params([_moment("t", "hard_tune", LONG[0], LONG[1], [(0.0, 0.9, 57), (0.9, 5.0, 59)])]), tmp_path, FakeJob())
    s0 = got["notes"]
    span_s = got["x"] / SR
    assert len(s0) == 2
    assert s0[0][0] == pytest.approx(X) and s0[0][1] == pytest.approx(0.9 - start + X)
    assert s0[1][0] == pytest.approx(0.9 - start + X) and s0[1][1] == pytest.approx(span_s - X)


def test_run_rejects_bad_ids_duplicates_and_non_objects(tmp_path):
    for bad in ("", "../x", "a/b", "a..b", 5):
        with pytest.raises(ValueError, match="'id'"):
            fx.run(_params([_moment(bad, "telephone", LONG[0], LONG[1])]), tmp_path, FakeJob())
    with pytest.raises(ValueError, match="more than one"):
        fx.run(_params([_moment("a", "telephone", LONG[0], LONG[1]), _moment("a", "underwater", LONG[0], LONG[1])]),
               tmp_path, FakeJob())
    p = _params([_moment("a", "telephone", LONG[0], LONG[1])])
    p["sections"][0]["moments"] = ["x"]
    with pytest.raises(ValueError, match=r"moments\[0\]"):
        fx.run(p, tmp_path, FakeJob())
    p["sections"] = [3]
    with pytest.raises(ValueError, match=r"sections\[0\]"):
        fx.run(p, tmp_path, FakeJob())


def _run_one(tmp_path, effect, ws, we):
    fx.run(_params([_moment("m", effect, ws, we)]), tmp_path, FakeJob())
    p = json.loads((tmp_path / "fx.json").read_text())["patches"][0]
    y, _ = sf.read(tmp_path / "m.wav", always_2d=True)
    return p, len(y), tmp_path


@pytest.mark.parametrize("effect", ["tape_stop", "telephone"])
def test_json_times_match_the_patch_length_for_replace_effects(effect, tmp_path):
    p, n_patch, _ = _run_one(tmp_path, effect, *SHORT)
    assert abs(n_patch - (p["end_s"] - p["start_s"] + 2 * X) * SR) <= 2


def test_json_times_match_for_reverse_swell_with_a_negative_start(tmp_path):
    p, n_patch, d = _run_one(tmp_path, "reverse_swell", LONG[0], LONG[1])
    assert p["start_s"] < 0
    assert abs(n_patch - (p["end_s"] - p["start_s"]) * SR) <= 2
    pv, _ = sf.read(d / "m_preview.wav", always_2d=True)
    # the preview runs from the swell's start (before the section) to the word's sung end (the swell, then the word)
    assert p["preview_start_s"] == p["start_s"] and p["preview_end_s"] == LONG[1]
    assert abs(len(pv) - (LONG[1] - p["start_s"]) * SR) <= 1
    k = n(LONG[0] - p["start_s"])
    assert rms(pv[k + n(0.1):k + n(LONG[1] - LONG[0] - 0.1)]) > 0.05  # the word is heard


def test_tape_stop_span_covers_the_release_after_the_voice_stops():
    ws, we = LONG
    patch, start, end = fx.tape_stop(TAKE, SR, ws, we, BPM)
    # at 120 bpm the stop ends a quarter second after the word: the span runs on to the release's end, silent
    assert end == pytest.approx(we + fx.TAPE_STOP_RELEASE_S)
    stop = start + 2 * fx.TAPE_STOP_BEATS * BEAT
    assert stop < end
    assert len(patch) == n(end + X) - n(start - X)
    assert rms(patch[n(stop - start + X):]) == 0.0
    slow = 60.0  # a slow tempo: the stop itself runs past the release
    _, s2, e2 = fx.tape_stop(TAKE, SR, ws, we, slow)
    assert e2 == pytest.approx(s2 + 2 * fx.TAPE_STOP_BEATS * 60.0 / slow)


def test_add_preview_runs_to_the_later_of_patch_end_and_word_end(tmp_path):
    fx.run(_params([_moment("s", "reverse_swell", SHORT[0], SHORT[1]), _moment("d", "delay_throw", LONG[0], LONG[1])]),
           tmp_path, FakeJob())
    swell, throw = json.loads((tmp_path / "fx.json").read_text())["patches"]
    assert swell["preview_end_s"] == SHORT[1] and swell["end_s"] < SHORT[0]
    assert throw["preview_end_s"] == throw["end_s"] > LONG[1]
    for p in (swell, throw):
        pv, _ = sf.read(tmp_path / p["preview_file"], always_2d=True)
        assert p["preview_start_s"] == p["start_s"]
        assert abs(len(pv) - (p["preview_end_s"] - p["start_s"]) * SR) <= 2


def test_delay_throw_starts_at_the_refined_onset(tmp_path):
    p, n_patch, _ = _run_one(tmp_path, "delay_throw", SHORT[0], SHORT[1])
    onset = fx._refine(fx._onsets(TAKE), SHORT[0])
    assert abs(p["start_s"] - onset) < 0.001
    assert abs(n_patch - (p["end_s"] - p["start_s"]) * SR) <= 2


def test_refine_search_window_and_nearest_onset():
    on = np.array([1.0, 1.05])
    assert fx._refine(np.array([1.0]), 1.081) is None
    assert fx._refine(np.array([1.0]), 1.079) == pytest.approx(1.0 - fx.ONSET_LEAD_S)
    assert fx._refine(on, 1.04) == pytest.approx(1.05 - fx.ONSET_LEAD_S)
    assert fx._refine(on, 1.01) == pytest.approx(1.0 - fx.ONSET_LEAD_S)


def _take_from_zero():
    """A take whose first word starts at 0.006 s (beat 0 plus the take's delay): its refined start is before 0."""
    t = np.arange(int(3.0 * SR)) / SR
    x = _note(t, 0.006, 0.8)
    return np.stack([x, x], axis=1).astype(np.float32)


@pytest.mark.parametrize("effect", ["reverse_swell", "delay_throw"])
def test_add_effects_on_a_word_at_the_take_start(tmp_path, effect):
    take = _take_from_zero()
    assert fx._refine(fx._onsets(take), 0.006) < 0  # the case the live song hit
    fx.run(_params([_moment("m1", effect, 0.006, 0.8)], take=take), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    y, _ = sf.read(tmp_path / p["file"], always_2d=True)
    assert np.abs(y).max() > 0
    if effect == "reverse_swell":
        onset = fx._refine(fx._onsets(take), 0.006) + fx.ONSET_LEAD_S
        assert p["end_s"] == pytest.approx(onset)  # the swell ends at the word's onset
        assert p["start_s"] == pytest.approx(onset - fx.SWELL_BEATS * BEAT, abs=1 / SR)
        # its preview starts where the swell starts, before the section, and runs to the word's sung end, the word heard
        pv, _ = sf.read(tmp_path / p["preview_file"], always_2d=True)
        k = -n(p["start_s"])
        assert p["preview_start_s"] == p["start_s"] and p["preview_end_s"] == 0.8
        assert abs(len(pv) - (k + n(0.8))) <= 1 and rms(pv[k + n(0.1):k + n(0.7)]) > 0.05
    else:
        assert p["start_s"] == 0.0


def test_echo_at_a_slow_tempo_whose_repeats_fall_past_the_tail():
    """At 40 bpm a dotted 1/8 is 1.125 s: the second repeat starts after the 1.2 s tail of a 0.3 s copy, so it is not in
    the patch (and does not fail it)."""
    patch, _, _ = fx.echo(TAKE, SR, *SHORT, GAP[0], 40.0)
    assert len(patch) == n(SHORT[1] - SHORT[0]) + n(fx.ECHO_TAIL_S)
    assert np.isfinite(patch).all() and np.abs(patch[-1]).max() < 1e-6


def test_stutter_faster_than_its_slices_raises():
    with pytest.raises(ValueError, match=r"at 300 bpm a 1/16 note \(0\.050 s\) is shorter than a slice"):
        fx.stutter(TAKE, SR, SHORT[0], 300.0)


def _previous_take(seconds=4.0):
    """The previous section's take: noise (easy to tell from the synthetic take's tones) over its whole length."""
    rng = np.random.default_rng(7)
    return (0.2 * rng.standard_normal((n(seconds), 2))).astype(np.float32)


def test_a_beat_0_swell_preview_plays_the_previous_sections_take_before_the_section(tmp_path):
    """Owner 2026-11-29: "the preview starts too late, the reverse swell starts before the chorus". The preview runs from
    the swell's start; before 0 it plays the previous section's take at its place in the song, and "without" is the
    same audio without the swell."""
    take, prev = _take_from_zero(), _previous_take(4.0)
    fx.run(_params([_moment("m1", "reverse_swell", 0.006, 0.8)], take=take, previous={"audio": _b64(prev), "start_s": -4.0}),
           tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    assert p["start_s"] < -0.5 and p["preview_start_s"] == p["start_s"] and p["preview_end_s"] == 0.8
    pv, _ = sf.read(tmp_path / p["preview_file"], always_2d=True)
    wo, _ = sf.read(tmp_path / p["without_file"], always_2d=True)
    patch, _ = sf.read(tmp_path / p["file"], always_2d=True)
    a = int(round(p["start_s"] * SR))  # the preview's first sample, in section samples (negative)
    assert len(pv) == len(wo) == n(0.8) - a
    # before 0: the previous take, from its own time 4.0 + start_s on; from 0: this section's take
    np.testing.assert_allclose(wo[:-a], prev[n(4.0) + a:n(4.0)], atol=1e-6)
    np.testing.assert_allclose(wo[-a:], take[:n(0.8)], atol=1e-6)
    # "with" is "without" plus the swell, from its start
    np.testing.assert_allclose(pv[:len(patch)] - wo[:len(patch)], patch, atol=1e-5)
    np.testing.assert_allclose(pv[len(patch):], wo[len(patch):], atol=1e-6)


def test_a_preview_before_the_section_is_silent_where_no_take_sang(tmp_path):
    take = _take_from_zero()
    fx.run(_params([_moment("m1", "reverse_swell", 0.006, 0.8)], take=take, previous=None), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    wo, _ = sf.read(tmp_path / p["without_file"], always_2d=True)
    a = int(round(p["start_s"] * SR))
    assert a < 0 and np.all(wo[:-a] == 0) and rms(wo[-a + n(0.1):-a + n(0.7)]) > 0.05
    # a previous take shorter than the time before the section: silence where it has no audio
    short = _previous_take(0.5)
    (tmp_path / "2").mkdir()
    fx.run(_params([_moment("m1", "reverse_swell", 0.006, 0.8)], take=take, previous={"audio": _b64(short), "start_s": -4.0}),
           tmp_path / "2", FakeJob())
    wo2, _ = sf.read(tmp_path / "2" / p["without_file"], always_2d=True)
    assert np.all(wo2[:-a] == 0)  # the previous take (0.5 s from -4.0) ends before the swell starts


def test_a_preview_before_the_section_needs_the_previous_take_named(tmp_path):
    take = _take_from_zero()
    with pytest.raises(ValueError, match="previous"):
        fx.run(_params([_moment("m1", "reverse_swell", 0.006, 0.8)], take=take, previous=_NO_PREVIOUS), tmp_path, FakeJob())
    # a preview from 0 on needs none
    fx.run(_params([_moment("m1", "delay_throw", LONG[0], LONG[1])], previous=_NO_PREVIOUS), tmp_path, FakeJob())


@pytest.mark.parametrize("previous, what", [
    ({"audio": "x", "start_s": -4.0}, "not a readable WAV"),
    ({"start_s": -4.0}, "audio"),
    ({"audio": None, "start_s": 1.0}, "start_s"),
    ("nope", "object"),
])
def test_a_bad_previous_raises(tmp_path, previous, what):
    if isinstance(previous, dict) and previous.get("audio") is None and "audio" in previous:
        previous = {**previous, "audio": _b64(_previous_take(1.0))}
    with pytest.raises(ValueError, match=what):
        fx.run(_params([_moment("m1", "delay_throw", LONG[0], LONG[1])], previous=previous), tmp_path, FakeJob())


def test_a_previous_take_with_other_channels_or_rate_raises(tmp_path):
    mono = _previous_take(1.0)[:, :1]
    with pytest.raises(ValueError, match="channels"):
        fx.run(_params([_moment("m1", "delay_throw", LONG[0], LONG[1])], previous={"audio": _b64(mono), "start_s": -1.0}),
               tmp_path, FakeJob())
    with pytest.raises(ValueError, match="Hz"):
        fx.run(_params([_moment("m1", "delay_throw", LONG[0], LONG[1])], previous={"audio": _b64(_previous_take(1.0), 22050), "start_s": -1.0}),
               tmp_path, FakeJob())


def test_a_preview_mixes_in_the_previous_takes_tail_past_the_section_start(tmp_path):
    """The engine plays a take whole, past its section's end: its tail after 0 is heard under this section's take, in
    the preview and its "without" too."""
    take, prev = _take_from_zero(), _previous_take(4.5)  # starts at -4.0: its last 0.5 s run past 0
    fx.run(_params([_moment("m1", "reverse_swell", 0.006, 0.8)], take=take, previous={"audio": _b64(prev), "start_s": -4.0}),
           tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    wo, _ = sf.read(tmp_path / p["without_file"], always_2d=True)
    a = int(round(p["start_s"] * SR))
    np.testing.assert_allclose(wo[:-a], prev[n(4.0) + a:n(4.0)], atol=1e-6)
    np.testing.assert_allclose(wo[-a:-a + n(0.5)], take[:n(0.5)] + prev[n(4.0):n(4.5)], atol=1e-5)
    np.testing.assert_allclose(wo[-a + n(0.5):], take[n(0.5):n(0.8)], atol=1e-6)


def test_heard_needs_a_span_ending_after_the_section_start():
    with pytest.raises(ValueError, match="ends at or before the section start"):
        fx._heard(TAKE, None, -1.0, 0.0)


# ---- the alternatives plan's two effects (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md) -------------
# A two-syllable word "A-way": its first syllable (a higher note) sung straight into its last one, then 2 s of silence.
SYL1 = (2.5, 2.9)
SYL2 = (2.9, 3.3)
TWO_TAKE_S = SYL2[1] + 2.0


def two_syllable_take(first=True):
    """The two-syllable word; first=False leaves its first syllable out (silence there)."""
    t = np.arange(int(TWO_TAKE_S * SR)) / SR
    x = _note(t, *SYL2, f0=220.0)
    if first:
        x = x + _note(t, *SYL1, f0=440.0)
    return np.stack([x, x], axis=1).astype(np.float32)


TWO = two_syllable_take()


def test_syllable_delay_echoes_only_the_last_note():
    """The delay throw's echoes (dotted 1/8 apart, band-passed, fading) of the last note alone: the patch is exactly what
    it is on a take without the word's first syllable (nothing from before the note's start is in it), and silent
    before its first echo (no direct sound)."""
    gap_end = SYL2[1] + 2.0
    patch, start, end = fx.syllable_delay(TWO, SR, *SYL2, gap_end, BPM)
    alone, _, _ = fx.syllable_delay(two_syllable_take(first=False), SR, *SYL2, gap_end, BPM)
    assert np.array_equal(patch, alone)
    d = fx.DELAY_BEATS * BEAT
    peak = np.abs(patch).max()
    assert peak > 0 and np.abs(patch[:n(d - 0.005)]).max() < 1e-3 * peak
    assert start == SYL2[0] and end == pytest.approx(start + len(patch) / SR)
    # the gap leaves room for every echo: DELAY_REPEATS of them, as the delay throw
    assert len(patch) == n(SYL2[1]) - n(SYL2[0]) + fx.DELAY_REPEATS * int(round(d * SR))
    levels = [rms(patch[n(k * d):n(k * d + 0.3)]) for k in range(1, fx.DELAY_REPEATS + 1)]
    assert all(b < a for a, b in zip(levels, levels[1:])), levels
    assert np.abs(patch[-1]).max() < 1e-3 and max_jump(patch) < 0.05


def test_syllable_delay_ends_by_the_gap_end():
    """Only the echoes that end by the gap's end (the next sung note) are in it: here 2 of the 4."""
    d = fx.DELAY_BEATS * BEAT
    gap_end = SYL2[1] + 2.4 * d
    patch, start, end = fx.syllable_delay(TWO, SR, *SYL2, gap_end, BPM)
    assert end <= gap_end
    assert len(patch) == n(SYL2[1]) - n(SYL2[0]) + 2 * int(round(d * SR))
    assert rms(patch[n(2 * d):n(2 * d + 0.3)]) > 0


def test_syllable_delay_whose_gap_ends_before_its_first_echo_raises():
    d = fx.DELAY_BEATS * BEAT
    with pytest.raises(ValueError, match=r"syllable delay: .*gap.*first echo"):
        fx.syllable_delay(TWO, SR, *SYL2, SYL2[1] + d - 0.01, BPM)


def test_reverb_bloom_is_wet_matched_to_the_words_and_silent_by_its_end():
    """A wet-only big bright reverb rising over the words, at its top (their last BLOOM_LEVEL_S) as loud as the words
    (within 1 dB), then its tail (REVERB_THROW_OVERHANG_S at most) faded to silence by its end, with no click."""
    ws, we = LONG
    patch, start, end = fx.reverb_bloom(TAKE, SR, ws, we, SHORT[0], BPM)
    assert start == ws and end == pytest.approx(min(we + fx.REVERB_THROW_OVERHANG_S, SHORT[0]))
    assert len(patch) == n(end) - n(ws)
    words = TAKE[n(ws):n(we)]
    assert fx.BLOOM_DB == 0.0
    assert abs(db(patch[n(we - ws - fx.BLOOM_LEVEL_S):n(we - ws)], words)) < 1.0
    # it rises in over the words
    assert rms(patch[:n(0.2)]) < 0.5 * rms(patch[n(we - ws - 0.2):n(we - ws)])
    assert np.abs(patch[-1]).max() < 1e-6 and np.abs(patch[0]).max() < 1e-3
    assert max_jump(patch[:n(0.01)]) < 0.05 and max_jump(patch[-n(0.01):]) < 0.05
    # wet only: the words' direct sound is not in it
    dry = words[:, 0].astype(np.float64)
    assert abs(np.corrcoef(patch[:len(dry), 0], dry)[0, 1]) < 0.5
    # a long gap: the tail is the overhang
    _, _, far = fx.reverb_bloom(TAKE, SR, *SHORT, TAKE_S, BPM)
    assert far == pytest.approx(SHORT[1] + fx.REVERB_THROW_OVERHANG_S)


def test_reverb_bloom_decays_over_about_3_seconds():
    from pedalboard import Pedalboard, Reverb

    x = np.zeros((2, SR * 10), np.float32)
    x[:, 100] = 1
    y = Pedalboard([Reverb(**fx.BLOOM_REVERB)])(x, SR)[0].astype(np.float64)
    e = np.convolve(y * y, np.ones(n(0.05)) / n(0.05), "same")
    d = 10 * np.log10(e / e.max() + 1e-30)
    pk = int(np.argmax(e))
    rt60 = (np.argmax(d[pk:] < -35) - np.argmax(d[pk:] < -5)) / SR * 2
    assert 2.5 < rt60 < 3.5, rt60


def test_reverb_bloom_without_room_for_its_tail_raises():
    with pytest.raises(ValueError, match=r"reverb bloom: .*tail"):
        fx.reverb_bloom(TAKE, SR, *LONG, LONG[1] + fx.BLOOM_MIN_TAIL_S / 2, BPM)


def test_run_syllable_delay(tmp_path):
    """One run of the stage with a syllable delay: its patch starts at the last note's onset found (no lead before it,
    so none of the syllable before), ends by the gap's end, and has its previews."""
    m = _moment("s", "syllable_delay", *SYL2, [(SYL2[0], SYL2[1], 57)], words="Away")
    m["gap_end_s"] = SYL2[1] + 2.0
    fx.run(_params([m], take=TWO), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    onset = fx._refine(fx._onsets(TWO), SYL2[0]) + fx.ONSET_LEAD_S
    assert p["start_s"] == pytest.approx(onset) and p["end_s"] <= m["gap_end_s"]
    assert p["preview_start_s"] == p["start_s"] and p["preview_end_s"] == p["end_s"]
    pv, _ = sf.read(tmp_path / p["preview_file"], always_2d=True)
    assert abs(len(pv) - (p["preview_end_s"] - p["preview_start_s"]) * SR) <= 2


def test_run_reverb_bloom(tmp_path):
    m = _moment("b", "reverb_bloom", *LONG, words="Casper Pop")
    m["gap_end_s"] = SHORT[0]
    fx.run(_params([m]), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    assert abs(p["start_s"] - (LONG[0] - 0.03)) < 0.05 and p["end_s"] == pytest.approx(SHORT[0])
    assert p["preview_start_s"] == p["start_s"] and p["preview_end_s"] == p["end_s"]
    assert "without_file" in p


@pytest.mark.parametrize("effect", ["syllable_delay", "reverb_bloom"])
def test_run_new_alternatives_need_their_gap_end(tmp_path, effect):
    m = _moment("m", effect, *SYL2)
    with pytest.raises(ValueError, match="missing param 'gap_end_s'"):
        fx.run(_params([m], take=TWO), tmp_path, FakeJob())


# --- ping-pong stutter (the plan's Task P; owner 2026-11-29, demo G2) ---
def test_ping_pong_stutter_bounces_sixteenth_slices_hard_left_and_right():
    """The G2 demo's sound, an add patch: the word's first 1/16 note from its onset (summed to mono), faded in over
    PING_PONG_FADE_IN_S and out over PING_PONG_FADE_OUT_S, on each 1/16 note of the beat before the onset, hard left,
    right, left, right (each slice's energy in one channel only). It ends at the word's onset (the word plays from the
    take, on time) and each slice is as loud as the word's start (within 1 dB)."""
    ws = SHORT[0]  # the synthetic word's onset
    patch, start, end = fx.ping_pong_stutter(TAKE, SR, ws, BPM)
    assert (fx.PING_PONG_FADE_IN_S, fx.PING_PONG_FADE_OUT_S) == (0.002, 0.005)
    assert patch.dtype == np.float32 and patch.shape[1] == 2
    assert start == pytest.approx(ws - BEAT) and end == pytest.approx(ws)
    assert len(patch) == n(end) - n(start)
    step, t0 = BEAT / 4, n(start)
    word = TAKE[n(ws):n(ws) + n(step)].mean(axis=1)
    for k in range(4):
        a, b = n(start + k * step) - t0, n(start + (k + 1) * step) - t0
        sl = patch[a:b]
        side, other = k % 2, 1 - k % 2  # 0 left, 1 right
        assert np.abs(sl[:, other]).max() == 0.0, f"slice {k} leaks into the other channel"
        # the slice is a whole 1/16 note: sound through it, up to its fade-out
        assert rms(sl[n(step) - n(0.02):n(step) - n(0.006), side]) > 0.1 * rms(sl[:, side])
        # the word's first 1/16 note from its onset
        i, length = n(0.003), n(step) - n(0.01)
        assert np.corrcoef(sl[i:i + length, side], word[i:i + length])[0, 1] > 0.999
        assert abs(20 * np.log10(loud(sl[:, side:side + 1]) / loud(word[:, None]))) < 1.0
    assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-3
    assert max_jump(patch) < 0.05


def test_ping_pong_stutter_of_a_mono_take_is_stereo():
    patch, _, _ = fx.ping_pong_stutter(TAKE[:, :1], SR, SHORT[0], BPM)
    assert patch.shape[1] == 2
    step = n(BEAT / 4)
    assert np.abs(patch[:step, 1]).max() == 0.0 and np.abs(patch[:step, 0]).max() > 0.1
    assert np.abs(patch[step:2 * step, 0]).max() == 0.0 and np.abs(patch[step:2 * step, 1]).max() > 0.1


def test_ping_pong_stutter_may_start_before_the_section():
    patch, start, end = fx.ping_pong_stutter(TAKE, SR, 0.3, BPM)
    assert start == pytest.approx(0.3 - BEAT) and start < 0 and end == pytest.approx(0.3)
    assert len(patch) == n(end) - n(start)


@pytest.mark.parametrize("call", [
    lambda: fx.ping_pong_stutter(TAKE, SR, TAKE_S - 0.05, BPM),  # its slice runs past the take
    lambda: fx.ping_pong_stutter(TAKE, SR, -0.1, BPM),  # the word starts before the take
    lambda: fx.ping_pong_stutter(TAKE, SR, SHORT[0], 0),
    lambda: fx.ping_pong_stutter(TAKE, 48000, SHORT[0], BPM),
])
def test_ping_pong_stutter_invalid_input_raises(call):
    with pytest.raises(ValueError):
        call()


@pytest.mark.parametrize("channels", [2, 1])
def test_run_ping_pong_stutter(tmp_path, channels):
    """One run of the stage: the patch is stereo (on a mono take too), from a beat before the onset found to it, with
    previews from its start to the word's sung end (the "without" of a mono take heard in both speakers, as it plays)."""
    take = TAKE[:, :channels]
    fx.run(_params([_moment("p", "ping_pong_stutter", *SHORT, words="yet")], take=take), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    onset = fx._refine(fx._onsets(take), SHORT[0]) + fx.ONSET_LEAD_S
    assert p["end_s"] == pytest.approx(onset) and p["start_s"] == pytest.approx(onset - BEAT)
    assert p["preview_start_s"] == p["start_s"] and p["preview_end_s"] == SHORT[1]
    y, _ = sf.read(tmp_path / p["file"], always_2d=True)
    assert y.shape[1] == 2 and abs(len(y) - (p["end_s"] - p["start_s"]) * SR) <= 1
    pv, _ = sf.read(tmp_path / p["preview_file"], always_2d=True)
    wo, _ = sf.read(tmp_path / p["without_file"], always_2d=True)
    assert pv.shape[1] == wo.shape[1] == 2 and len(pv) == len(wo)
    np.testing.assert_allclose(wo[:, 0], wo[:, 1])
    step = n(BEAT / 4)
    assert np.abs(pv[:step, 1] - wo[:step, 1]).max() < 1e-6 and np.abs(pv[:step, 0] - wo[:step, 0]).max() > 0.1


# --- Rap effects (rap FX plan, Task R3): rhyme stack, low double, beat repeat ---------------------------------------

def _rap_word(f0=220.0, start=0.5, end=1.5, seconds=3.0, channels=2, pulses=False):
    """A take with one steady word (6 harmonics, no vibrato) at f0 over [start, end]; with `pulses`, the word is gated
    on and off every 50 ms (2 ms ramps), so its envelope has sharp attacks to measure a delay by."""
    t = np.arange(int(seconds * SR)) / SR
    phase = 2 * np.pi * f0 * t
    x = sum(np.sin(k * phase) / k for k in range(1, 7)) * 0.2
    env = np.clip((t - start) / 0.02, 0, 1) * np.clip((end - t) / 0.04, 0, 1)
    if pulses:
        env *= np.clip(np.minimum((t % 0.1) / 0.002, (0.05 - t % 0.1) / 0.002), 0, 1)
    x = x * env
    return np.stack([x] * channels, axis=1).astype(np.float32)


def _pitch(x, lo, hi):
    """The frequency (Hz) of the strongest FFT peak of x (mono) between samples lo and hi, finely zero-padded."""
    seg = np.asarray(x[lo:hi], dtype=np.float64)
    big = 1 << 21
    spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), big))
    return spec.argmax() * SR / big


def _cents(f, ref):
    return 1200 * np.log2(f / ref)


def _lag_s(y, x):
    """How late y's envelope is against x's (seconds), by cross-correlating their smoothed rectified envelopes."""
    k = np.ones(n(0.001)) / n(0.001)
    ex, ey = np.convolve(np.abs(x), k, "same"), np.convolve(np.abs(y), k, "same")
    m = min(len(ex), len(ey))
    c = np.correlate(ey[:m] - ey[:m].mean(), ex[:m] - ex[:m].mean(), "full")
    return (c.argmax() - (m - 1)) / SR


def test_rhyme_stack_two_copies_hard_left_and_right_late_and_detuned():
    """The plan's rhyme stack: the word doubled twice, hard left 12 ms late and +8 cents, hard right 20 ms late and
    -8 cents, each 6 dB under the word; the patch starts at the word and runs 20 ms past it."""
    take = _rap_word()
    ws, we = 0.5, 1.5
    patch, start, end = fx.rhyme_stack(take, SR, ws, we)
    assert patch.dtype == np.float32 and patch.shape[1] == 2
    assert start == ws and end == pytest.approx(we + 0.020, abs=1 / SR)
    assert len(patch) == n(we - ws) + n(0.020)
    left, right = patch[:, 0].astype(np.float64), patch[:, 1].astype(np.float64)
    assert np.abs(left[:n(0.012)]).max() == 0 and np.abs(right[:n(0.020)]).max() == 0  # nothing before each copy
    word = take[n(ws):n(we), 0].astype(np.float64)
    # pitch, on the steady middle of each copy
    lo, hi = n(0.3), n(0.8)
    assert _cents(_pitch(left, lo, hi), 220.0) == pytest.approx(8.0, abs=1.0)
    assert _cents(_pitch(right, lo, hi), 220.0) == pytest.approx(-8.0, abs=1.0)
    # level: each copy 6 dB under the word
    assert db(left[n(0.012):][:, None], word[:, None]) == pytest.approx(-6.0, abs=0.5)
    assert db(right[n(0.020):][:, None], word[:, None]) == pytest.approx(-6.0, abs=0.5)
    # each copy is the word's WORLD resynthesis (detuned) placed exactly its delay late
    mono = take[n(ws):n(we)].astype(np.float64).mean(axis=1)
    for ch, delay, cents in ((0, 0.012, 8.0), (1, 0.020, -8.0)):
        own = fx._world_shifted(fx._world_analysis(mono, SR, "test"), SR, 2 ** (cents / 1200))
        got = patch[n(delay):n(delay) + len(own), ch].astype(np.float64)
        inner = slice(n(0.05), len(own) - n(0.05))  # clear of the fades
        g = float(np.dot(got[inner], own[inner]) / np.dot(own[inner], own[inner]))
        assert np.abs(got[inner] - g * own[inner]).max() < 1e-4
    # heard on a gated word's attacks: the right copy 8 ms after the left, both about their delay after the word
    # (WORLD's analysis softens each attack by about a millisecond)
    gated = _rap_word(pulses=True)
    g, _, _ = fx.rhyme_stack(gated, SR, ws, we)
    dry = np.concatenate([gated[n(ws):n(we), 0], np.zeros(n(0.020))])
    assert _lag_s(g[:, 1], g[:, 0]) == pytest.approx(0.008, abs=0.001)
    assert _lag_s(g[:, 0], dry) == pytest.approx(0.012, abs=0.0015)
    assert _lag_s(g[:, 1], dry) == pytest.approx(0.020, abs=0.0015)


def test_rhyme_stack_of_a_mono_take_is_stereo_and_starts_and_ends_silent():
    patch, _, _ = fx.rhyme_stack(_rap_word(channels=1), SR, 0.5, 1.5)
    assert patch.shape[1] == 2
    assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-3
    assert max_jump(patch) < 0.05


@pytest.mark.parametrize("call", [
    lambda: fx.rhyme_stack(_rap_word(), SR, 1.5, 0.5),  # ends before it starts
    lambda: fx.rhyme_stack(_rap_word(), SR, 2.0, 2.5),  # silent
    lambda: fx.rhyme_stack(_rap_word(), SR, 2.9, 3.5),  # past the take
    lambda: fx.rhyme_stack(_rap_word(), 48000, 0.5, 1.5),
])
def test_rhyme_stack_invalid_input_raises(call):
    with pytest.raises(ValueError):
        call()


def test_low_double_is_an_octave_down_in_the_centre_9_db_under_the_word():
    """The plan's low double: the word an octave down by WORLD (its pitch halved, its spectral envelope kept), in the
    centre (every channel the same), 9 dB under the word, exactly as long as the word."""
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="pkg_resources is deprecated as an API", category=UserWarning)
        import pyworld as pw
    take = _rap_word()
    ws, we = 0.5, 1.5
    patch, start, end = fx.low_double(take, SR, ws, we)
    assert patch.dtype == np.float32 and patch.shape == (n(we - ws), 2)
    assert (start, end) == (ws, we)
    np.testing.assert_array_equal(patch[:, 0], patch[:, 1])
    mono = np.ascontiguousarray(patch[:, 0], dtype=np.float64)
    f0, _ = pw.harvest(mono, SR, f0_floor=40.0, f0_ceil=800.0, frame_period=5.0)
    voiced = f0[f0 > 0]
    assert len(voiced) > 0.6 * len(f0)
    assert _cents(float(np.median(voiced)), 110.0) == pytest.approx(0.0, abs=30.0)
    assert db(patch[:, :1], take[n(ws):n(we), :1]) == pytest.approx(-9.0, abs=1.0)
    assert np.abs(patch[0]).max() < 1e-3 and np.abs(patch[-1]).max() < 1e-3


def test_low_double_keeps_a_mono_take_mono():
    patch, _, _ = fx.low_double(_rap_word(channels=1), SR, 0.5, 1.5)
    assert patch.shape[1] == 1


def test_low_double_of_an_unpitched_word_raises():
    noise = np.random.default_rng(1).normal(0, 0.1, (n(3.0), 2)).astype(np.float32)
    with pytest.raises(ValueError, match="low double: .*no pitched voice"):
        fx.low_double(noise, SR, 0.5, 1.5)


def _roll_take():
    """A take whose every 1/16 note (at 120 bpm, 0.125 s) holds another pitch, so a repeat of the span's head is told
    apart from the take's own audio."""
    t = np.arange(n(6.0)) / SR
    f = 200.0 + 40.0 * np.floor(t / (BEAT / 4))
    x = 0.2 * np.sin(2 * np.pi * np.cumsum(f) / SR)
    return np.stack([x, x], axis=1).astype(np.float32)


def test_beat_repeat_rolls_the_spans_first_eighth_on_sixteenths_to_the_section_end():
    """The plan's beat repeat over the last half bar of a section (2 beats): the span's first 1/8 note repeated on
    every 1/16 note (each cut where the next starts), the last two repeats 3 dB and 6 dB down, ending at the section
    end. A replace patch: the take itself at the handle before; silence at the handle after (as a tape stop's), so the
    take comes back in under the engine's crossfade after the last repeat's fade, with no click."""
    take = _roll_take()
    end_s = 4.0
    start_s = end_s - 2 * BEAT
    patch, p0, p1 = fx.beat_repeat(take, SR, start_s, end_s, BPM)
    assert (p0, p1) == (start_s, end_s)
    assert patch.dtype == np.float32 and len(patch) == n(end_s + X) - n(start_s - X)
    a = n(start_s - X)
    np.testing.assert_array_equal(patch[:n(X)], take[a:a + n(X)])  # the handle before: the take
    assert np.abs(patch[-n(X):]).max() == 0  # the handle after: silence
    step = n(BEAT / 4)
    head = take[n(start_s):n(start_s) + step, 0].astype(np.float64)
    gains = []
    for k in range(8):
        at = n(start_s + k * BEAT / 4) - a
        got = patch[at:at + step, 0].astype(np.float64)
        inner = slice(n(0.004), step - n(0.006))  # clear of the fades
        ref = head[inner]
        g = float(np.dot(got[inner], ref) / np.dot(ref, ref))
        assert np.abs(got[inner] - g * ref).max() < 1e-3, f"repeat {k} is not the span's head"
        gains.append(g)
    assert gains[:6] == pytest.approx([1.0] * 6, abs=1e-3)
    assert 20 * np.log10(gains[6]) == pytest.approx(-3.0, abs=0.05)
    assert 20 * np.log10(gains[7]) == pytest.approx(-6.0, abs=0.05)
    np.testing.assert_array_equal(patch[n(X):n(X) + n(0.004), 0], take[n(start_s):n(start_s) + n(0.004), 0])  # starts as the take
    assert np.abs(patch[n(end_s) - a - 1]).max() < 1e-3  # the last repeat is faded out by the section end
    assert max_jump(patch[n(X):-n(X)]) < 0.05


@pytest.mark.parametrize("call", [
    lambda: fx.beat_repeat(_roll_take(), SR, 3.5, 4.0, BPM),  # shorter than half a bar
    lambda: fx.beat_repeat(_roll_take(), SR, 5.0, 6.0, BPM),  # its handle runs past the take
    lambda: fx.beat_repeat(_roll_take(), SR, 0.0, 1.0, BPM),  # its handle starts before the take
    lambda: fx.beat_repeat(np.zeros((n(6.0), 2), np.float32), SR, 3.0, 4.0, BPM),  # silent
])
def test_beat_repeat_invalid_input_raises(call):
    with pytest.raises(ValueError):
        call()


def test_run_beat_repeat_is_on_the_grid_not_on_an_onset(tmp_path):
    """The stage places a beat repeat exactly over the span it is sent (the half bar ending at the section end), with
    no onset search; a replace effect, so it has no previews."""
    take = _roll_take()
    fx.run(_params([_moment("b", "beat_repeat", 3.0, 4.0, words="keep it")], take=take), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    assert (p["start_s"], p["end_s"]) == (3.0, 4.0) and "preview_file" not in p
    y, _ = sf.read(tmp_path / p["file"], always_2d=True)
    assert len(y) == n(4.0 + X) - n(3.0 - X)


@pytest.mark.parametrize("effect", ["rhyme_stack", "low_double"])
def test_run_rap_add_effects(tmp_path, effect):
    """One run of the stage: an add patch from the word's onset found, with previews to its end."""
    take = _rap_word()
    fx.run(_params([_moment("r", effect, 0.5, 1.5, words="flow")], take=take), tmp_path, FakeJob())
    (p,) = json.loads((tmp_path / "fx.json").read_text())["patches"]
    assert p["preview_file"] and p["without_file"]
    assert abs(p["start_s"] - (0.5 - fx.ONSET_LEAD_S)) < 0.05 and p["preview_start_s"] == p["start_s"]
    assert p["preview_end_s"] >= 1.5


def test_beat_repeat_rolls_on_past_the_section_end_to_the_span_end():
    """Rulings round: the span may run past the half bar (to the padded end of the last word starting in it); the
    roll goes on over it on 1/16 notes, the last two repeats of the whole roll 3 and 6 dB down, the last one cut at
    the span's end."""
    take = _roll_take()
    start_s, end_s = 3.0, 4.35  # half a bar (1 s) and 0.35 s more: 11 repeats, the last 0.1 s long
    patch, p0, p1 = fx.beat_repeat(take, SR, start_s, end_s, BPM)
    assert (p0, p1) == (start_s, end_s) and len(patch) == n(end_s + X) - n(start_s - X)
    a = n(start_s - X)
    step = n(BEAT / 4)
    head = take[n(start_s):n(start_s) + step, 0].astype(np.float64)
    gains = []
    for k in range(11):
        at = n(start_s + k * BEAT / 4) - a
        size = min(step, n(end_s) - a - at)
        inner = slice(n(0.004), size - n(0.006))
        got, ref = patch[at:at + size, 0].astype(np.float64)[inner], head[inner]
        g = float(np.dot(got, ref) / np.dot(ref, ref))
        assert np.abs(got - g * ref).max() < 1e-3
        gains.append(g)
    assert gains[:9] == pytest.approx([1.0] * 9, abs=1e-3)
    assert 20 * np.log10(gains[9]) == pytest.approx(-3.0, abs=0.05) and 20 * np.log10(gains[10]) == pytest.approx(-6.0, abs=0.05)
    assert np.abs(patch[-n(X):]).max() == 0
    with pytest.raises(ValueError, match="at least the last half bar"):
        fx.beat_repeat(take, SR, 3.5, 4.0, BPM)


def test_beat_repeat_merges_a_remainder_under_a_32nd_into_the_last_repeat():
    """Fix round 1: a span whose last 1/16 step would leave under a 1/32 note gives that remainder to the repeat before,
    so the roll's last repeat (the one faded 6 dB) is the one heard at the end, faded out by it."""
    take = _roll_take()
    start_s, end_s = 3.0, 4.03  # 8 steps and 0.03 s (under a 1/32 note, 0.0625 s)
    patch, _, _ = fx.beat_repeat(take, SR, start_s, end_s, BPM)
    a = n(start_s - X)
    step = n(BEAT / 4)
    head = take[n(start_s):n(start_s) + step + n(0.03), 0].astype(np.float64)
    last0 = n(start_s + 7 * BEAT / 4) - a
    got = patch[last0:n(end_s) - a, 0].astype(np.float64)
    assert len(got) == step + n(0.03)  # the last repeat runs to the end: no 0.03 s sliver after it
    inner = slice(n(0.004), len(got) - n(0.006))
    ref = head[:len(got)][inner]
    g = float(np.dot(got[inner], ref) / np.dot(ref, ref))
    assert np.abs(got[inner] - g * ref).max() < 1e-3 and 20 * np.log10(g) == pytest.approx(-6.0, abs=0.05)
    assert np.abs(patch[n(end_s) - a - 1]).max() < 1e-3


def test_rhyme_stack_analyses_the_word_with_world_once(monkeypatch):
    calls = []
    real = fx._world_analysis
    monkeypatch.setattr(fx, "_world_analysis", lambda *a, **k: calls.append(1) or real(*a, **k))
    fx.rhyme_stack(_rap_word(), SR, 0.5, 1.5)
    assert len(calls) == 1
