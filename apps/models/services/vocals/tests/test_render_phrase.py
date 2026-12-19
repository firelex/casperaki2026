"""Slower singing and phrase releases (docs/superpowers/specs/2026-12-05-vocal-render-design.md): pipeline.render_phrase
and Singer.sing with the model stubbed."""
import numpy as np
import pytest
import torch

from conftest import ClearScorer, ClearSyllables
from pipeline import render_phrase as rp
from pipeline import soulx

SR = 24000


def sine(seconds, hz=1000.0, sr=SR):
    t = np.arange(int(seconds * sr)) / sr
    return (0.5 * np.sin(2 * np.pi * hz * t)).astype(np.float32)


def db(x):
    return 20 * np.log10(np.sqrt(np.mean(np.square(x, dtype=np.float64))) + 1e-12)


def test_a_line_is_sung_where_its_typical_syllable_lasts_about_0_4_s():
    """The singing-tempo sweep (2026-12-05, 12 songs, every line at up to seven tempos, scored by the word check):
    words came out clearest where a line's median syllable lasted 0.36-0.45 s as sung, worst under 0.25 s."""
    assert rp.LINE_SYLLABLE_S == 0.4 and rp.MIN_SING_BPM == 70
    assert rp.line_bpm([0.5, 0.5, 0.5, 1.0], 128) == pytest.approx(75)       # eighths: 0.4 s at 75 bpm
    assert rp.line_bpm([0.25, 0.5, 0.5, 0.5, 1.0], 128) == pytest.approx(75)  # a sixteenth is sung at the line's tempo
    assert rp.line_bpm([1.0, 1.0, 2.0], 128) == 128                           # quarters: the song's own tempo at most
    assert rp.line_bpm([0.25, 0.25, 0.25], 128) == 70                         # never under MIN_SING_BPM
    assert rp.line_bpm([0.5, 0.5], 64) == 64                                  # a slow song: its own tempo


def test_a_line_s_tempo_needs_notes():
    with pytest.raises(ValueError, match="no notes"):
        rp.line_bpm([], 120)


def test_a_line_stops_in_10ms_against_a_click():
    assert rp.END_RAMP_S == 0.01
    a = sine(2.0)
    y = rp.release(a, SR, 1.0, rp.END_RAMP_S)
    assert abs(len(y) - int(1.01 * SR)) <= 1
    assert np.array_equal(y[: SR], a[: SR])
    peak = db(a[: SR])
    assert abs(float(y[-1])) < 1e-3  # down to silence at the line's end


def test_release_needs_the_audio_to_reach_the_fade_end():
    with pytest.raises(ValueError, match="release"):
        rp.release(sine(1.1), SR, 1.0, 0.25)


def test_last_note_compressed_before_a_close_next_phrase():
    a = sine(2.0)
    y, end = rp.fit_last_note(a, SR, 0.5, 1.5, 0.25, 1.6)
    assert end + 0.25 == pytest.approx(1.6, abs=0.01)
    assert np.array_equal(y[: int(0.5 * SR)], a[: int(0.5 * SR)])
    assert len(y) >= int((end + 0.25) * SR)


def test_last_note_compression_stops_at_60_percent():
    y, end = rp.fit_last_note(sine(2.0), SR, 0.5, 1.5, 0.25, 1.0)
    assert end == pytest.approx(0.5 + 0.6, abs=0.01)


def test_no_compression_when_room():
    a = sine(2.0)
    y, end = rp.fit_last_note(a, SR, 0.5, 1.5, 0.25, 3.0)
    assert end == 1.5 and y is a
    y, end = rp.fit_last_note(a, SR, 0.5, 1.5, 0.25, None)
    assert end == 1.5 and y is a


def clicks(times, length, sr=SR):
    x = np.zeros(int(length * sr), dtype=np.float32)
    for t in times:
        x[int(t * sr)] = 1.0
    return x


def click_times(y, sr=SR, n=None):
    """Times of the strongest isolated peaks (one per 0.2 s)."""
    env = np.abs(y)
    out = []
    idx = np.argsort(env)[::-1]
    for i in idx:
        if all(abs(i - j) > 0.2 * sr for j in out):
            out.append(i)
        if len(out) == n:
            break
    return sorted(i / sr for i in out)


def test_stretch_keeps_click_positions():
    f = 100 / 118
    times = [0.3 + 0.6 * k for k in range(8)]
    x = clicks(times, 5.0)
    y = rp.stretch_to(x, SR, int(len(x) * f))
    assert len(y) == int(len(x) * f)
    got = click_times(y, n=len(times))
    for g, t in zip(got, times):
        assert g == pytest.approx(t * f, abs=0.01)


class _Cfg:
    class audio:
        sample_rate = SR

    class infer:
        n_steps = 1
        cfg = 1.0


class _Dp:
    def process(self, meta, audio):
        return meta


class _Model:
    """A click at the phrase's first sung note, then a tone for the rest of the score."""

    def infer(self, inputs, **kw):
        meta = inputs["target"]
        durs = [float(d) for d in meta["duration"].split()]
        ph = meta["phoneme"].split()
        lead = durs[0] if ph[0] == "<SP>" else 0.0
        x = np.zeros(int(sum(durs) * SR), dtype=np.float32)
        i = int(lead * SR)
        x[i:] = 0.1 * np.sin(2 * np.pi * 300 * np.arange(len(x) - i) / SR)
        x[i] = 1.0
        return torch.from_numpy(x)[None]


def stub_singer():
    s = object.__new__(soulx.Singer)
    s.sr, s.model, s.prompt, s.dp, s.config = SR, _Model(), None, _Dp(), _Cfg()
    s.scorer = ClearScorer()
    s.syllables = ClearSyllables()
    return s


def n(start, duration, midi=60):
    return {"start": start, "duration": duration, "midi": midi, "word": "la", "phonemes": ["l", "aa1"]}


def test_sing_places_phrases_on_song_tempo():
    bpm, bars = 118.0, 8
    # Two phrases, one per 4-bar line.
    notes = [n(0.0, 1.0), n(1.0, 2.0), n(16.0, 1.0), n(17.0, 2.0)]
    y, _ = stub_singer().sing(notes, bpm, bars, "verse1", beats_per_bar=4)
    assert len(y) == pytest.approx(int((bars * 4 * 60 / bpm + soulx.TAIL_S) * SR), abs=2)
    got = click_times(y, n=2)
    for g, beat in zip(got, (0.0, 16.0)):
        assert g == pytest.approx(beat * 60 / bpm, abs=0.01)


def test_sing_slow_song_is_not_stretched(monkeypatch):
    called = []
    monkeypatch.setattr(rp, "stretch_to", lambda *a: called.append(a))
    y, _ = stub_singer().sing([n(0.0, 1.0), n(1.0, 2.0)], 90.0, 4, "verse1", beats_per_bar=4)
    assert called == []
    assert len(y) == int((4 * 4 * 60 / 90 + soulx.TAIL_S) * SR)


def test_sing_plays_every_phrase_to_its_end_then_stops_without_a_fade():
    """Owner 2026-12-11: "we need to play every line until its end or shorten it so it fits, but we can't fade"."""
    bpm, bars = 118.0, 8
    notes = [n(0.0, 1.0), n(1.0, 2.0), n(16.0, 1.0), n(17.0, 2.0)]
    y, _ = stub_singer().sing(notes, bpm, bars, "verse1", beats_per_bar=4)
    beat = 60 / bpm
    # Phrase 1's last note is written to beat 3 and sung on (coda) to beat 4: full up to its end, silent 20 ms later.
    assert db(y[int((4 * beat - 0.06) * SR): int((4 * beat - 0.01) * SR)]) > db(y[int(1.0 * beat * SR): int(2.0 * beat * SR)]) - 3
    assert np.max(np.abs(y[int((4 * beat + 0.02) * SR): int((4 * beat + 0.5) * SR)])) < 1e-3


def test_sing_compresses_the_last_note_before_the_next_section(monkeypatch):
    """The last phrase's release must not run into the next section's first sung note (rest_after beats after the
    section end)."""
    seen = []
    real = rp.fit_last_note
    monkeypatch.setattr(rp, "fit_last_note", lambda *a: (seen.append(a[5]), real(*a))[1])
    bpm, bars = 100.0, 4
    stub_singer().sing([n(0.0, 1.0), n(14.0, 2.0)], bpm, bars, "verse1", rest_after=0.5, beats_per_bar=4)
    beat = 60 / bpm
    # The phrase starts with a breath (soulx.LEAD_REST_SEC) before beat 14; the next section's first note is 0.5
    # beat after beat 16.
    assert seen[-1] == pytest.approx((16.5 - 14) * beat + soulx.LEAD_REST_SEC, abs=1e-6)


def test_each_line_is_sung_at_its_own_tempo_and_placed_on_the_song_s_beat():
    """A line of eighths (sung at 75 bpm, then stretched back) and a line of quarters (sung at the song's 128 bpm):
    each line's notes reach SoulX at its own tempo, and every line starts on the song's beat."""
    bpm, bars = 128.0, 8
    s = stub_singer()
    seen = []
    real = s.model.infer
    s.model.infer = lambda inputs, **kw: (seen.append([float(d) for d in inputs["target"]["duration"].split()]), real(inputs, **kw))[1]
    notes = [n(0.0, 0.5), n(0.5, 0.5), n(1.0, 0.5), n(1.5, 0.5), n(16.0, 1.0), n(17.0, 1.0), n(18.0, 1.0)]
    y, _ = s.sing(notes, bpm, bars, "verse1", beats_per_bar=4)
    assert seen[0][1] == pytest.approx(0.4, abs=1e-4)          # an eighth at 75 bpm (after the warm-up; the score is written to 4 places)
    assert seen[1][1] == pytest.approx(60 / 128, abs=1e-4)     # a quarter at 128 bpm (after the breath before the line)
    assert len(y) == pytest.approx(int((bars * 4 * 60 / bpm + soulx.TAIL_S) * SR), abs=2)
    for g, beat in zip(click_times(y, n=2), (0.0, 16.0)):
        assert g == pytest.approx(beat * 60 / bpm, abs=0.01)


def test_every_line_gets_a_second_of_silence_before_it_and_still_starts_on_its_beat():
    """Owner 2026-12-06: the first syllable of a line was sometimes rushed. SoulX is given soulx.WARM_UP_S of rest
    before every line (more than the room before it in the song); the extra is cut off once sung, so the line still
    starts on its beat."""
    bpm, bars = 118.0, 8
    s = stub_singer()
    seen = []
    real = s.model.infer
    s.model.infer = lambda inputs, **kw: (seen.append(inputs["target"]["phoneme"].split()[0:1] + [float(d) for d in inputs["target"]["duration"].split()][0:1]), real(inputs, **kw))[1]
    notes = [n(0.0, 1.0), n(1.0, 2.0), n(16.0, 1.0), n(17.0, 2.0)]
    y, _ = s.sing(notes, bpm, bars, "verse1", beats_per_bar=4)
    assert soulx.WARM_UP_S == 1.0
    for first, lead in seen:
        assert first == "<SP>" and lead == pytest.approx(soulx.WARM_UP_S, abs=1e-4)
    got = click_times(y, n=2)
    for g, beat in zip(got, (0.0, 16.0)):
        assert g == pytest.approx(beat * 60 / bpm, abs=0.01)


def vowel_s_vowel(sr=SR):
    """0.5 s voiced (a 220 Hz tone with harmonics), 0.1 s of hiss (an "s"), then 0.1 s voiced again."""
    rng = np.random.default_rng(1)
    t = np.arange(int(0.5 * sr)) / sr
    vowel = sum(0.3 / h * np.sin(2 * np.pi * 220 * h * t) for h in range(1, 6)).astype(np.float32)
    hiss = np.fft.irfft(np.where((np.fft.rfftfreq(int(0.1 * sr), 1 / sr) > 4000), 1.0, 0.0)
                        * np.exp(2j * np.pi * rng.random(int(0.1 * sr) // 2 + 1)), int(0.1 * sr))
    hiss = (0.3 * hiss / np.max(np.abs(hiss))).astype(np.float32)
    return np.concatenate([vowel, hiss, vowel[: int(0.1 * sr)]])


def test_the_sung_s_end_is_found_before_the_vowel_comes_back():
    """Owner 2026-12-11: "place" sounded "place-a": SoulX sang the s early, then voiced on to the note's end."""
    assert rp.sibilant_end(vowel_s_vowel(), SR, 0.3, 0.7, False) == pytest.approx(0.6, abs=0.012)


def test_no_s_heard_in_a_voiced_ending():
    assert rp.sibilant_end(vowel_s_vowel()[: int(0.5 * SR)], SR, 0.2, 0.5, False) is None


def test_a_word_starting_with_a_hiss_is_not_cut_after_it():
    """Owner 2026-12-11: "shots" was cut after its "sh" when SoulX sang no final "s", also with "the" sung late into
    the note before the "sh"."""
    x = vowel_s_vowel()
    vowel, s = x[: int(0.5 * SR)], x[int(0.5 * SR): int(0.6 * SR)]
    sh_vowel = np.concatenate([s, vowel])
    assert rp.sibilant_end(sh_vowel, SR, 0.0, 0.6, True) is None
    late_the = np.concatenate([vowel[: int(0.15 * SR)], sh_vowel])
    assert rp.sibilant_end(late_the, SR, 0.0, 0.75, True) is None
    assert rp.sibilant_end(np.concatenate([late_the, s]), SR, 0.0, 0.85, True) == pytest.approx(0.85, abs=0.012)


def test_an_s_sung_early_in_a_long_note_is_found():
    """Owner 2026-12-11: "shots" held for a second came out "sho-ts-o": the "ts" 1.4 s before the note's end, the
    vowel sung on after it. Its breathy fade at the very end is not an "s"."""
    x = vowel_s_vowel()
    vowel, s = x[: int(0.5 * SR)], x[int(0.5 * SR): int(0.6 * SR)]
    # the fade: the vowel dying away with a little breath noise, hiss about 15 dB over the voice
    t = np.arange(int(0.1 * SR)) / SR
    rng = np.random.default_rng(2)
    breath = np.fft.irfft(np.where(np.fft.rfftfreq(len(t), 1 / SR) > 4000, 1.0, 0.0) * np.exp(2j * np.pi * rng.random(len(t) // 2 + 1)), len(t))
    fade = (0.01 * vowel[: len(t)] + 0.05 * breath / np.max(np.abs(breath))).astype(np.float32)
    held = np.concatenate([s, vowel, s, vowel, vowel, vowel, fade])
    assert rp.sibilant_end(held, SR, 0.0, len(held) / SR, True) == pytest.approx(0.7, abs=0.012)


def test_the_final_s_is_looked_for_over_the_whole_last_note(monkeypatch):
    """The search runs from the word's last note to the line's end, and knows a word starting with a hiss."""
    seen = []
    monkeypatch.setattr(rp, "sibilant_end", lambda a, sr, f, t, onset: (seen.append((f, t, onset)), None)[1])
    bpm = 120.0
    shots = {"start": 1.0, "duration": 2.0, "midi": 60, "word": "shots", "phonemes": ["sh", "aa1", "t", "s"]}
    stub_singer().sing([n(0.0, 1.0), shots], bpm, 4, "chorus1", beats_per_bar=4)
    (f, t, onset), = seen
    assert onset is True
    # the word's note starts a beat after the line's first
    assert f == pytest.approx(60 / bpm, abs=0.02)
    # and reaches at least past the note's written length (to the line's end, with its ending room)
    assert t - f >= 2 * 60 / bpm - 0.01


def test_a_final_s_sung_just_after_the_written_end_is_looked_for_and_kept(monkeypatch):
    """Owner 2026-12-12: "shots" lost its "s" again: SoulX sang the "ts" just after the note's written end, and the
    line was cut at that end. The search reaches SIB_LATE_S past it (never into the next line) and the line stops where
    the "s" it finds ends."""
    bpm = 120.0
    shots = {"start": 1.0, "duration": 1.0, "midi": 60, "word": "shots", "phonemes": ["sh", "aa1", "t", "s"]}
    # the next line starts 3 beats after "shots" ends
    notes = [n(0.0, 1.0), shots, n(5.0, 1.0)]
    real_release = rp.release
    ends = []
    monkeypatch.setattr(rp, "release", lambda a, sr, end, fade: (ends.append(end), real_release(a, sr, end, fade))[1])
    # No "s" heard: the line ends at its written end.
    monkeypatch.setattr(rp, "sibilant_end", lambda a, sr, f, t, onset: None)
    stub_singer().sing(notes, bpm, 4, "chorus1", beats_per_bar=4)
    written_end = ends[0]
    # An "s" heard as late as the search reaches: the line ends after it, past the written end.
    seen, ends[:] = [], []
    monkeypatch.setattr(rp, "sibilant_end", lambda a, sr, f, t, onset: (seen.append(t), t)[1])
    stub_singer().sing(notes, bpm, 4, "chorus1", beats_per_bar=4)
    assert seen[0] == pytest.approx(written_end + rp.SIB_LATE_S, abs=1e-6)
    assert ends[0] == pytest.approx(seen[0])


def test_a_soft_ts_with_the_vowel_coming_back_after_it_ends_the_word():
    """Owner 2026-12-12: "shots" sung "sho-ts-o-ts", its first "ts" soft (hiss some 20 dB over the voice, under the
    25 dB a clear "s" needs), then the vowel again and a clear "ts": the word ends at the first "ts", or the vowel is
    heard coming back after it."""
    x = vowel_s_vowel()
    vowel, s = x[: int(0.5 * SR)], x[int(0.5 * SR): int(0.6 * SR)]
    soft = (s + 0.025 * vowel[: len(s)]).astype(np.float32)
    sung = np.concatenate([s, vowel, soft, vowel[: int(0.2 * SR)], s])
    assert rp.sibilant_end(sung, SR, 0.0, len(sung) / SR, True) == pytest.approx(0.7, abs=0.012)


def test_a_soft_hiss_at_the_very_end_is_not_an_s():
    """The breathy fade of a held vowel (no voice after it) stays no "s"."""
    x = vowel_s_vowel()
    vowel, s = x[: int(0.5 * SR)], x[int(0.5 * SR): int(0.6 * SR)]
    soft = (s + 0.025 * vowel[: len(s)]).astype(np.float32)
    assert rp.sibilant_end(np.concatenate([s, vowel, soft]), SR, 0.0, 0.7, True) is None


def test_the_ts_is_kept_when_the_search_starts_after_the_sh():
    """SoulX starts the "sh" of "shots" before the note: the search, from the note's start, sees no "sh"; the "ts"
    after the vowel is still the word's end, not taken for the "sh" (owner 2026-12-12)."""
    x = vowel_s_vowel()
    vowel, s = x[: int(0.5 * SR)], x[int(0.5 * SR): int(0.6 * SR)]
    sung = np.concatenate([s, vowel, s, vowel[: int(0.2 * SR)]])
    # from the "sh" on, and from just after it
    assert rp.sibilant_end(sung, SR, 0.0, len(sung) / SR, True) == pytest.approx(0.7, abs=0.012)
    assert rp.sibilant_end(sung, SR, 0.12, len(sung) / SR, True) == pytest.approx(0.7, abs=0.012)


def test_three_four_sing_puts_bar_2_at_three_beats():
    """The song's metre (beats_per_bar=3, three-four): the take is `bars` bars of 3 beats, bar 2 starts 3 x 60/bpm s
    in, and a line is 4 bars of the metre (a phrase running on is split at beat 12, bar 5)."""
    bpm, bars = 120.0, 8
    bar_s = 3 * 60 / bpm
    y, lines = stub_singer().sing([n(0.0, 1.0), n(3.0, 1.0)], bpm, bars, "verse1", beats_per_bar=3)
    assert len(y) == int((bars * bar_s + soulx.TAIL_S) * SR)
    assert click_times(y, n=2) == [pytest.approx(0.0, abs=0.01), pytest.approx(bar_s, abs=0.01)]
    # Half notes running on from bar 1 into bar 6 (too long to be pickups): two lines in three-four (blocks of 12
    # beats), one in four-four (16).
    run_on = [n(float(b), 2.0) for b in range(0, 15, 2)]
    assert len(soulx.phrases(run_on, bpm, bars * 3, beats_per_bar=3)) == 2
    assert len(soulx.phrases(run_on, bpm, bars * 4, beats_per_bar=4)) == 1
    # the second line starts on bar 5, 12 beats (4 x 3 x 60/bpm s) in
    assert soulx.phrases(run_on, bpm, bars * 3, beats_per_bar=3)[1]["start"] == pytest.approx(4 * bar_s)


def test_the_metre_must_be_three_or_four_beats_a_bar():
    with pytest.raises(ValueError, match="beats_per_bar must be 3 or 4"):
        soulx.phrases([n(0.0, 1.0)], 120.0, 12, beats_per_bar=6)
