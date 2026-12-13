"""The adlibs stage (pipeline.adlibs): ad-libs sung by SoulX on a singer of their own, each phrase panned to a side
(docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md). The params, the pans, and a whole run with SoulX stubbed."""
import json

import numpy as np
import pytest
import soundfile as sf

from pipeline import adlibs, paths, soulx

BPM = 120  # a beat is 0.5 s


def note(start, duration, midi, word="Yeah", phonemes=("y", "ae1")):
    return {"start": start, "duration": duration, "midi": midi, "word": word, "phonemes": list(phonemes)}


def params(**over):
    p = {"bpm": BPM, "seed": 7, "formant_semitones": 0,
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

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            self.sr = sr
            self.reports = []

        def sing(self, notes, bpm, bars, section, rest_after, only=None, kept=None, parts=None):
            sung.append((section, [n["word"] for n in notes]))
            t = np.arange(int((bars * 2 + soulx.TAIL_S) * sr)) / sr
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
