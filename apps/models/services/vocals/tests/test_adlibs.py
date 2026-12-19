"""The adlibs stage (pipeline.adlibs): ad-libs sung by SoulX on a singer of their own, each phrase panned to a side
(docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md). The params, the pans, and a whole run with SoulX stubbed."""
import json

import numpy as np
import pytest
import soundfile as sf

from pipeline import adlibs, levels, paths, soulx
from pipeline import render_phrase as rp

BPM = 120  # a beat is 0.5 s


def note(start, duration, midi, word="Yeah", phonemes=("y", "ae1")):
    return {"start": start, "duration": duration, "midi": midi, "word": word, "phonemes": list(phonemes)}


def params(**over):
    p = {"bpm": BPM, "beats_per_bar": 4, "time_signature": "4/4", "seed": 7, "formant_semitones": 0,
         "voice": {"audio": str(paths.VOICE_AUDIO), "meta": str(paths.VOICE_META)},
         "sections": [{"segment": "chorus1", "section_bars": 2, "rest_after_beats": None,
                       "notes": [note(1, 0.5, 72, "Oh", ["ow1"]), note(1.5, 1, 74), note(5, 1, 76, "Hey", ["hh", "ey1"])],
                       "phrase_starts": [1, 5]}]}
    p.update(over)
    return p


def test_params_checked():
    p = adlibs.check_params(params())
    assert p["sections"][0]["take"] == "take_chorus1_ad_libs.wav"
    assert p["seed"] == 7


@pytest.mark.parametrize("over, message", [
    ({"voice": None}, "voice must be"),
    ({"seed": "x"}, "seed"),
    ({"sections": [{**params()["sections"][0], "phrase_starts": [5, 1]}]}, "phrase_starts"),
    ({"sections": [{**params()["sections"][0], "notes": [{**note(1, 1, 72), "phonemes": []}]}]}, "phonemes"),
    ({"sections": []}, "no sections"),
])
def test_bad_params_are_refused(over, message):
    with pytest.raises(ValueError, match=message):
        adlibs.check_params(params(**over))


def test_phrase_pans_alternate_and_ramp():
    sr = 1000
    pans = adlibs.phrase_pans([1, 5, 7], 5000, sr, BPM)  # phrases at 0.5 s, 2.5 s, 3.5 s
    assert pans[0] == pytest.approx(-adlibs.PAN)  # before the first phrase: its side
    assert pans[1000] == pytest.approx(-adlibs.PAN)
    assert pans[3000] == pytest.approx(adlibs.PAN)
    assert pans[4500] == pytest.approx(-adlibs.PAN)
    ramp = pans[2500 - 21:2500 + 1]  # a 20 ms ramp into the second phrase (from the sample before it)
    assert np.all(np.diff(ramp) >= 0) and ramp[0] == pytest.approx(-adlibs.PAN) and ramp[-1] == pytest.approx(adlibs.PAN)


def test_a_panned_take_keeps_its_loudness():
    x = np.repeat(np.sin(np.linspace(0, 400, 4000, dtype=np.float32))[:, None], 2, axis=1)
    pans = adlibs.phrase_pans([0, 4], 4000, 1000, BPM)
    y = adlibs.panned_by(x, pans)
    power = lambda z: float((z ** 2).sum())
    assert abs(power(y) - power(x)) / power(x) < 1e-3
    assert np.abs(y[:1000, 0]).max() > np.abs(y[:1000, 1]).max()  # the first phrase left
    assert np.abs(y[2500:, 1]).max() > np.abs(y[2500:, 0]).max()  # the second right


class FakeJob:
    def __init__(self):
        self.steps = []

    def check_cancelled(self):
        pass

    def step(self, step_id, label):
        job = self

        class Step:
            def done(self, text, numbers, files):
                job.steps.append(step_id)

        return Step()


def test_a_whole_run_with_soulx_stubbed(tmp_path, monkeypatch):
    sr = 24000
    sung = []
    metres = []

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            self.sr = sr
            self.reports = []

        def sing(self, notes, bpm, bars, section, rest_after, only=None, kept=None, parts=None, *, beats_per_bar):
            sung.append((section, [n["word"] for n in notes]))
            metres.append(beats_per_bar)
            t = np.arange(int((bars * beats_per_bar * 0.5 + soulx.TAIL_S) * sr)) / sr
            return (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32), []

        def close(self):
            pass

    seeds = []
    monkeypatch.setattr(soulx, "Singer", Singer)
    monkeypatch.setattr(adlibs, "_device", lambda: "cpu")
    monkeypatch.setattr(adlibs, "_release", lambda: None)
    monkeypatch.setattr(adlibs, "_seed", seeds.append)
    job = FakeJob()
    adlibs.run(params(), tmp_path, job)
    out = json.loads((tmp_path / "adlibs.json").read_text())
    assert seeds == [7]
    assert sung == [("chorus1", ["Oh", "Yeah", "Hey"])]
    assert job.steps == ["soulx:chorus1", "chain:Ad-libs:chorus1", "levels"]
    [take] = out["takes"]
    assert take["segment"] == "chorus1" and take["track"] == "Ad-libs" and take["kind"] == "soulx-vocal"
    assert set(take["variants"]) == {"dry"}
    x, rate = sf.read(tmp_path / take["file"], always_2d=True)
    assert rate == 44100 and x.shape[1] == 2
    assert take["durationSeconds"] == pytest.approx(len(x) / rate, abs=1e-3)
    assert np.abs(x[int(0.6 * rate):int(1.2 * rate), 0]).max() > np.abs(x[int(0.6 * rate):int(1.2 * rate), 1]).max()  # first phrase left


def test_pan_is_moderate():
    # owner 2026-12-13: "they're too extremely panned" (at +-0.8): a little wider than the backings' +-0.4
    assert adlibs.PAN == pytest.approx(0.5)


def test_three_four_adlibs_put_bar_2_at_three_beats(tmp_path, monkeypatch):
    """beats_per_bar=3: SoulX is told the metre, a bar is 3 x 60/bpm s (1.5 s at 120): the take is the section's 2 bars
    of three-four long, and the phrase starting on bar 2 (beat 3) is panned from 3 x 60/bpm s."""
    sr = 24000
    metres = []

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            self.sr = sr
            self.reports = []

        def sing(self, notes, bpm, bars, section, rest_after, only=None, kept=None, parts=None, *, beats_per_bar):
            metres.append(beats_per_bar)
            t = np.arange(int((bars * beats_per_bar * 0.5 + soulx.TAIL_S) * sr)) / sr
            return (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32), []

        def close(self):
            pass

    monkeypatch.setattr(soulx, "Singer", Singer)
    monkeypatch.setattr(adlibs, "_device", lambda: "cpu")
    monkeypatch.setattr(adlibs, "_release", lambda: None)
    monkeypatch.setattr(adlibs, "_seed", lambda s: None)
    sec = {**params()["sections"][0], "notes": [note(0, 0.5, 72, "Oh", ["ow1"]), note(0.5, 1, 74), note(3, 1, 76, "Hey", ["hh", "ey1"])],
           "phrase_starts": [0, 3]}
    adlibs.run(params(beats_per_bar=3, time_signature="3/4", sections=[sec]), tmp_path, FakeJob())
    bar_s = 3 * 60 / BPM
    assert metres == [3]
    [take] = json.loads((tmp_path / "adlibs.json").read_text())["takes"]
    x, rate = sf.read(tmp_path / take["file"], always_2d=True)
    assert x.shape[0] == int((2 * bar_s + rp.END_RAMP_S + levels.FADE_S) * rate)
    # the first phrase (bar 1) left, the second (bar 2, from 3 x 60/bpm s) right
    before, after = x[int(0.2 * rate):int((bar_s - 0.1) * rate)], x[int((bar_s + 0.1) * rate):int((2 * bar_s - 0.1) * rate)]
    assert np.abs(before[:, 0]).max() > np.abs(before[:, 1]).max()
    assert np.abs(after[:, 1]).max() > np.abs(after[:, 0]).max()


def test_the_metre_is_required():
    p = params()
    del p["beats_per_bar"]
    with pytest.raises(ValueError, match="missing param 'beats_per_bar'"):
        adlibs.check_params(p)
