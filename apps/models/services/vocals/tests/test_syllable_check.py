"""The syllable check after singing (pipeline.syllable_check): a phoneme recogniser writes down the sounds of a sung
line, and a word sung with more syllables than it is written with ("no-b-body") has the line sung again.

Tested on the lines the owner judged by ear (tests/data/word_check, 2026-12-05 and 2026-12-06). The check catches the
broken lines with an extra syllable, Whisper's known miss among them, and passes the fine ones, Whisper's false alarm
("red" heard as "raid") among them. The broken lines without an extra syllable (a word dropped or mangled) are the word
check's to catch, not this one's.
"""
from pathlib import Path

import pytest

from pipeline import syllable_check

DATA = Path(__file__).parent / "data" / "word_check"
VERSE = [("I've", "AY1 V"), ("been", "B IH1 N"), ("crossing", "K R AO1 S IH0 NG"), ("off", "AO1 F"), ("the", "DH AH0"),
         ("days", "D EY1 Z"), ("in", "IH0 N"), ("red", "R EH1 D")]
COUNT = [("Nobody", "N OW1 B AA2 D IY0"), ("knows", "N OW1 Z"), ("how", "HH AW1"), ("I", "AY1"), ("count", "K AW1 N T"),
         ("it", "IH0 T"), ("down", "D AW1 N")]
AROUND = [("Nobody", "N OW1 B AA2 D IY0"), ("knows", "N OW1 Z"), ("that", "DH AE1 T"), ("I'm", "AY1 M"),
          ("still", "S T IH1 L"), ("around", "AH0 R AW1 N D")]


def test_written_syllables_are_the_dictionary_vowels():
    assert syllable_check.written_syllables(["F", "AY1", "ER0"]) == 2  # fire: "fa-yer" is right
    assert syllable_check.written_syllables(["N", "OW1", "B", "AA2", "D", "IY0"]) == 3


def test_heard_syllables_merge_vowels_next_to_each_other():
    assert syllable_check.heard_syllables(["n", "oʊ", "b", "a", "p", "a", "r", "i"]) == 4  # no-ba-pa-ri
    assert syllable_check.heard_syllables(["n", "o", "a", "d", "i"]) == 2  # a held vowel read as two
    assert syllable_check.heard_syllables(["s", "t"]) == 0


def test_a_lines_words_come_from_its_score_whole_words_once_a_split_final_s_with_its_word():
    phrase = {"phoneme": ["<SP>", "en_N-OW1-B-AA2-D-IY0", "en_N-OW1-B-AA2-D-IY0", "en_N-OW1", "<SP>", "en_K-AW1-N-T", "en_S"],
              "type": [1, 2, 3, 2, 1, 2, 2], "text": "Nobody know counts"}
    assert syllable_check.phrase_words(phrase) == [("Nobody", ["N", "OW1", "B", "AA2", "D", "IY0"]), ("know", ["N", "OW1"]),
                                                    ("counts", ["K", "AW1", "N", "T", "S"])]


def test_a_line_whose_words_do_not_match_its_text_is_refused():
    with pytest.raises(ValueError, match="2 words in the score, 1 in the text"):
        syllable_check.phrase_words({"phoneme": ["en_N-OW1", "en_K-AW1"], "type": [2, 2], "text": "know"})


@pytest.fixture(scope="module")
def checker():
    torch = pytest.importorskip("torch")
    if not torch.cuda.is_available() or not syllable_check.paths.PHONEME_MODEL.exists():
        pytest.skip("needs the GPU and the phoneme model")
    c = syllable_check.SyllableChecker(torch.device("cuda"))
    yield c
    c.close()


LABELLED = [
    ("2-live-chorus-second-nobody", AROUND, "Nobody"),          # no-b-body: Whisper's known miss
    ("4-fresh1-chorus-count-it-down", COUNT, "count"),          # coun-it
    ("6-fresh2-verse-crossing-off-the-days", VERSE, "off"),     # off-it
    ("10-today-chorus-nobody-extra-syllable", AROUND, "Nobody"),  # 2026-12-06: no-g-gai-body
    ("3-live-verse-crossing-off-days-in-red", VERSE, None),     # fine (Whisper's false alarm)
    ("8-fresh2-chorus-count-it-down", COUNT, None),             # fine
    ("9-fresh1-verse-crossing", VERSE, None),                   # fine
]


@pytest.mark.parametrize("clip,line,extra", LABELLED, ids=[c[0] for c in LABELLED])
def test_a_word_sung_with_an_extra_syllable_is_found_and_fine_lines_pass(checker, clip, line, extra):
    import librosa

    audio, sr = librosa.load(DATA / f"{clip}.mp3", sr=None, mono=True)
    found = [w for w, written, heard in checker.extra_syllables(audio, sr, [(w, p.split()) for w, p in line]) if heard > written]
    assert found == ([extra] if extra else [])
