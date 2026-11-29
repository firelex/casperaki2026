"""The clean stage (an uploaded or recorded track cleaned like a new singer's recording): the chosen steps in order,
the length kept, the result one WAV."""
import base64
import io

import numpy as np
import pytest
import soundfile as sf

from pipeline import clean

SR = 44100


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


def wav_b64(y, sr=SR):
    buf = io.BytesIO()
    sf.write(buf, y, sr, format="WAV", subtype="PCM_16")
    return base64.b64encode(buf.getvalue()).decode()


@pytest.fixture
def stubs(monkeypatch):
    calls = []

    def separate(audio, sr):  # samples x channels -> voice (channels x samples), rate
        calls.append("separate")
        assert audio.shape[0] > audio.shape[1]
        return (audio * 0.5).T, sr

    def dereverb(y, sr, device):
        calls.append("dereverb")
        assert sr == SR and y.ndim == 1
        return y * 0.5

    def chain(x, sr):
        calls.append("chain")
        return x, sr

    monkeypatch.setattr(clean, "_separate", separate)
    monkeypatch.setattr(clean, "_dereverb", dereverb)
    monkeypatch.setattr(clean, "_chain", chain)
    monkeypatch.setattr(clean, "_device", lambda: "cpu")
    monkeypatch.setattr(clean, "_release", lambda: None)
    return calls


def test_runs_the_chosen_steps_in_order_and_keeps_the_length(tmp_path, stubs):
    y = (0.2 * np.sin(np.arange(SR * 2) * 2 * np.pi * 220 / SR)).astype(np.float32)
    job = FakeJob()
    res = clean.run({"stage": "clean", "audio": wav_b64(y), "separate": True, "dereverb": True, "chain": True}, tmp_path, job)
    assert stubs == ["separate", "dereverb", "chain"]
    assert job.steps == ["recording", "separate", "dereverb", "chain"]
    assert res["file"].endswith("clean.wav")
    out, sr = sf.read(res["file"])
    assert sr == SR and len(out) == len(y)


def test_only_the_ticked_steps(tmp_path, stubs):
    y = np.full(SR, 0.1, np.float32)
    clean.run({"stage": "clean", "audio": wav_b64(y), "separate": False, "dereverb": True, "chain": False}, tmp_path, FakeJob())
    assert stubs == ["dereverb"]


def test_refuses_no_step(tmp_path, stubs):
    with pytest.raises(ValueError, match="at least one"):
        clean.run({"stage": "clean", "audio": wav_b64(np.zeros(100, np.float32)), "separate": False, "dereverb": False, "chain": False}, tmp_path, FakeJob())


def test_refuses_another_rate(tmp_path, stubs):
    with pytest.raises(ValueError, match="44100"):
        clean.run({"stage": "clean", "audio": wav_b64(np.zeros(100, np.float32), 48000), "separate": False, "dereverb": True, "chain": False}, tmp_path, FakeJob())
