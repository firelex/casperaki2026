"""The word check (pipeline.word_check): Whisper scores how likely each word of a phrase's lyrics is, given the sung
phrase, and a phrase whose least likely word falls under THRESHOLD is sung again.

The scorer is tested on lines the owner judged by ear (2026-12-05, "Nobody knows"): the broken lines it catches score
under THRESHOLD and the fine lines over it. Two of the nine are its known limits, kept here as such: a stuttered
"no-b-body" it scores 0.37 (missed) and a fine "red" Whisper hears as "raid" (a false alarm, which costs only a re-sing).
"""
from pathlib import Path

import numpy as np
import pytest

from conftest import ClearScorer, ClearSyllables
from pipeline import paths, word_check

DATA = Path(__file__).parent / "data" / "word_check"
VERSE = "I've been crossing off the days in red"
COUNT = "Nobody knows how I count it down"
AROUND = "Nobody knows that I'm still around"


def n(word, start=0.0):
    return {"start": start, "duration": 0.5, "midi": 60, "word": word, "phonemes": ["aa1"]}


def test_phrase_text_joins_syllables_and_skips_held_notes():
    notes = [n("No-"), n("bo-"), n("dy"), n("Knows"), n("-"), n("How"), n("I'm"), n("A-"), n("round")]
    # As a sentence, not title case: Whisper finds a capital "Knows" mid-line unlikely whatever is sung
    assert word_check.phrase_text(notes) == "Nobody knows how I'm around"
    assert word_check.phrase_text([n("And"), n("I've"), n("Been"), n("I"), n("Count")]) == "And I've been I count"


def test_phrase_text_refuses_a_phrase_without_words():
    with pytest.raises(ValueError, match="no words"):
        word_check.phrase_text([n("-")])


class FakeScores:
    """A scorer whose takes score as listed, one take after another."""

    def __init__(self, lowest):
        self.lowest = list(lowest)
        self.calls = 0

    def __call__(self, audio):
        self.calls += 1
        return [("word", float(audio[0]))]


def sing_takes(values):
    it = iter(values)
    return lambda: np.array([next(it)], dtype=np.float32)


def test_a_phrase_that_scores_well_is_sung_once():
    audio, report = word_check.sung_until_clear(sing_takes([0.8]), FakeScores([]), "a line")
    assert audio[0] == pytest.approx(0.8)
    assert report.tries == 1 and report.lowest == pytest.approx(0.8) and report.clear


def test_a_low_phrase_is_sung_again_until_it_clears():
    audio, report = word_check.sung_until_clear(sing_takes([0.02, 0.05, 0.6]), FakeScores([]), "a line")
    assert audio[0] == pytest.approx(0.6)
    assert report.tries == 3 and report.clear


def test_after_the_last_try_the_best_take_is_kept_and_reported():
    takes = [0.02, 0.07, 0.01, 0.04]
    assert len(takes) == word_check.MAX_TRIES
    audio, report = word_check.sung_until_clear(sing_takes(takes), FakeScores([]), "a line")
    assert audio[0] == pytest.approx(0.07)
    assert report.tries == word_check.MAX_TRIES and not report.clear
    assert report.lowest == pytest.approx(0.07) and report.word == "word" and report.text == "a line"


needs_whisper = pytest.mark.skipif(not (paths.WHISPER_MODEL / "config.json").is_file(), reason="Whisper weights not on this machine")


@pytest.fixture(scope="module")
def scorer():
    import torch

    s = word_check.WordScorer(torch.device("cuda"))
    yield s
    s.close()


# (clip, its lyrics, the line before it, the owner's verdict)
LABELLED = [
    ("1-live-chorus-count-it-down", COUNT, AROUND, "broken"),
    ("4-fresh1-chorus-count-it-down", COUNT, None, "broken"),
    ("5-fresh2-chorus-nobody-still-around", AROUND, COUNT, "broken"),
    ("6-fresh2-verse-crossing-off-the-days", VERSE, None, "broken"),
    ("7-fresh3-verse-crossing", VERSE, None, "broken"),
    ("8-fresh2-chorus-count-it-down", COUNT, None, "fine"),
    ("9-fresh1-verse-crossing", VERSE, None, "fine"),
    # known limits
    ("2-live-chorus-second-nobody", AROUND, COUNT, "missed"),
    ("3-live-verse-crossing-off-days-in-red", VERSE, None, "false alarm"),
]


@needs_whisper
@pytest.mark.parametrize("clip,text,lead,verdict", LABELLED, ids=[c[0] for c in LABELLED])
def test_the_scorer_on_lines_the_owner_judged(scorer, clip, text, lead, verdict):
    import librosa

    audio, sr = librosa.load(DATA / f"{clip}.mp3", sr=16000)
    words = scorer.score(audio, sr, text, lead)
    assert [w for w, _ in words] == text.split()
    lowest = min(p for _, p in words)
    flagged = lowest < word_check.THRESHOLD
    assert flagged == (verdict in ("broken", "false alarm")), f"{clip}: lowest word {lowest:.3f}"


class FakeModel:
    """SoulX stand-in: every take is a tone; the takes are numbered so the fake scorer can tell them apart."""

    def __init__(self):
        self.takes = 0

    def infer(self, inputs, **kw):
        import torch

        self.takes += 1
        return torch.full((1, 4 * 24000), 0.1 * self.takes)


class FakeScorer:
    """The first take of the second phrase scores low (a fumbled word); every other take is clear."""

    def __init__(self):
        self.asked = []

    def score(self, audio, sr, text, lead=None):
        self.asked.append((text, lead))
        bad = text == "Count it" and sum(1 for t, _ in self.asked if t == "Count it") == 1
        return [(w, 0.02 if bad and w == "it" else 0.9) for w in text.split()]


def test_the_singer_sings_a_fumbled_phrase_again_and_reports_it():
    from types import SimpleNamespace

    from pipeline import soulx

    s = object.__new__(soulx.Singer)
    s.sr, s.model, s.prompt = 24000, FakeModel(), None
    def process(meta, audio):
        # SoulX's DataProcessor rewrites the description it is given (its strings become lists)
        meta["duration"] = [float(x) for x in meta["duration"].split()]
        return meta

    s.dp = SimpleNamespace(process=process)
    s.config = SimpleNamespace(infer=SimpleNamespace(n_steps=1, cfg=1.0))
    s.scorer = FakeScorer()
    s.syllables = ClearSyllables()
    notes = [{"start": 0, "duration": 1, "midi": 60, "word": "No-", "phonemes": ["n", "ow1"]},
             {"start": 1, "duration": 1, "midi": 62, "word": "body", "phonemes": ["b", "aa1", "d", "iy0"]},
             {"start": 8, "duration": 1, "midi": 60, "word": "Count", "phonemes": ["k", "aw1", "n", "t"]},
             {"start": 9, "duration": 1, "midi": 62, "word": "it", "phonemes": ["ih1", "t"]}]
    s.sing(notes, 90, 4, "verse1", beats_per_bar=4)
    assert s.model.takes == 3  # one take of "Nobody", two of "Count it"
    assert s.scorer.asked == [("Nobody", None), ("Count it", "Nobody"), ("Count it", "Nobody")]
    assert [(r.text, r.tries, r.clear) for r in s.reports] == [("Nobody", 1, True), ("Count it", 2, True)]


class FakeSyllables:
    """The first take of "Nobody" has a syllable too many ("no-b-body"); every other take is as written."""

    def __init__(self):
        self.asked = []

    def scores(self, audio, sr, phrase):
        self.asked.append(phrase["text"])
        return [("Nobody (a syllable too many)", 0.0)] if self.asked == ["Nobody"] else []


def test_a_line_with_a_syllable_too_many_is_sung_again_though_whisper_heard_its_words():
    from types import SimpleNamespace

    from pipeline import soulx

    s = object.__new__(soulx.Singer)
    s.sr, s.model, s.prompt = 24000, FakeModel(), None
    def process(meta, audio):
        meta["duration"] = [float(x) for x in meta["duration"].split()]
        return meta

    s.dp = SimpleNamespace(process=process)
    s.config = SimpleNamespace(infer=SimpleNamespace(n_steps=1, cfg=1.0))
    s.scorer = ClearScorer()
    s.syllables = FakeSyllables()
    notes = [{"start": 0, "duration": 1, "midi": 60, "word": "No-", "phonemes": ["n", "ow1"]},
             {"start": 1, "duration": 1, "midi": 62, "word": "body", "phonemes": ["b", "aa1", "d", "iy0"]}]
    s.sing(notes, 90, 4, "chorus1", beats_per_bar=4)
    assert s.model.takes == 2
    assert [(r.text, r.tries, r.clear) for r in s.reports] == [("Nobody", 2, True)]


class AlwaysExtra:
    """Every take has a syllable too many (a word the recogniser always misreads)."""

    def __init__(self):
        self.asked = 0

    def scores(self, audio, sr, phrase):
        self.asked += 1
        return [("Nobody (a syllable too many)", 0.0)]


def test_the_syllable_check_is_a_gate_of_one_retry_never_a_block():
    """Owner 2026-12-06: "make the wav2vec2 a gate and trigger one retry if it flags but never block completely"."""
    from types import SimpleNamespace

    from pipeline import soulx

    s = object.__new__(soulx.Singer)
    s.sr, s.model, s.prompt = 24000, FakeModel(), None
    def process(meta, audio):
        meta["duration"] = [float(x) for x in meta["duration"].split()]
        return meta

    s.dp = SimpleNamespace(process=process)
    s.config = SimpleNamespace(infer=SimpleNamespace(n_steps=1, cfg=1.0))
    s.scorer = ClearScorer()
    s.syllables = AlwaysExtra()
    notes = [{"start": 0, "duration": 1, "midi": 60, "word": "No-", "phonemes": ["n", "ow1"]},
             {"start": 1, "duration": 1, "midi": 62, "word": "body", "phonemes": ["b", "aa1", "d", "iy0"]}]
    s.sing(notes, 90, 4, "chorus1", beats_per_bar=4)
    assert s.model.takes == 2  # one retry, then the line goes in
    assert [(r.text, r.tries, r.clear) for r in s.reports] == [("Nobody", 2, True)]


def test_the_step_text_names_the_lines_sung_again_and_those_still_unclear():
    R = word_check.Report
    assert word_check.describe([R("Nobody knows", 1, "Nobody", 0.7)]) == ""
    assert word_check.describe([R("Nobody knows", 1, "Nobody", 0.7), R("Count it down", 2, "count", 0.6)]) == \
        '; sung again: "Count it down" (2 takes)'
    assert word_check.describe([R("in red", 4, "red", 0.04)]) == \
        f'; still unclear after {word_check.MAX_TRIES} takes, the best kept: "in red" ("red" 0.04)'
