"""Puts the vocals service directory on sys.path so tests import `pipeline.*` as the adapter does."""
import sys
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))


class ClearScorer:
    """A word scorer (pipeline.word_check.WordScorer) that finds every word likely: tests of the singing itself."""

    def score(self, audio, sr, text, lead=None):
        return [(w, 1.0) for w in text.split()]


class ClearSyllables:
    """A syllable checker (pipeline.syllable_check.SyllableChecker) that hears every word as written."""

    def scores(self, audio, sr, phrase):
        return []
