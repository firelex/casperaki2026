"""Rap word alignment (pipeline.rap_align): the known rap lyrics force-aligned to a rap take with a letter recogniser.

The fast tests never load a model: they feed hand-made letter probabilities (CTC emissions) to the path-to-words code
and to run() through a stand-in recogniser. The real-model test runs only with RAP_ALIGN_SLOW=1 and a take's path in
RAP_ALIGN_TAKE (a mono or stereo WAV/OGG of a rap take) with its lines in RAP_ALIGN_LINES (one per line, "|"-separated).
"""
import base64
import io
import json
import os
import re

import numpy as np
import pytest
import soundfile as sf
import torch

from pipeline import rap_align

# The recogniser's letters (facebook/wav2vec2-base-960h's vocabulary, in its order).
VOCAB = {"<pad>": 0, "<s>": 1, "</s>": 2, "<unk>": 3, "|": 4, "E": 5, "T": 6, "A": 7, "O": 8, "N": 9, "I": 10, "H": 11,
         "S": 12, "R": 13, "D": 14, "L": 15, "U": 16, "M": 17, "W": 18, "C": 19, "F": 20, "G": 21, "Y": 22, "P": 23,
         "B": 24, "V": 25, "K": 26, "'": 27, "X": 28, "J": 29, "Q": 30, "Z": 31}
BLANK = 0
FRAME_S = 0.02


def emissions(frames):
    """Log-probabilities (T x C) where frame t is the token frames[t] with probability 0.9 (the rest spread evenly);
    a frame of None is the blank."""
    c = len(VOCAB)
    p = np.full((len(frames), c), 0.1 / (c - 1), dtype=np.float32)
    for t, tok in enumerate(frames):
        p[t, VOCAB[tok] if tok is not None else BLANK] = 0.9
    return torch.from_numpy(np.log(p))


def spoken(words, gap=3, hold=2, lead=5):
    """A frame track speaking `words` (uppercase, no separators): `lead` blank frames, each letter held `hold` frames
    (a blank between doubled letters), `gap` frames of "|" between words, then blanks. Returns the frames and each
    word's first and last frame."""
    frames = [None] * lead
    spans = []
    for i, w in enumerate(words):
        if i:
            frames += ["|"] * gap
        first = len(frames)
        for j, ch in enumerate(w):
            if j and w[j - 1] == ch:
                frames.append(None)
            frames += [ch] * hold
        spans.append((first, len(frames)))
    frames += [None] * 5
    return frames, spans


# ---- the lyrics as the recogniser's letters ----

def test_lyric_words_uppercase_letters_apostrophes_and_lines():
    words = rap_align.lyric_words(["Saw you first, my heart skipped!", "Don't stop -- goin' on"])
    assert [(w["text"], w["line"], w["parts"]) for w in words] == [
        ("Saw", 0, ["SAW"]), ("you", 0, ["YOU"]), ("first", 0, ["FIRST"]), ("my", 0, ["MY"]), ("heart", 0, ["HEART"]),
        ("skipped", 0, ["SKIPPED"]), ("Don't", 1, ["DON'T"]), ("stop", 1, ["STOP"]), ("goin", 1, ["GOIN"]),
        ("on", 1, ["ON"]),
    ]


def test_lyric_words_split_inside_a_word_spell_numbers_and_symbols():
    words = rap_align.lyric_words(["two a.m., 24/7 hip-hop", "100% & 1,000, café 1999"])
    assert [(w["text"], w["parts"]) for w in words] == [
        ("two", ["TWO"]), ("a.m", ["A", "M"]), ("24/7", ["TWENTY", "FOUR", "SEVEN"]), ("hip-hop", ["HIP", "HOP"]),
        ("100%", ["ONE", "HUNDRED", "PERCENT"]), ("&", ["AND"]), ("1,000", ["ONE", "THOUSAND"]), ("café", ["CAFE"]),
        ("1999", ["ONE", "THOUSAND", "NINE", "HUNDRED", "NINETY", "NINE"]),
    ]


def test_curly_apostrophes_are_apostrophes():
    words = rap_align.lyric_words(["Don’t ‘cause"])
    assert [(w["text"], w["parts"]) for w in words] == [("Don't", ["DON'T"]), ("cause", ["CAUSE"])]


@pytest.mark.parametrize("word", ["$100", "£5", "100€", "2nd", "90s", "2am"])
def test_currency_and_digits_against_letters_are_refused_naming_the_word(word):
    with pytest.raises(rap_align.AlignmentRefused, match=re.escape(f'"{word}"')):
        rap_align.lyric_words([f"we made {word} tonight"])


def test_spell_number():
    assert rap_align.spell_number(0) == "zero"
    assert rap_align.spell_number(13) == "thirteen"
    assert rap_align.spell_number(40) == "forty"
    assert rap_align.spell_number(2026) == "two thousand twenty six"
    assert rap_align.spell_number(1_000_001) == "one million one"
    with pytest.raises(ValueError, match="1000000000"):
        rap_align.spell_number(1_000_000_000)


def test_a_word_with_no_letters_the_recogniser_knows_is_refused():
    with pytest.raises(rap_align.AlignmentRefused, match="東京"):
        rap_align.lyric_words(["we in 東京 tonight"])


def test_punctuation_alone_is_not_a_word_and_a_line_without_words_is_refused():
    assert [w["text"] for w in rap_align.lyric_words(["yeah — yeah ..."])] == ["yeah", "yeah"]
    with pytest.raises(rap_align.AlignmentRefused, match="line 2"):
        rap_align.lyric_words(["yeah", "-- !!"])


# ---- the path to words ----

def test_align_gives_each_word_its_frames():
    frames, spans = spoken(["SAW", "YOU", "SKIPPED"])
    words = rap_align.lyric_words(["Saw you", "skipped."])
    out = rap_align.align(emissions(frames), words, VOCAB, BLANK, FRAME_S)
    assert [(w["text"], w["line"]) for w in out] == [("Saw", 0), ("you", 0), ("skipped", 1)]
    for w, (first, last) in zip(out, spans):
        assert w["start_s"] == pytest.approx(first * FRAME_S)
        assert w["end_s"] == pytest.approx(last * FRAME_S)
        assert w["end_s"] > w["start_s"]
        assert w["score"] > 0.8


def test_a_word_of_several_parts_spans_them_all():
    frames, spans = spoken(["HIP", "HOP", "NOW"])
    out = rap_align.align(emissions(frames), rap_align.lyric_words(["hip-hop now"]), VOCAB, BLANK, FRAME_S)
    assert [w["text"] for w in out] == ["hip-hop", "now"]
    assert out[0]["start_s"] == pytest.approx(spans[0][0] * FRAME_S)
    assert out[0]["end_s"] == pytest.approx(spans[1][1] * FRAME_S)


def test_words_from_spans_refuses_a_word_given_no_frames():
    # three tokens asked for (A | B), the path gave frames to the first only
    spans = [rap_align.Span(token=0, start=2, end=4, score=0.9)]
    words = [{"text": "a", "line": 0, "parts": ["A"]}, {"text": "b", "line": 0, "parts": ["B"]}]
    with pytest.raises(rap_align.AlignmentRefused, match='"b"'):
        rap_align.words_from_spans(spans, words, FRAME_S)


def test_a_take_too_short_for_its_words_is_refused():
    frames, _ = spoken(["HI"], lead=0)
    words = rap_align.lyric_words(["hello there my good friend"])
    with pytest.raises(rap_align.AlignmentRefused, match="too short"):
        rap_align.align(emissions(frames[:8]), words, VOCAB, BLANK, FRAME_S)


def test_a_line_the_voice_swallowed_is_refused_naming_it():
    # the take says the first line clearly; the second line's words are never heard (blank frames only)
    frames, _ = spoken(["SAW", "YOU"])
    frames += [None] * 40
    words = rap_align.lyric_words(["saw you", "never heard"])
    with pytest.raises(rap_align.AlignmentRefused, match=r'line 2 \("never heard"\)'):
        rap_align.align(emissions(frames), words, VOCAB, BLANK, FRAME_S)


# ---- the stage ----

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


def _b64(seconds, sr=44100, channels=1):
    buf = io.BytesIO()
    sf.write(buf, np.zeros((int(seconds * sr), channels), dtype=np.float32), sr, format="WAV", subtype="PCM_16")
    return base64.b64encode(buf.getvalue()).decode()


def test_run_aligns_each_section_and_refuses_one_it_cannot(tmp_path, monkeypatch):
    clear, _ = spoken(["SAW", "YOU", "FIRST"])

    closed = []

    def recogniser():
        # the first section's take speaks its words; the second's is all blank (the voice swallowed everything)
        def emit(y16):
            n = len(y16) // 320
            return (emissions(clear[:n] + [None] * max(0, n - len(clear))) if len(y16) < 16000 * 2
                    else emissions([None] * n)), FRAME_S
        return emit, VOCAB, BLANK, lambda: closed.append(True)

    monkeypatch.setattr(rap_align, "_recogniser", recogniser)
    params = {"stage": "rap_align", "sections": [
        {"segment": "verse1", "audio": _b64(1.0), "lines": ["Saw you first"]},
        {"segment": "verse2", "audio": _b64(3.0, channels=2), "lines": ["never heard"]},
    ]}
    job = FakeJob()
    res = rap_align.run(params, tmp_path, job)
    assert res == {"file": str(tmp_path / "rap_align.json"), "kind": "json"}
    data = json.loads((tmp_path / "rap_align.json").read_text())
    assert [s["segment"] for s in data["sections"]] == ["verse1"]
    assert [w["text"] for w in data["sections"][0]["words"]] == ["Saw", "you", "first"]
    assert set(data["sections"][0]["words"][0]) == {"text", "line", "start_s", "end_s", "score"}
    assert len(data["refused"]) == 1 and data["refused"][0]["segment"] == "verse2"
    assert "never heard" in data["refused"][0]["why"]
    assert [s[0] for s in job.steps] == ["verse1", "verse2"]
    assert closed == [True]


def test_run_frees_the_recogniser_when_a_take_cannot_be_read(tmp_path, monkeypatch):
    closed = []
    monkeypatch.setattr(rap_align, "_recogniser", lambda: (None, VOCAB, BLANK, lambda: closed.append(True)))
    params = {"stage": "rap_align", "sections": [{"segment": "v", "audio": base64.b64encode(b"not a wav").decode(),
                                                  "lines": ["a"]}]}
    with pytest.raises(ValueError, match="not a readable WAV"):
        rap_align.run(params, tmp_path, FakeJob())
    assert closed == [True]


def test_run_refuses_bad_params(tmp_path):
    with pytest.raises(ValueError, match="sections"):
        rap_align.run({"stage": "rap_align", "sections": []}, tmp_path, FakeJob())
    with pytest.raises(ValueError, match="lines"):
        rap_align.run({"stage": "rap_align", "sections": [{"segment": "v", "audio": _b64(1.0), "lines": []}]},
                      tmp_path, FakeJob())
    with pytest.raises(ValueError, match="more than once"):
        sec = {"segment": "v", "audio": _b64(1.0), "lines": ["a"]}
        rap_align.run({"stage": "rap_align", "sections": [sec, dict(sec)]}, tmp_path, FakeJob())


@pytest.mark.skipif(os.environ.get("RAP_ALIGN_SLOW") != "1", reason="loads the real letter recogniser (RAP_ALIGN_SLOW=1)")
def test_real_take_aligns(tmp_path):
    take = os.environ["RAP_ALIGN_TAKE"]
    lines = os.environ["RAP_ALIGN_LINES"].split("|")
    y, sr = sf.read(take, dtype="float32", always_2d=True)
    buf = io.BytesIO()
    sf.write(buf, y.mean(axis=1), sr, format="WAV", subtype="PCM_16")
    params = {"stage": "rap_align", "sections": [
        {"segment": "s", "audio": base64.b64encode(buf.getvalue()).decode(), "lines": lines}]}
    rap_align.run(params, tmp_path, FakeJob())
    data = json.loads((tmp_path / "rap_align.json").read_text())
    assert data["refused"] == []
    words = data["sections"][0]["words"]
    assert len(words) == len(rap_align.lyric_words(lines))
    assert all(b["start_s"] >= a["start_s"] for a, b in zip(words, words[1:]))
