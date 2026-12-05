from pathlib import Path
"""The lines stage checks every line before any model loads."""
import pytest

from pipeline import lines


def line(**kw):
    return {"id": "ice-1", "text": "Right.", "instruction": "A man.", "seed": 7, **kw}


@pytest.mark.parametrize("given, message", [
    ([], "no lines"),
    ([{"id": "a", "instruction": "x", "seed": 1}], "text"),
    ([line(), line()], "twice"),
    ([line(id="Ice 1")], "id"),
    ([line(text="  ")], "text"),
    ([line(instruction="")], "instruction"),
    ([line(seed="7")], "seed"),
])
def test_refuses_bad_lines(tmp_path, given, message):
    with pytest.raises(ValueError, match=message):
        lines.run({"stage": "lines", "lines": given}, str(tmp_path), None)


@pytest.mark.parametrize("given, message", [
    ([line(direction="dry")], "direction"),
    ([line(reference_text="  ")], "reference_text"),
    ([line(reference_text="Hello there.", direction=5)], "direction"),
    ([line(reference_audio="/tmp/ice.wav")], "reference_audio needs"),
    ([line(reference_text="Hi.", reference_audio="ice.wav")], "absolute"),
    ([line(reference_text="Hi.", reference_audio="/nowhere/ice.wav")], "no reference_audio"),
])
def test_refuses_bad_references(tmp_path, given, message):
    with pytest.raises(ValueError, match=message):
        lines.run({"stage": "lines", "lines": given}, str(tmp_path), None)


def _tone(out):
    import numpy as np
    import soundfile as sf

    out.parent.mkdir(parents=True, exist_ok=True)
    sf.write(out, 0.2 * np.sin(np.linspace(0, 2000, 24000)), 24000)
    return out


class FakeBreeze:
    """Records what is spoken: speak() (one streamed line: the references, lines alone in their batch) and
    speak_batch() (several lines at once)."""

    def __init__(self, fail_batch=False):
        self.calls, self.batches, self.fail_batch = [], [], fail_batch

    def speak(self, text, instruction, seed, out, ref_audio=None, ref_text=None):
        self.calls.append({"text": text, "instruction": instruction, "seed": seed, "ref_audio": ref_audio, "ref_text": ref_text})
        return _tone(out)

    def speak_batch(self, items, seed):
        if self.fail_batch:
            raise RuntimeError("CUDA out of memory")
        self.batches.append({"seed": seed, "items": [dict(it) for it in items]})
        return [_tone(it["out"]) for it in items]


@pytest.fixture(autouse=True)
def references(tmp_path_factory, monkeypatch):
    """Each test keeps its voices' references in a folder of its own."""
    d = tmp_path_factory.mktemp("references")
    monkeypatch.setenv("SPEECH_REFERENCES_DIR", str(d))
    return d


@pytest.fixture
def fake(monkeypatch):
    from pipeline import breeze

    model = FakeBreeze()
    monkeypatch.setattr(breeze, "shared", lambda: model)
    return model


class FakeJob:
    def __init__(self):
        self.steps = []

    def step(self, id, label):
        s = FakeStep(id)
        self.steps.append(s)
        return s


class FakeStep:
    def __init__(self, id):
        self.id, self.state = id, "running"

    def done(self, text="", numbers=None, files=None):
        self.state = "done"

    def fail(self, text):
        self.state = "failed"


ICE = {"instruction": "A dry English man.", "seed": 7, "reference_text": "Right then, let us begin."}
BOB = {"instruction": "An Irish man.", "seed": 21, "reference_text": "Ah sure, how are you."}


def test_copies_each_line_from_one_reference_per_voice(tmp_path, fake):
    """A line with reference_text: the voice's reference (its description and seed saying reference_text) is made once,
    and every line of that voice is copied from it, steered by its direction."""
    given = [{"id": "ice-1", "text": "Shame about the verses.", "direction": "withering", **ICE},
             {"id": "ice-2", "text": "Yes. Well done.", "direction": "flat", **ICE},
             {"id": "bob-1", "text": "Grand!", "direction": "beaming", **BOB}]
    lines.run({"stage": "lines", "lines": given}, str(tmp_path), None)
    assert [(c["text"], c["seed"], c["ref_audio"]) for c in fake.calls] == [("Right then, let us begin.", 7, None), ("Ah sure, how are you.", 21, None)]
    (batch,) = fake.batches
    items = batch["items"]
    assert [it["text"] for it in items] == ["Shame about the verses.", "Yes. Well done.", "Grand!"]
    assert [it["instruction"] for it in items] == ["withering", "flat", "beaming"]
    assert items[0]["ref_text"] == "Right then, let us begin." and items[2]["ref_text"] == "Ah sure, how are you."
    assert items[0]["ref_audio"] == items[1]["ref_audio"] != items[2]["ref_audio"]
    assert batch["seed"] == 7
    assert all((tmp_path / f"{g['id']}.wav").is_file() for g in given)


def test_copies_lines_from_a_recorded_reference(tmp_path, fake):
    """A line with reference_audio is copied from that recording; no reference is generated for it."""
    rec = _tone(tmp_path / "ice.wav")
    ice = {"instruction": "A dry English man.", "seed": 7, "reference_text": "They were waiting outside.", "reference_audio": str(rec)}
    lines.run({"stage": "lines", "lines": [{"id": "ice-1", "text": "No.", "direction": "withering", **ice}, {"id": "ice-2", "text": "Yes.", "direction": "dry", **ice}]}, str(tmp_path / "out"), None)
    assert fake.calls == []
    items = fake.batches[0]["items"]
    assert [it["text"] for it in items] == ["No.", "Yes."]
    assert all(it["ref_audio"] == rec and it["ref_text"] == "They were waiting outside." for it in items)
    assert items[0]["instruction"] == "withering"


def test_plan_groups_lines_voice_by_voice_and_by_template():
    """A voice's lines sit together (voices in first-use order); lines with and without a direction (different Breeze
    templates) never share a batch; a line spoken from its description alone is a batch of its own."""
    given = [{"id": "ice-1", "text": "a", "direction": "dry", **ICE},
             {"id": "bob-1", "text": "b", "direction": "warm", **BOB},
             {"id": "ice-2", "text": "c", **ICE},
             {"id": "ice-3", "text": "d", "direction": "flat", **ICE},
             {"id": "narr-1", "text": "e", "instruction": "A narrator.", "seed": 3},
             {"id": "bob-2", "text": "f", **BOB}]
    references, batches = lines.plan(lines.check(given))
    assert references == [("A dry English man.", 7, "Right then, let us begin."), ("An Irish man.", 21, "Ah sure, how are you.")]
    assert [[ln["id"] for ln in b] for b in batches] == [["ice-1", "ice-3", "bob-1"], ["ice-2", "bob-2"], ["narr-1"]]


def test_plan_cuts_batches_at_the_batch_size(monkeypatch):
    monkeypatch.setattr(lines, "BATCH_SIZE", 3)
    given = [{"id": f"ice-{i}", "text": "a", "direction": "dry", **ICE} for i in range(1, 8)]
    _, batches = lines.plan(lines.check(given))
    assert [len(b) for b in batches] == [3, 3, 1]
    assert [ln["id"] for b in batches for ln in b] == [g["id"] for g in given]


def test_results_keep_the_request_order_and_every_line_has_a_step(tmp_path, fake):
    given = [{"id": "ice-1", "text": "a", "direction": "dry", **ICE},
             {"id": "bob-1", "text": "b", "direction": "warm", **BOB},
             {"id": "ice-2", "text": "c", **ICE},
             {"id": "narr-1", "text": "d", "instruction": "A narrator.", "seed": 3}]
    job = FakeJob()
    lines.run({"stage": "lines", "lines": given}, str(tmp_path), job)
    import json

    result = json.loads((tmp_path / "lines.json").read_text())["lines"]
    assert [r["id"] for r in result] == ["ice-1", "bob-1", "ice-2", "narr-1"]
    assert all(r["file"] == f"{r['id']}.wav" and r["seconds"] > 0 for r in result)
    assert sorted(s.id for s in job.steps) == sorted(g["id"] for g in given)
    assert all(s.state == "done" for s in job.steps)
    # ice-2 is alone in its template: streamed with its voice's seed, like the described narrator line.
    assert [(c["text"], c["seed"]) for c in fake.calls if c["text"] in ("c", "d")] == [("c", 7), ("d", 3)]
    assert fake.calls[-1]["instruction"] == "A narrator." and fake.calls[-1]["ref_audio"] is None


def test_a_failing_batch_fails_the_job_loudly_without_retrying(tmp_path, monkeypatch):
    from pipeline import breeze

    model = FakeBreeze(fail_batch=True)
    monkeypatch.setattr(breeze, "shared", lambda: model)
    given = [{"id": "ice-1", "text": "a", "direction": "dry", **ICE}, {"id": "ice-2", "text": "b", "direction": "dry", **ICE}]
    job = FakeJob()
    with pytest.raises(RuntimeError, match=r"the batch of lines \['ice-1', 'ice-2'\] failed: CUDA out of memory"):
        lines.run({"stage": "lines", "lines": given}, str(tmp_path), job)
    assert [c["text"] for c in model.calls] == ["Right then, let us begin."]  # the reference only: no line retried alone
    assert [s.state for s in job.steps] == ["failed", "failed"]
    assert not (tmp_path / "lines.json").exists()


def test_a_voice_keeps_its_reference_from_one_casting_to_the_next(tmp_path, fake, references):
    """The owner wants the panel to sound the same in every show (and the references were most of a job's time): a
    voice's reference is made once and kept; a changed voice (here: another seed) gets a new one."""
    given = [{"id": "ice-1", "text": "Shame about the verses.", "direction": "withering", **ICE},
             {"id": "bob-1", "text": "Grand!", "direction": "beaming", **BOB}]
    lines.run({"stage": "lines", "lines": given}, str(tmp_path / "one"), None)
    assert len(fake.calls) == 2
    lines.run({"stage": "lines", "lines": given}, str(tmp_path / "two"), None)
    assert len(fake.calls) == 2  # nothing new made: both references kept
    first, second = fake.batches
    assert [it["ref_audio"] for it in first["items"]] == [it["ref_audio"] for it in second["items"]]
    assert all(Path(it["ref_audio"]).parent == references for it in second["items"])
    lines.run({"stage": "lines", "lines": [{**given[0], "seed": 8}]}, str(tmp_path / "three"), None)
    made = [c for c in fake.calls if c["ref_audio"] is None]  # references are spoken from the description alone
    assert len(made) == 3 and made[-1]["seed"] == 8
