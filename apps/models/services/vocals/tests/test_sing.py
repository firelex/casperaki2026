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
    p = {"bpm": BPM, "beats_per_bar": 4, "time_signature": "4/4", "backing_db": -9, "tighten": True,
         # verse1 sings to its last beat, and chorus1 starts singing 2 beats into its first bar: verse1's last note is
         # sung a beat past the bar line, and its take kept that long.
         # verse1 has two lines (a rest of two beats between its notes), chorus1 one.
         "sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": 2, "notes": [sung_note(0, 2, 64), sung_note(4, 4, 67)],
                       "line_of_note": [0, 1]},
                      {"segment": "chorus1", "section_bars": 2, "rest_after_beats": None, "notes": [sung_note(0, 4, 69)], "line_of_note": [0]}],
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
    ({"sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": None, "notes": [{**sung_note(0, 1, 60), "phonemes": []}], "line_of_note": [0]}]},
     "has no phonemes"),
    ({"sections": [{"segment": "verse1", "section_bars": 2, "notes": [sung_note(0, 1, 60)], "line_of_note": [0]}]}, "missing 'rest_after_beats'"),
    ({"sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": None, "notes": [sung_note(0, 1, 60)]}]}, "missing 'line_of_note'"),
    ({"sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": -5, "notes": [sung_note(0, 1, 60)], "line_of_note": [0]}]},
     "rest_after_beats -5 must be"),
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


class NoVowelsHeard:
    """The phoneme recogniser stubbed: no vowel heard, so tightening goes by pitch alone."""

    def vowel_starts(self, audio, sr, notes, bpm, *, beats_per_bar):
        return [None] * len(notes)


def test_a_whole_run_with_the_models_stubbed(tmp_path, monkeypatch):
    sr = 24000

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            assert voice_audio == paths.VOICE_AUDIO and voice_meta == paths.VOICE_META  # the job's singer
            self.sr = sr
            self.reports = []
            self.syllables = NoVowelsHeard()

        def sing(self, notes, bpm, bars, section, rest_after, lead_in=0.0, only=None, kept=None, parts=None, *, beats_per_bar):
            assert beats_per_bar == 4
            assert rest_after == {"verse1": 2, "chorus1": None}[section]
            assert only is None and kept is None  # a full sing
            # the word check sang one verse line twice (pipeline.word_check)
            self.reports = [word_check.Report("count it down", 2, "it", 0.6)] if section == "verse1" else []
            return lines_sung(notes, bars, section, only, kept)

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
    assert verse.shape[0] == int((4.0 + 0.5 + rp.END_RAMP_S + levels.FADE_S) * 44100)  # a beat (0.5 s) past the bar line, then the release
    takes = {t["track"]: sf.read(tmp_path / t["file"], always_2d=True) for t in out["takes"] if t["segment"] == "chorus1"}
    for x, rate in takes.values():
        assert rate == 44100 and x.shape == (int((4.0 + rp.END_RAMP_S + levels.FADE_S) * 44100), 2)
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


SUNG = []  # what the stubbed singer was asked: (section, only, kept)


LEAD_INS = []
METRES_SUNG = []  # the beats_per_bar each stubbed sing was given


def lines_sung(notes, bars, section, only, kept, sr=24000, beats_per_bar=4):
    """A stubbed Singer.sing: each line of the section a tone of its own (0.5 s at its index's second), kept lines
    placed as given; `bars` bars of beats_per_bar beats at BPM (0.5 s a beat)."""
    SUNG.append((section, only, kept))
    out = np.zeros(int(round((bars * beats_per_bar * 0.5 + 2) * sr)), np.float32)
    count = len(soulx.phrase_groups(sorted(notes, key=lambda n: n["start"]), beats_per_bar=beats_per_bar))
    lines = []
    for k in range(count):
        if only is not None and k not in only:
            a, i0 = kept[k]
        else:
            t = np.arange(sr // 2) / sr
            a, i0 = (0.3 * np.sin(2 * np.pi * (440 + 110 * k) * t)).astype(np.float32), k * sr
        out[i0:i0 + len(a)] += a[: len(out) - i0]
        lines.append({"index": k, "start_sample": i0, "audio": a})
    return out, lines


def stubbed_run(tmp_path, monkeypatch, **over):
    """sing.run with SoulX and SoulX-SVC stubbed: (sing.json, the job, the lead takes the converter was given)."""
    sr = 24000
    given = []

    class Singer:
        def __init__(self, device, voice_audio, voice_meta):
            self.sr = sr
            self.reports = []
            self.syllables = NoVowelsHeard()

        def sing(self, notes, bpm, bars, section, rest_after, lead_in=0.0, only=None, kept=None, parts=None, *, beats_per_bar):
            LEAD_INS.append((section, lead_in))
            METRES_SUNG.append(beats_per_bar)
            return lines_sung(notes, bars + lead_in / beats_per_bar, section, only, kept, beats_per_bar=beats_per_bar)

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
    SUNG.clear()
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


# Line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md): each sung line kept as its own recording.

def with_section(seg, **over):
    """params() with section `seg` changed."""
    p = params()
    p["sections"] = [{**s, **over} if s["segment"] == seg else s for s in p["sections"]]
    return p


def test_line_indexes_must_match_the_service_grouping():
    with pytest.raises(ValueError, match=r"section verse1: note 2 \(beat 4\) is in line 0, but the service sings it in line 1"):
        sing.check_params(with_section("verse1", line_of_note=[0, 0]))
    with pytest.raises(ValueError, match="section verse1: line_of_note has 1 entries for 2 notes"):
        sing.check_params(with_section("verse1", line_of_note=[0]))
    p = sing.check_params(params())
    assert p["leads"][0]["lines"] == 2 and p["leads"][0]["only"] is None and p["leads"][0]["kept"] is None


def test_a_word_held_on_over_a_line_boundary_stays_in_its_line():
    # A held note ("-", same pitch, straight on) at bar 5 is sung as one longer note with the word before it
    # (soulx.same_note_runs): it never starts a line, whatever 4-bar block it falls in; the note after it does.
    notes = [sung_note(12, 4, 64, "la"), sung_note(16, 2, 64, "-"), sung_note(18, 1, 65, "la")]
    p = sing.check_params(with_section("verse1", section_bars=8, notes=notes, line_of_note=[0, 0, 1]))
    assert p["leads"][0]["lines"] == 2  # the next note, at beat 18, starts the new line
    with pytest.raises(ValueError, match=r"section verse1: note 2 \(beat 16\) is in line 1, but the service sings it in line 0"):
        sing.check_params(with_section("verse1", section_bars=8, notes=notes, line_of_note=[0, 1, 1]))


def kept_file(tmp_path, name, audio, sr=24000):
    path = tmp_path / name
    sf.write(path, audio, sr, subtype="FLOAT")
    return str(path)


def test_kept_lines_must_cover_every_line_not_sung(tmp_path):
    a = np.zeros(100, np.float32)
    f = kept_file(tmp_path, "line0.wav", a)
    with pytest.raises(ValueError, match="section verse1: line 0 is neither sung nor kept"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=[]))
    with pytest.raises(ValueError, match="section verse1: line 1 is both sung and kept"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=[{"index": 0, "file": f, "start_sample": 0},
                                                                               {"index": 1, "file": f, "start_sample": 0}]))
    with pytest.raises(ValueError, match="section verse1: missing 'kept_lines'"):
        sing.check_params(with_section("verse1", sing_lines=[1]))
    with pytest.raises(ValueError, match="section verse1: kept_lines or kept_parts without sing_lines"):
        sing.check_params(with_section("verse1", kept_lines=[]))
    with pytest.raises(ValueError, match="section verse1: sing_lines .*line 2"):
        sing.check_params(with_section("verse1", sing_lines=[2], kept_lines=[{"index": 0, "file": f, "start_sample": 0},
                                                                               {"index": 1, "file": f, "start_sample": 0}]))
    with pytest.raises(ValueError, match="section verse1: kept line 0's file 'line0.wav' is not an existing absolute file path"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=[{"index": 0, "file": "line0.wav", "start_sample": 0}]))
    with pytest.raises(ValueError, match="section verse1: kept line 0's start_sample -1 must be"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=[{"index": 0, "file": f, "start_sample": -1}]))
    p = sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=[{"index": 0, "file": f, "start_sample": 7}]))
    assert p["leads"][0]["only"] == {1} and p["leads"][0]["kept"] == {0: (f, 7)}


def test_every_line_is_written_as_its_own_file(tmp_path, monkeypatch):
    out, job, _ = stubbed_run(tmp_path, monkeypatch)
    leads = {t["segment"]: t for t in out["takes"] if t["track"] == "Vocal"}
    assert [x["file"] for x in leads["verse1"]["lines"]] == ["verse1_line0.wav", "verse1_line1.wav"]
    assert [x["file"] for x in leads["chorus1"]["lines"]] == ["chorus1_line0.wav"]
    for t in leads.values():
        for x in t["lines"]:
            audio, rate = sf.read(tmp_path / x["file"])
            assert rate == x["sample_rate"] == 24000 and audio.ndim == 1
            assert x["start_sample"] == x["index"] * 24000
            assert np.allclose(audio, 0.3 * np.sin(2 * np.pi * (440 + 110 * x["index"]) * np.arange(12000) / 24000), atol=1e-6)
    assert not any("lines" in t for t in out["takes"] if t["track"] != "Vocal")
    soulx_files = dict(job.steps)["soulx:verse1"]
    assert "verse1_line0.wav" in soulx_files and "verse1_line1.wav" in soulx_files


def test_only_the_chosen_lines_are_sung_and_kept_lines_are_copied(tmp_path, monkeypatch):
    kept_dir = tmp_path / "kept"
    kept_dir.mkdir()
    a0 = np.linspace(-0.2, 0.2, 5000, dtype=np.float32)
    f = kept_file(kept_dir, "old_line0.wav", a0)
    work = tmp_path / "job"
    work.mkdir()
    out, _, _ = stubbed_run(work, monkeypatch, **{"sections": with_section(
        "verse1", sing_lines=[1], kept_lines=[{"index": 0, "file": f, "start_sample": 300}])["sections"]})
    section, only, kept = SUNG[0]
    assert section == "verse1" and only == {1} and set(kept) == {0}
    assert kept[0][1] == 300 and np.array_equal(kept[0][0], a0)  # read as written, sample for sample
    assert SUNG[1][1:] == (None, None)  # chorus1 sung whole
    lines = {t["segment"]: t["lines"] for t in out["takes"] if t["track"] == "Vocal"}["verse1"]
    assert lines[0] == {"index": 0, "file": "verse1_line0.wav", "start_sample": 300, "sample_rate": 24000}
    assert (work / "verse1_line0.wav").read_bytes() == (kept_dir / "old_line0.wav").read_bytes()


def test_a_kept_line_at_another_sample_rate_is_an_error(tmp_path, monkeypatch):
    f = kept_file(tmp_path, "old_line0.wav", np.zeros(100, np.float32), sr=44100)
    work = tmp_path / "job"
    work.mkdir()
    with pytest.raises(ValueError, match="section verse1: kept line 0 .* is 44100 Hz mono WAV, the singer sings at 24000 Hz mono WAV"):
        stubbed_run(work, monkeypatch, **{"sections": with_section(
            "verse1", sing_lines=[1], kept_lines=[{"index": 0, "file": f, "start_sample": 0}])["sections"]})


def test_kept_parts_name_a_sung_line_a_file_and_at_least_one_cut(tmp_path):
    # owner 2026-12-13: re-singing one lyric line of a sung line keeps the other lyric line's recording
    f = str(tmp_path / "line0.wav")
    open(f, "wb").close()
    kept = [{"index": 0, "file": f, "start_sample": 0}]
    part = {"index": 1, "file": f, "start_sample": 5, "cut_before": None, "cut_after": [6, 6.5]}
    p = sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=kept, kept_parts=[part]))
    assert p["leads"][0]["parts"] == {1: [(f, 5, None, (6.0, 6.5))]}
    assert sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=kept))["leads"][0]["parts"] == {}
    with pytest.raises(ValueError, match="not one of the lines sung"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=kept, kept_parts=[{**part, "index": 0}]))
    with pytest.raises(ValueError, match="has no cut"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=kept, kept_parts=[{**part, "cut_after": None}]))
    with pytest.raises(ValueError, match="from before to"):
        sing.check_params(with_section("verse1", sing_lines=[1], kept_lines=kept, kept_parts=[{**part, "cut_after": [7, 6]}]))
    with pytest.raises(ValueError, match="without sing_lines"):
        sing.check_params(with_section("verse1", kept_parts=[part]))


def test_a_section_with_a_pickup_is_sung_with_a_bar_of_lead_in(tmp_path, monkeypatch):
    """A pickup (owner 2026-12-13): a note before the section; the take starts a bar early and says so."""
    LEAD_INS.clear()
    with_pickup = params()["sections"]
    with_pickup[1] = {**with_pickup[1], "notes": [sung_note(-1, 1, 67), sung_note(0, 4, 69)], "line_of_note": [0, 0]}
    out, _, given = stubbed_run(tmp_path, monkeypatch, sections=with_pickup,
                                backings=[{"track": "Backing vocals 1", "segment": "chorus1", "notes": [{"start": -1, "duration": 1, "midi": 64}, {"start": 0, "duration": 4, "midi": 65}]}])
    assert dict(LEAD_INS) == {"verse1": 0.0, "chorus1": 4.0}
    takes = {(t["segment"], t["track"]): t for t in out["takes"]}
    assert "leadInBeats" not in takes["verse1", "Vocal"]
    assert takes["chorus1", "Vocal"]["leadInBeats"] == 4.0 and takes["chorus1", "Backing vocals 1"]["leadInBeats"] == 4.0
    x, _ = sf.read(tmp_path / takes["chorus1", "Vocal"]["file"], always_2d=True)
    # a bar (2 s) of lead-in before the section's 4 s
    assert x.shape[0] == int((2.0 + 4.0 + rp.END_RAMP_S + levels.FADE_S) * 44100)


def test_a_pickup_more_than_a_bar_early_is_an_error():
    s = params()["sections"]
    s[1] = {**s[1], "notes": [sung_note(-4.5, 0.5, 67), sung_note(0, 4, 69)], "line_of_note": [0, 0]}
    with pytest.raises(ValueError, match="more than a bar before"):
        sing.check_params(params(sections=s))


def three_four(**over):
    """params() in three-four: verse1 2 bars (6 beats) of two lines, chorus1 2 bars with a pickup a beat early."""
    return params(**{"beats_per_bar": 3, "time_signature": "3/4",
                     "sections": [{"segment": "verse1", "section_bars": 2, "rest_after_beats": 2,
                                   "notes": [sung_note(0, 2, 64), sung_note(3, 3, 67)], "line_of_note": [0, 1]},
                                  {"segment": "chorus1", "section_bars": 2, "rest_after_beats": None,
                                   "notes": [sung_note(-1, 1, 67), sung_note(0, 3, 69)], "line_of_note": [0, 0]}],
                     "backings": [], **over})


def test_three_four_sing_puts_bar_2_at_three_beats(tmp_path, monkeypatch):
    """beats_per_bar=3: a bar is 3 x 60/bpm s (1.5 s at 120). The pickup's lead-in is a bar of three-four, so the
    section's first bar is the take's bar 2, at 3 x 60/bpm s; the takes are the sections' bars of 3 beats long."""
    LEAD_INS.clear()
    METRES_SUNG.clear()
    out, _, _ = stubbed_run(tmp_path, monkeypatch, **{k: v for k, v in three_four().items() if k != "bpm"})
    bar_s = 3 * 60 / BPM
    assert METRES_SUNG == [3, 3]
    assert dict(LEAD_INS) == {"verse1": 0.0, "chorus1": 3.0}
    takes = {t["segment"]: t for t in out["takes"]}
    assert takes["chorus1"]["leadInBeats"] == 3.0
    assert takes["chorus1"]["leadInBeats"] * 60 / BPM == pytest.approx(bar_s)  # bar 2 of the take: the section start
    x, _ = sf.read(tmp_path / takes["chorus1"]["file"], always_2d=True)
    assert x.shape[0] == int((bar_s + 2 * bar_s + rp.END_RAMP_S + levels.FADE_S) * 44100)
    # verse1's last note ends on the bar line and is sung a beat on (rest_after 2): 2 bars + a beat
    x, _ = sf.read(tmp_path / takes["verse1"]["file"], always_2d=True)
    assert x.shape[0] == int((2 * bar_s + 60 / BPM + rp.END_RAMP_S + levels.FADE_S) * 44100)


def test_three_four_lines_are_four_bars_of_three_beats():
    """The brain's line_of_note in three-four: a line is 4 bars of 3 beats (12 beats), so notes running on over beat 12
    are two lines; the four-four grouping (one line up to beat 16) is refused."""
    notes = [sung_note(0, 6, 64), sung_note(6, 6, 65), sung_note(12, 2, 67)]
    sec = {"segment": "verse1", "section_bars": 8, "rest_after_beats": None, "notes": notes}
    p = sing.check_params(three_four(sections=[{**sec, "line_of_note": [0, 0, 1]}]))
    assert p["leads"][0]["lines"] == 2
    with pytest.raises(ValueError, match="in line 0, but the service sings it in line 1"):
        sing.check_params(three_four(sections=[{**sec, "line_of_note": [0, 0, 0]}]))


@pytest.mark.parametrize("over, message", [
    ({"beats_per_bar": None}, "missing param 'beats_per_bar'"),
    ({"time_signature": None}, "missing param 'time_signature'"),
    ({"beats_per_bar": 4, "time_signature": "3/4"}, "'beats_per_bar' must be 3"),
    ({"time_signature": "5/4"}, "'time_signature' must be one of"),
])
def test_the_metre_is_required_and_checked(over, message):
    p = params(**{k: v for k, v in over.items() if v is not None})
    for k, v in over.items():
        if v is None:
            del p[k]
    with pytest.raises(ValueError, match=message):
        sing.check_params(p)
