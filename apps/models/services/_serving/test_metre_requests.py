"""The song's metre in the brain's requests to the Python services (docs/superpowers/plans/2026-12-19-three-four-six-eight,
Task 15): every request names it (`beats_per_bar`, `time_signature`, 4/4 included), a request without it is answered
400 naming the field, and the bar maths of the ace-layer and amt adapters count bars of it. Pure parts and an
in-process harness; no model. Run with svc-vocals' venv python (it has pytest; the amt and ACE venvs do not):
vocals/.venv/bin/python -m pytest _serving/test_metre_requests.py"""
import importlib.util
import json
import sys
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "ace-step"))
import adapter_common as common  # noqa: E402
import harness  # noqa: E402


def adapter(name):
    spec = importlib.util.spec_from_file_location(f"metre_{name.replace('-', '_')}", HERE / "adapters" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


vocals = adapter("vocals")
ace = adapter("ace-layer")
amt = adapter("amt")
FOUR = {"beats_per_bar": 4, "time_signature": "4/4"}
THREE = {"beats_per_bar": 3, "time_signature": "3/4"}
BPM = 120


# --------------------------------------------------------------------------- the shared check

@pytest.mark.parametrize("fields, bpb", [(FOUR, 4), (THREE, 3), ({"beats_per_bar": 3, "time_signature": "6/8"}, 3)])
def test_the_metre_is_read(fields, bpb):
    assert common.metre(fields, form=False) == (bpb, fields["time_signature"])
    form = {k: str(v).encode() for k, v in fields.items()}
    assert common.metre(form, form=True) == (bpb, fields["time_signature"])


@pytest.mark.parametrize("fields, message", [
    ({"time_signature": "4/4"}, "Missing field 'beats_per_bar'"),
    ({"beats_per_bar": 4}, "Missing field 'time_signature'"),
    ({"beats_per_bar": 4, "time_signature": "5/4"}, "'time_signature' must be one of"),
    ({"beats_per_bar": "4", "time_signature": "4/4"}, "'beats_per_bar' must be 3 or 4"),
    ({"beats_per_bar": True, "time_signature": "4/4"}, "'beats_per_bar' must be 3 or 4"),
    ({"beats_per_bar": 6, "time_signature": "6/8"}, "'beats_per_bar' must be 3 or 4"),
    ({"beats_per_bar": 4, "time_signature": "6/8"}, "a bar of 6/8 has 3 beats"),
])
def test_a_missing_or_wrong_metre_is_a_400(fields, message):
    with pytest.raises(common.RequestError, match=message) as e:
        common.metre(fields, form=False)
    assert e.value.status == 400


@pytest.mark.parametrize("field", ["beats_per_bar", "time_signature"])
def test_a_form_field_that_is_not_utf8_is_a_400(field):
    form = {"beats_per_bar": b"4", "time_signature": b"4/4", field: b"\xff\xfe"}
    with pytest.raises(common.RequestError, match=f"'{field}' is not UTF-8") as e:
        common.metre(form, form=True)
    assert e.value.status == 400


def test_a_form_metre_must_be_its_digits():
    with pytest.raises(common.RequestError, match="'beats_per_bar' must be 3 or 4") as e:
        common.metre({"beats_per_bar": b"4.0", "time_signature": b"4/4"}, form=True)
    assert e.value.status == 400


# --------------------------------------------------------------------------- /generate answers 400 at once

class Recorder:
    MANIFEST = {"id": "recorder", "label": "Recorder", "kind": "test"}

    def __init__(self):
        self.ran = []

    def generate(self, handle, params, out_dir, job):
        self.ran.append(params)
        p = Path(out_dir) / "o.txt"
        p.write_text("ok")
        return {"file": str(p), "kind": "text"}


def serve(check, tmp_path):
    a = Recorder()
    jobs = harness.Jobs()
    threading.Thread(target=harness.worker, args=(jobs, a, None, tmp_path), daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", 0), harness.make_handler(jobs, a.MANIFEST, None, None, check))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"


def post(base, body):
    req = urllib.request.Request(f"{base}/generate", data=json.dumps(body).encode(), method="POST")
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


@pytest.mark.parametrize("stage", vocals.METRE_STAGES)
def test_a_vocals_request_without_the_metre_gets_400(stage, tmp_path):
    server, base = serve(vocals.check_request, tmp_path)
    try:
        code, body = post(base, {"stage": stage, "bpm": BPM})
        assert code == 400 and "beats_per_bar" in body["error"]
        code, body = post(base, {"stage": stage, "bpm": BPM, "beats_per_bar": 4})
        assert code == 400 and "time_signature" in body["error"]
        code, body = post(base, {"stage": stage, "bpm": BPM, **THREE})
        assert code == 202 and body["job_id"]
    finally:
        server.shutdown()


def test_vocals_stages_outside_the_songs_bars_take_no_metre(tmp_path):
    server, base = serve(vocals.check_request, tmp_path)
    try:
        for stage in ("add_singer", "clean", "fx_loose"):
            assert post(base, {"stage": stage})[0] == 202
    finally:
        server.shutdown()


def test_an_ace_layer_request_without_the_metre_gets_400(tmp_path):
    server, base = serve(ace.check_request, tmp_path)
    try:
        code, body = post(base, {"src_wav": "/x.wav", "track": "guitar", "caption": "c", "bpm": BPM, "key_scale": "C major", "seed": 1})
        assert code == 400 and "beats_per_bar" in body["error"]
        assert post(base, {"src_wav": "/x.wav", **FOUR})[0] == 202
    finally:
        server.shutdown()


def test_without_a_check_every_request_is_queued(tmp_path):
    server, base = serve(None, tmp_path)
    try:
        assert post(base, {"anything": 1})[0] == 202
    finally:
        server.shutdown()


# --------------------------------------------------------------------------- ace-layer

@pytest.fixture
def wav(tmp_path):
    p = tmp_path / "song.wav"
    p.write_bytes(b"RIFF")
    return str(p)


def layer(wav, **over):
    return {"src_wav": wav, "track": "guitar", "caption": "guitar", "bpm": BPM, "key_scale": "C major", "seed": 7, **FOUR, **over}


def test_ace_layer_accepts_the_metre(wav):
    """The brain sends beats_per_bar and time_signature with every Add ACE layer and Rap job: accepted and kept."""
    p = ace.check_params(layer(wav))
    assert (p["beats_per_bar"], p["time_signature"]) == (4, "4/4")
    p = ace.check_params(layer(wav, beats_per_bar=3, time_signature="6/8"))
    assert (p["beats_per_bar"], p["time_signature"]) == (3, "6/8")
    assert ace.ACE_TIMESIGNATURE == {"4/4": "4", "3/4": "3", "6/8": "6"}


def test_ace_layer_refuses_a_job_without_the_metre(wav):
    params = layer(wav)
    del params["beats_per_bar"]
    with pytest.raises(ValueError, match="missing params \\['beats_per_bar'\\]"):
        ace.check_params(params)
    with pytest.raises(common.RequestError, match="a bar of 3/4 has 3 beats"):
        ace.check_params(layer(wav, beats_per_bar=4, time_signature="3/4"))


def test_ace_layer_rap_windows_count_bars_of_the_metre():
    """beats_per_bar=3: a bar is 3 x 60/bpm s (1.5 s at 120); the context either side is RAP_CONTEXT_BARS of them, a
    short section is under MIN_WINDOW_BARS of them."""
    bar3, bar4 = 3 * 60 / BPM, 4 * 60 / BPM
    assert ace.rap_window(30.0, 50.0, 100.0, BPM, 3) == (30.0 - 4 * bar3, 50.0 + 4 * bar3)
    assert ace.rap_window(30.0, 50.0, 100.0, BPM, 4) == (30.0 - 4 * bar4, 50.0 + 4 * bar4)
    assert ace.window_seconds(BPM, 3) == 8 * bar3 == 12.0
    assert ace.window_seconds(BPM, 4) == 16.0
    # 10 s: 6.7 bars of three-four (short), 5 bars of four-four (short); 13 s: 8.7 of three-four, 6.5 of four-four
    assert ace.is_short(0.0, 10.0, BPM, 3) and ace.is_short(0.0, 10.0, BPM, 4)
    assert not ace.is_short(0.0, 13.0, BPM, 3) and ace.is_short(0.0, 13.0, BPM, 4)


# --------------------------------------------------------------------------- amt

def complete_body(**over):
    body = {"bpm": BPM, "totalBars": 4, **FOUR, "samples": 2, "keepBars": [0],
            "prompt": [{"beat": 0, "midi": 60, "duration": 1}, {"beat": 3, "midi": 64, "duration": 1}],
            "chords": [{"beat": 0, "duration": 16, "midi": [48, 52, 55]}]}
    body.update(over)
    return json.dumps(body).encode()


def test_an_amt_request_without_the_metre_gets_400():
    for field in ("beats_per_bar", "time_signature"):
        body = json.loads(complete_body())
        del body[field]
        with pytest.raises(common.RequestError, match=field) as e:
            amt._parse(json.dumps(body).encode())
        assert e.value.status == 400


def test_amt_bars_are_bars_of_the_metre():
    """beats_per_bar=3: bar 2 starts at beat 3 (3 x 60/bpm s): the prompt note there is in bar 1 (0-based), not kept
    with bar 0 as in four-four; the chord is re-struck at every bar line of three-four."""
    r4 = amt._parse(complete_body())
    assert [n["beat"] for n in r4["prompt"]] == [0.0, 3.0]
    r3 = amt._parse(complete_body(**THREE, chords=[{"beat": 0, "duration": 12, "midi": [48]}]))
    assert (r3["bpb"], r3["ts"]) == (3, "3/4")
    assert [n["beat"] for n in r3["prompt"]] == [0.0]
    assert [n["beat"] for n in amt._chord_notes(r3["chords"], 3)] == [0.0, 3.0, 6.0, 9.0]
    assert [n["beat"] for n in amt._chord_notes(r3["chords"], 4)] == [0.0, 4.0, 8.0]
    assert amt._bar_notes([{"beat": 3.0, "midi": 64}, {"beat": 2.5, "midi": 62}], 1, 3) == {(0, 64)}
    with pytest.raises(common.RequestError, match="Prompt note out of range"):
        amt._parse(complete_body(**THREE, prompt=[{"beat": 12, "midi": 60, "duration": 1}]))


def test_amt_strong_beats_follow_the_metre():
    """Chord tones are scored on the strong beats: 4/4 beats 1 and 3, 3/4 beat 1, 6/8 its two dotted quarters."""
    chords = [{"beat": 0, "duration": 12, "midi": [48, 52, 55]}]  # C major
    melody = [{"beat": b, "midi": m, "duration": 0.5} for b, m in ((3.0, 60), (4.0, 62), (4.5, 62), (5.0, 62))]
    scale = {0, 2, 4, 5, 7, 9, 11}
    four = amt._parse(complete_body(totalBars=3, chords=chords, prompt=[{"beat": 0, "midi": 60, "duration": 1}]))
    three = amt._parse(complete_body(totalBars=4, **THREE, chords=chords, prompt=[{"beat": 0, "midi": 60, "duration": 1}]))
    jig = amt._parse(complete_body(totalBars=4, beats_per_bar=3, time_signature="6/8", chords=chords,
                                   prompt=[{"beat": 0, "midi": 60, "duration": 1}]))
    # four-four: beat 4 (bar 2, beat 1: D, off) is strong, 3 and 5 weak -> 0 of 1; three-four: beat 3 (bar 2, beat 1:
    # C) strong -> 1 of 1; six-eight: beats 3 (C) and 4.5 (bar 2's second dotted quarter: D) -> 1 of 2
    assert amt._score(four, melody, scale)["chordToneStrong"] == 0.0
    assert amt._score(three, melody, scale)["chordToneStrong"] == 1.0
    assert amt._score(jig, melody, scale)["chordToneStrong"] == 0.5
