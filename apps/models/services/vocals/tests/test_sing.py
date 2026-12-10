"""The sing stage (pipeline.sing): its params, the backing line's pitch made from the lead's (pipeline.svc.target_f0),
and a whole run with the two models stubbed (steps in model order, takes at 44.1 kHz stereo, backings 9 dB under)."""
import json
import numpy as np
import pytest
import soundfile as sf

from pipeline import word_check
from pipeline import render_phrase as rp
from pipeline import levels, paths, sing, soulx, svc

BPM = 120  # a beat is 0.5 s, a bar 2 s


def sung_note(start, duration, midi, word="la"):
    return {"start": start, "duration": duration, "midi": midi, "word": word, "phonemes": ["l", "aa1"]}


def params(**over):
    p = {"bpm": BPM, "backing_db": -9, "tighten": True,
         # verse1 sings to its last beat, and chorus1 starts singing 2 beats into its first bar: verse1's last note is
         # sung a beat past the bar line, and its take kept that long.
         "sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": 2, "notes": [sung_note(0, 2, 64), sung_note(4, 4, 67)]},
                      {"segment": "chorus1", "section_bars": 2, "rest_after_beats": None, "notes": [sung_note(0, 4, 69)]}],
         "backings": [{"track": "Backing vocals 1", "segment": "chorus1", "notes": [{"start": 0, "duration": 4, "midi": 65}]}],
         "voice": {"audio": str(paths.VOICE_AUDIO), "meta": str(paths.VOICE_META)}, "formant_semitones": 0}
    p.update(over)
    return p


def test_params_checked():
    p = sing.check_params(params())
    assert [x["segment"] for x in p["leads"]] == ["verse1", "chorus1"]
    assert p["backings"][0]["take"] == "take_chorus1_backing_vocals_1.wav"
    assert p["backings"][0]["lead"]["segment"] == "chorus1"
    assert p["leads"][0]["take"] == "take_verse1_vocal.wav"
    assert p["tighten"] is True
    assert sing.check_params(params(tighten=False))["tighten"] is False


@pytest.mark.parametrize("key", ["backing_db", "tighten", "formant_semitones"])
def test_a_missing_param_is_an_error(key):
    p = params()
    del p[key]
    with pytest.raises(ValueError, match=f"missing '{key}'"):
        sing.check_params(p)


@pytest.mark.parametrize("change, message", [
    ({"sections": []}, "no sections"),
    ({"backing_db": 3}, "above the lead"),
    ({"tighten": "yes"}, "tighten must be true or false"),
    ({"formant_semitones": "3"}, "formant_semitones must be a number"),
    ({"formant_semitones": 13}, "formant_semitones 13 must be within"),
    ({"backings": [{"track": "Backing vocals 1", "segment": "bridge1", "notes": [{"start": 0, "duration": 1, "midi": 60}]}]},
     "not among the sung sections"),
    ({"sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": None, "notes": [{**sung_note(0, 1, 60), "phonemes": []}]}]},
     "has no phonemes"),
    ({"sections": [{"segment": "verse1", "section_bars": 2, "notes": [sung_note(0, 1, 60)]}]}, "missing 'rest_after_beats'"),
    ({"sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": -1, "notes": [sung_note(0, 1, 60)]}]},
     "rest_after_beats -1 must be"),
])
def test_bad_params_are_errors(change, message):
    with pytest.raises(ValueError, match=message):
        sing.check_params(params(**change))


def test_target_pitch_moves_the_lead_by_the_interval_between_the_lines():
    frame_s = 0.02
    lead_f0 = np.full(200, 440.0, dtype=np.float32)  # 4 s
    lead_f0[10] = 0  # an unvoiced frame stays unvoiced
    lead = [{"start": 0, "duration": 4, "midi": 69}, {"start": 4, "duration": 2, "midi": 72}]
    backing = [{"start": 0, "duration": 2, "midi": 65}, {"start": 4, "duration": 2, "midi": 69}]
    tgt = svc.target_f0(lead_f0, frame_s, BPM, lead, backing)
    assert tgt[0] == pytest.approx(440 * 2 ** (-4 / 12))
    assert tgt[10] == 0
    assert np.all(tgt[50:100] == 0)  # beats 2-4: the backing line rests
    assert tgt[120] == pytest.approx(440 * 2 ** (-3 / 12))
    assert np.all(tgt[150:] == 0)  # after both lines


class FakeJob:
    def __init__(self):
        self.steps = []
        self.texts = {}

    def check_cancelled(self):
        pass

    def step(self, step_id, label):
        job = self

        class Step:
            def done(self, text, numbers, files):
                job.steps.append((step_id, files))
                job.texts[step_id] = text

        return Step()


def test_a_whole_run_with_the_models_stubbed(tmp_path, monkeypatch):
    sr = 24000

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            assert voice_audio == paths.VOICE_AUDIO and voice_meta == paths.VOICE_META  # the job's singer
            self.sr = sr
            self.reports = []

        def sing(self, notes, bpm, bars, section, rest_after):
            assert rest_after == {"verse1": 2, "chorus1": None}[section]
            # the word check sang one verse line twice (pipeline.word_check)
            self.reports = [word_check.Report("count it down", 2, "it", 0.6)] if section == "verse1" else []
            t = np.arange(int((bars * 2 + 2) * sr)) / sr
            return (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)

        def close(self):
            pass

    class Converter:
        def __init__(self, device):
            self.sr = sr

        def repitch(self, lead, lead_path, bpm, lead_notes, backing_notes, work, what):
            assert lead_path.is_file()
            return (0.8 * lead).astype(np.float32)

        def close(self):
            pass

    monkeypatch.setattr(soulx, "Singer", Singer)
    monkeypatch.setattr(svc, "Converter", Converter)
    monkeypatch.setattr(sing, "_device", lambda: "cpu")
    monkeypatch.setattr(sing, "_release", lambda: None)

    job = FakeJob()
    result = sing.run(params(), tmp_path, job)
    assert [s for s, _ in job.steps] == ["soulx:verse1", "soulx:chorus1", "harmony:Backing vocals 1:chorus1",
                                         "chain:verse1", "chain:chorus1", "chain:Backing vocals 1:chorus1", "levels"]
    assert job.texts["soulx:verse1"].endswith('; sung again: "count it down" (2 takes)')
    assert "sung again" not in job.texts["soulx:chorus1"]
    out = json.loads((tmp_path / "sing.json").read_text())
    assert result == {"file": str(tmp_path / "sing.json"), "kind": "json"}
    assert [(t["segment"], t["track"], t["kind"]) for t in out["takes"]] == [
        ("verse1", "Vocal", "soulx-vocal"), ("chorus1", "Vocal", "soulx-vocal"),
        ("chorus1", "Backing vocals 1", "soulx-vocal")]
    assert job.steps[-1][1] == [f for t in out["takes"] for f in (t["file"], *t["variants"].values())]
    verse, _ = sf.read(tmp_path / out["takes"][0]["file"], always_2d=True)
    assert verse.shape[0] == int((4.0 + 0.5 + rp.RELEASE_FADE_S + levels.FADE_S) * 44100)  # a beat (0.5 s) past the bar line, then the release
    takes = {t["track"]: sf.read(tmp_path / t["file"], always_2d=True) for t in out["takes"] if t["segment"] == "chorus1"}
    for x, rate in takes.values():
        assert rate == 44100 and x.shape == (int((4.0 + rp.RELEASE_FADE_S + levels.FADE_S) * 44100), 2)
    lead, back = takes["Vocal"][0], takes["Backing vocals 1"][0]
    assert 20 * np.log10(levels.loud(back) / levels.loud(lead)) == pytest.approx(-9, abs=0.05)
    assert sf.info(tmp_path / out["takes"][0]["file"]).subtype == "FLOAT"


def test_backing_vocals_are_panned_apart_at_the_same_loudness():
    from pipeline.sing import BACKING_PAN, panned
    x = np.repeat(np.sin(np.linspace(0, 200, 4800, dtype=np.float32))[:, None], 2, axis=1)
    left, right = panned(x, BACKING_PAN["Backing vocals 1"]), panned(x, BACKING_PAN["Backing vocals 2"])
    assert np.abs(left[:, 0]).max() > np.abs(left[:, 1]).max()  # Backing vocals 1 to the left
    assert np.abs(right[:, 1]).max() > np.abs(right[:, 0]).max()  # Backing vocals 2 to the right
    power = lambda y: float((y ** 2).sum())
    assert abs(power(left) - power(x)) / power(x) < 1e-5  # equal power: as loud as centred
    assert np.allclose(panned(x, 0.0), x, atol=1e-6)


@pytest.mark.parametrize("voice, message", [
    (None, "voice must be"),
    ({"audio": "relative.mp3", "meta": str(paths.VOICE_META)}, "not an existing absolute file path"),
    ({"audio": str(paths.VOICE_AUDIO), "meta": "/no/such/voice.json"}, "not an existing absolute file path"),
])
def test_the_singer_s_voice_is_required_and_must_exist(voice, message):
    with pytest.raises(ValueError, match=message):
        sing.check_params(params(voice=voice))


def stubbed_run(tmp_path, monkeypatch, **over):
    """sing.run with SoulX and SoulX-SVC stubbed: (sing.json, the job, the lead takes the converter was given)."""
    sr = 24000
    given = []

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            self.sr = sr
            self.reports = []

        def sing(self, notes, bpm, bars, section, rest_after):
            t = np.arange(int((bars * 2 + 2) * sr)) / sr
            return (0.3 * np.sin(2 * np.pi * 440 * t) * (1 + 0.5 * np.sin(2 * np.pi * 3 * t))).astype(np.float32)

        def close(self):
            pass

    class Converter:
        def __init__(self, device):
            self.sr = sr

        def repitch(self, lead, lead_path, bpm, lead_notes, backing_notes, work, what):
            assert lead_path.is_file()
            given.append((lead.copy(), lead_path.name))
            return (0.8 * lead).astype(np.float32)

        def close(self):
            pass

    monkeypatch.setattr(soulx, "Singer", Singer)
    monkeypatch.setattr(svc, "Converter", Converter)
    monkeypatch.setattr(sing, "_device", lambda: "cpu")
    monkeypatch.setattr(sing, "_release", lambda: None)
    job = FakeJob()
    sing.run(params(**over), tmp_path, job)
    return json.loads((tmp_path / "sing.json").read_text()), job, given


def test_takes_have_dry_and_loose_variants_when_tightened(tmp_path, monkeypatch):
    out, job, _ = stubbed_run(tmp_path, monkeypatch)
    listed = job.steps[-1][1]
    for t in out["takes"]:
        assert set(t["variants"]) == {"dry", "loose", "looseDry"}
        main, rate = sf.read(tmp_path / t["file"], always_2d=True)
        for f in t["variants"].values():
            assert f in listed
            x, r = sf.read(tmp_path / f, always_2d=True)
            assert r == rate == 44100 and x.shape == main.shape
            assert sf.info(tmp_path / f).subtype == "FLOAT"


def test_untightened_takes_have_only_dry(tmp_path, monkeypatch):
    out, _, _ = stubbed_run(tmp_path, monkeypatch, tighten=False)
    for t in out["takes"]:
        assert set(t["variants"]) == {"dry"}


def test_dry_variant_matches_processed_loudness(tmp_path, monkeypatch):
    out, _, _ = stubbed_run(tmp_path, monkeypatch)
    for t in out["takes"]:
        pairs = [(t["file"], t["variants"]["dry"]), (t["variants"]["loose"], t["variants"]["looseDry"])]
        for proc, dry in pairs:
            a = sf.read(tmp_path / proc, always_2d=True)[0]
            b = sf.read(tmp_path / dry, always_2d=True)[0]
            assert abs(20 * np.log10(levels.loud(b) / levels.loud(a))) < 0.5


def test_loose_backing_is_repitched_from_the_loose_lead(tmp_path, monkeypatch):
    out, _, given = stubbed_run(tmp_path, monkeypatch)
    names = sorted(name for _, name in given)
    assert names == ["chorus1_soulx.wav", "chorus1_soulx_untightened.wav"]


def test_a_singer_s_formant_shift_is_made_on_every_take_before_the_chain(tmp_path, monkeypatch):
    # The cartoon singer (owner 2026-12-10): Female singer 1 sung, then every take's formants raised 3 semitones.
    from pipeline import chain, formant
    shifted, chained = [], []
    real_process = chain.process
    monkeypatch.setattr(formant, "shift", lambda x, sr, semis: shifted.append((len(x), semis)) or (x * 0.5).astype(np.float32))
    monkeypatch.setattr(chain, "process", lambda x, sr: chained.append(len(shifted)) or real_process(x, sr))
    out, job, _ = stubbed_run(tmp_path, monkeypatch, formant_semitones=3)
    # 2 leads + 1 backing, tight and loose each: all shifted, before any chain
    assert [s for _, s in shifted] == [3] * 6 and chained and min(chained) == 6
    assert any(step == "formant" for step, _ in job.steps)


def test_no_formant_shift_leaves_the_takes_alone(tmp_path, monkeypatch):
    from pipeline import formant
    monkeypatch.setattr(formant, "shift", lambda *a: pytest.fail("shifted a take with formant_semitones 0"))
    _, job, _ = stubbed_run(tmp_path, monkeypatch)
    assert not any(step == "formant" for step, _ in job.steps)
