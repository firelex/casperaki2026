"""SoulX-Singer's score input built from a section's sung notes (pipeline.soulx.phrases): a phrase per 4-bar lyric
line, split at a rest of a beat or more, a short breath rest before each phrase, phonemes as SoulX writes them."""
import numpy as np
import pytest

from conftest import ClearScorer, ClearSyllables
from pipeline import render_phrase as rp
from pipeline import soulx

BPM = 120  # half a second a beat


def n(start, duration, midi, word="la", phonemes=("l", "aa1")):
    return {"start": start, "duration": duration, "midi": midi, "word": word, "phonemes": list(phonemes)}


def test_phrases_split_at_rests_and_lines():
    notes = [n(0, 1, 60), n(1, 1, 62), n(3, 1, 64),   # a rest of a beat: a new phrase at beat 3
             n(16, 2, 65)]                            # bar 5: a new 4-bar line
    ph = soulx.phrases(notes, BPM, 32, beats_per_bar=4)
    assert len(ph) == 3
    a, b, c = ph
    assert a["phoneme"] == ["en_L-AA1", "en_L-AA1"] and a["pitch"] == [60, 62] and a["type"] == [2, 2]
    # Each phrase's last note runs into the rest after it (CODA_BEATS), keeping BREATH_BEATS before the next phrase.
    assert a["start"] == 0 and a["duration"] == pytest.approx([0.5, 0.75])
    assert b["phoneme"] == ["<SP>", "en_L-AA1"] and b["duration"] == pytest.approx([0.25, 1.0])
    assert b["start"] == pytest.approx(1.25)
    assert c["pitch"] == [0, 65] and c["start"] == pytest.approx(7.75)


def test_a_note_without_phonemes_is_an_error():
    with pytest.raises(ValueError, match="verse2: the note at beat 1 has no phonemes"):
        soulx.phrases([n(0, 1, 60), n(1, 1, 60, phonemes=())], BPM, 16, section="verse2", beats_per_bar=4)


def test_a_note_ends_at_the_next_note_and_at_the_section_end():
    ph = soulx.phrases([n(0, 2, 60), n(1, 1, 60), n(15, 4, 60)], BPM, 16, rest_after=0, beats_per_bar=4)
    assert ph[0]["duration"] == pytest.approx([0.5, 1.0])  # the phrase's last note: one beat into the rest
    assert ph[1]["duration"][-1] == pytest.approx(0.5)  # the next section sings at once: cut at the bar line


def test_a_phrase_last_note_is_sung_into_the_rest_after_it():
    """Up to CODA_BEATS longer, keeping BREATH_BEATS before the next phrase (final consonants need the room)."""
    # The next phrase 1.25 beats after the note's end: 0.75 beat of it is used.
    ph = soulx.phrases([n(0, 1, 60), n(2.25, 1, 62)], BPM, 16, beats_per_bar=4)
    assert ph[0]["duration"] == pytest.approx([(1 + 0.75) * 0.5])
    # A long rest: one beat more, no more.
    ph = soulx.phrases([n(0, 1, 60), n(8, 1, 62)], BPM, 16, beats_per_bar=4)
    assert ph[0]["duration"] == pytest.approx([2 * 0.5])
    # A rest that short does not split phrases, and between two words it stays a rest.
    ph = soulx.phrases([n(0, 1, 60), n(1.4, 1, 62)], BPM, 16, beats_per_bar=4)
    assert len(ph) == 1 and ph[0]["phoneme"] == ["en_L-AA1", "<SP>", "en_L-AA1"]
    assert ph[0]["duration"][:2] == pytest.approx([0.5, 0.4 * 0.5])


def test_a_phrase_final_s_or_z_is_sung_as_its_own_short_s():
    """ "walls" (w ao1 l z) ending a phrase: the word without its "z", then SIBILANT_S of "s" at the same pitch, at the
    end of the (extended) note. Inside a phrase, a word keeps its final consonant."""
    notes = [n(0, 1, 60, "walls", ("w", "ao1", "l", "z")), n(1, 1, 62, "is", ("ih1", "z")), n(2, 1, 64, "walls", ("w", "ao1", "l", "z"))]
    ph = soulx.phrases(notes, BPM, 16, beats_per_bar=4)
    assert len(ph) == 1
    p = ph[0]
    assert p["phoneme"] == ["en_W-AO1-L-Z", "en_IH1-Z", "en_W-AO1-L", "en_S"]
    assert p["pitch"] == [60, 62, 64, 64]
    # The last note: one beat into the rest (CODA_BEATS), its last SIBILANT_S the "s".
    assert p["duration"][2] == pytest.approx(2 * 0.5 - soulx.SIBILANT_S)
    assert p["duration"][3] == pytest.approx(soulx.SIBILANT_S)


def test_a_section_ending_in_s_keeps_the_s_clear_of_the_next_sections_first_note():
    """Owner 2026-12-13: "face", the last word of verse2 on beat 62-63 with the chorus's first note on the next
    downbeat, lost its "s": the section's last line keeps SIB_TAIL_S clear before the next section's first note too, as
    before the next line inside a section. A last word without an "s" still sings up to BREATH_BEATS before it."""
    def end(word, phonemes):
        notes = [n(60, 2, 60), n(62, 1, 62, word, phonemes)]
        p = soulx.phrases(notes, BPM, 64, rest_after=0, beats_per_bar=4)[-1]
        return p["start"] + sum(p["duration"])
    room = soulx.BREATH_BEATS * 0.5
    # no coda left: "face" ends where it is written (beat 63), never earlier
    assert end("face", ("f", "ey1", "s")) == pytest.approx(63 * 0.5)
    assert end("day", ("d", "ey1")) == pytest.approx(64 * 0.5 - room)


def test_inside_a_word_every_note_is_sung_up_to_the_next():
    """Marigold Static's chorus rhythm: "Ma-" (1 beat), half a beat of rest, "ri-" (half), "gold" (1): no gap inside
    the word (a syllable that does not end its word is written with a "-")."""
    notes = [n(0, 1, 60, "Ma-", ("m", "aa1")), n(1.5, 0.5, 62, "ri-", ("r", "ih0")), n(2, 1, 64, "gold", ("g", "ow1", "l", "d"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert "<SP>" not in p["phoneme"]
    assert p["duration"][:2] == pytest.approx([1.5 * 0.5, 0.5 * 0.5])


def test_a_held_note_carries_on_its_syllable_without_a_gap():
    """A held note ("-") goes on singing the syllable before it: no rest before it."""
    notes = [n(0, 1, 60, "love", ("l", "ah1", "v")), n(1.5, 1, 62, "-", ("l", "ah1", "v")), n(3, 1, 64, "you", ("y", "uw1"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"][:2] == ["en_L-AH1-V", "en_L-AH1-V"]
    assert p["duration"][0] == pytest.approx(1.5 * 0.5)


def test_between_words_the_written_rests_are_sung():
    """Notes are sung as long as they are written (owner, 2026-11-27: no more lengthening): "two ghosts with" on
    half-beat notes with half-beat rests between the words keeps its rests."""
    notes = [n(0, 0.5, 60, "Two", ("t", "uw1")), n(1, 0.5, 62, "ghosts", ("g", "ow1", "s", "t", "s")), n(2, 0.5, 64, "with", ("w", "ih1", "dh"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"][:4] == ["en_T-UW1", "<SP>", "en_G-OW1-S-T-S", "<SP>"]
    assert p["duration"][:4] == pytest.approx([0.25, 0.25, 0.25, 0.25])


def test_a_word_over_several_notes_is_given_whole_on_each_as_soulx_was_trained():
    """SoulX's own scores (example/audio/en_target.json) put a word's whole phonemes on each of its notes, the first a
    note (type 2), the rest its continuation (type 3): "headphones" on "Head-" and "phones"."""
    notes = [n(0, 0.5, 56, "Head-", ("hh", "eh1")), n(0.5, 0.5, 58, "phones", ("d", "f", "ow2", "n", "z")),
             n(1, 1, 58, "you", ("y", "uw1"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"][:3] == ["en_HH-EH1-D-F-OW2-N-Z", "en_HH-EH1-D-F-OW2-N-Z", "en_Y-UW1"]
    assert p["type"][:3] == [2, 3, 2]


def test_a_word_going_on_at_the_same_pitch_is_one_note():
    """Owner 2026-12-06: "Li-" (a beat) and "ving" on the same pitch came out "living ving" in two takes: SoulX sang the
    whole word on the first note and its end again on the continuation. A word going on at the same pitch is one longer
    note, as a singer holds it."""
    notes = [n(0, 1, 71, "Li-", ("l", "ih1")), n(1, 0.5, 71, "ving", ("v", "ih0", "ng")), n(1.5, 0.5, 68, "In", ("ih0", "n"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"] == ["en_L-IH1-V-IH0-NG", "en_IH0-N"]
    assert p["type"] == [2, 2] and p["pitch"] == [71, 68]
    assert p["duration"][0] == pytest.approx(0.75)
    assert p["text"] == "Living in"


def test_a_held_note_is_its_syllable_continued():
    """A held note ("-") continues its word (type 3), not a new start of it."""
    notes = [n(0, 1, 60, "love", ("l", "ah1", "v")), n(1, 1, 62, "-", ("l", "ah1", "v")), n(2, 1, 64, "you", ("y", "uw1"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"] == ["en_L-AH1-V", "en_L-AH1-V", "en_Y-UW1"]
    assert p["type"] == [2, 3, 2]


def test_a_phrase_final_word_over_two_notes_sings_its_s_after_both():
    notes = [n(0, 0.5, 56, "Head-", ("hh", "eh1")), n(0.5, 0.5, 58, "phones", ("d", "f", "ow2", "n", "z"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"] == ["en_HH-EH1-D-F-OW2-N", "en_HH-EH1-D-F-OW2-N", "en_S"]
    assert p["type"] == [2, 3, 2]


def test_a_section_last_phrase_is_sung_into_the_room_before_the_next_section():
    """Owner, 2026-11-27: "space", the bridge's last note (an eighth on beat 15 of 16), was cut off: the coda stopped at
    the bar line. It now runs into the next section too, up to CODA_BEATS, keeping BREATH_BEATS before the next sung
    note (rest_after: beats from the section end to it; None: nothing sung after)."""
    notes = [n(14, 1, 60), n(15, 0.5, 62)]
    last = lambda rest: soulx.phrases(notes, BPM, 16, rest_after=rest, beats_per_bar=4)[-1]["duration"][-1] / 0.5  # in beats
    assert last(0) == pytest.approx(0.5)     # the next section sings at once: as written
    assert last(0.5) == pytest.approx(1.0)   # the bridge into chorus 3: half a beat more, to the bar line
    assert last(2.0) == pytest.approx(1.5)   # room: a whole beat of coda, half a beat past the bar line
    assert last(None) == pytest.approx(1.5)
    # How far past the section end the singing goes (the take is kept that long).
    assert soulx.tail_beats(notes, 16, 2.0) == pytest.approx(0.5)
    assert soulx.tail_beats(notes, 16, 0.5) == pytest.approx(0.0)
    assert soulx.tail_beats([n(10, 1, 60)], 16, None) == pytest.approx(0.0)  # ends well inside the section


def test_every_phrase_ends_on_a_rest_so_its_last_sound_is_sung(monkeypatch):
    """Owner 2026-11-28: the test line's "voice" was cut off before its "ce". SoulX sings exactly as long as its score:
    every phrase is given render_phrase.RELEASE_ROOM_S of rest after it, and the take keeps the phrase to its last
    note's end plus its stop (render_phrase.END_RAMP_S; the slower singing is off at this tempo)."""
    import numpy as np

    seen = []

    class DP:
        def process(self, meta, audio):
            assert audio is None
            seen.append(meta)
            return meta

    class Model:
        def infer(self, batch, **kw):
            import torch
            d = sum(float(x) for x in batch["target"]["duration"].split())
            return torch.full((int(d * 100),), 0.1)

    singer = object.__new__(soulx.Singer)
    singer.sr, singer.dp, singer.model, singer.prompt = 100, DP(), Model(), None
    singer.scorer = ClearScorer()
    singer.syllables = ClearSyllables()
    singer.config = type("C", (), {"infer": type("I", (), {"n_steps": 1, "cfg": 1})()})()
    monkeypatch.setattr(rp, "line_bpm", lambda beats, bpm: bpm)  # sung at the song's tempo: this test is about the phrase's end
    notes = [n(0, 1, 60), n(1, 1, 62), n(8, 1, 64, "voice", ("v", "oy1", "s"))]
    out, _ = singer.sing(notes, BPM, 4, "test", beats_per_bar=4)
    assert len(seen) == 2
    for meta in seen:
        assert meta["phoneme"].split()[-1] == "<SP>"
        assert float(meta["duration"].split()[-1]) == pytest.approx(rp.RELEASE_ROOM_S)
        assert meta["note_pitch"].split()[-1] == "0" and meta["note_type"].split()[-1] == "1"
    # the second phrase: its breath from 3.75 s, its notes from beat 8 = 4 s; it sounds up to its written end and
    # is silent once its release is over
    last = seen[1]
    written_end = 4.0 - soulx.WARM_UP_S + sum(float(x) for x in last["duration"].split()[:-1])  # SoulX had the 1 s warm-up
    assert np.abs(out[int((written_end - 0.05) * 100)]) > 0
    assert np.all(out[int((written_end + rp.END_RAMP_S + 0.02) * 100):] == 0)


def test_each_phrase_carries_its_lyrics_for_the_word_check():
    """The word check (pipeline.word_check) scores a phrase against its words: syllables joined, held notes and a final
    "s" sung as its own note adding none."""
    notes = [n(0, 0.5, 60, "No-"), n(0.5, 0.5, 62, "bo-"), n(1, 1, 64, "dy"), n(2, 1, 64, "-"), n(3, 1, 65, "knows", ("n", "ow1", "z")),
             n(8, 1, 60, "Count"), n(9, 1, 62, "it")]
    ph = soulx.phrases(notes, BPM, 16, beats_per_bar=4)
    assert [p["text"] for p in ph] == ["Nobody knows", "Count it"]


def test_a_long_note_ending_in_a_stop_breaks_80ms_before_a_vowel_at_the_song_tempo():
    """Owner 2026-12-06 ("all week" lost its k into "And"): a long note whose word ends in k/t/p/b/d/g, straight into
    a word starting with a vowel, ends STOP_BREAK_S early at the song's tempo (A/B: 80 ms best)."""
    notes = [n(0, 3, 60, word="Week", phonemes=("w", "iy1", "k")), n(3, 0.5, 60, word="And", phonemes=("ah0", "n", "d"))]
    p = soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]
    assert p["phoneme"][-3:] == ["en_W-IY1-K", "<SP>", "en_AH0-N-D"]
    assert p["duration"][-3] == pytest.approx(1.5 - soulx.STOP_BREAK_S)
    assert p["duration"][-2] == pytest.approx(soulx.STOP_BREAK_S)
    slow = soulx.phrases(notes, BPM / 2, 16, song_bpm=BPM, beats_per_bar=4)[0]  # laid out at half tempo: the break doubles too
    assert slow["duration"][-2] == pytest.approx(2 * soulx.STOP_BREAK_S)


def test_no_stop_break_on_short_notes_before_consonants_or_inside_a_word():
    short = [n(0, 0.5, 60, word="Week", phonemes=("w", "iy1", "k")), n(0.5, 0.5, 60, word="And", phonemes=("ah0", "n", "d"))]
    cons = [n(0, 3, 60, word="Week", phonemes=("w", "iy1", "k")), n(3, 0.5, 60, word="Long", phonemes=("l", "ao1", "ng"))]
    held = [n(0, 3, 60, word="Week", phonemes=("w", "iy1", "k")), n(3, 1, 60, word="-", phonemes=("w", "iy1", "k"))]
    for notes in (short, cons, held):
        assert "<SP>" not in soulx.phrases(notes, BPM, 16, beats_per_bar=4)[0]["phoneme"][1:]


def test_only_chosen_lines_are_sung_and_kept_lines_are_placed_unchanged(monkeypatch):
    """Line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md): only the lines asked for are sung; every
    other line is its kept recording, added at its start sample as it is, never processed again. Every line comes back
    as its own recording (as placed, after the stretch) with its start sample."""
    import numpy as np

    infers = []

    class DP:
        def process(self, meta, audio):
            return meta

    class Model:
        def infer(self, batch, **kw):
            import torch
            infers.append(batch["target"]["phoneme"])
            d = sum(float(x) for x in batch["target"]["duration"].split())
            return torch.full((int(d * 100),), 0.1)

    singer = object.__new__(soulx.Singer)
    singer.sr, singer.dp, singer.model, singer.prompt = 100, DP(), Model(), None
    singer.scorer = ClearScorer()
    singer.syllables = ClearSyllables()
    singer.config = type("C", (), {"infer": type("I", (), {"n_steps": 1, "cfg": 1})()})()
    monkeypatch.setattr(rp, "line_bpm", lambda beats, bpm: bpm)
    notes = [n(0, 1, 60), n(1, 1, 62), n(8, 1, 64)]  # line 0: beats 0-2; line 1: beat 8 (4 s)
    a0 = np.linspace(-0.5, 0.5, 150, dtype=np.float32)  # 1.5 s, over before line 1 starts
    s0 = 10
    out, lines = singer.sing(notes, BPM, 4, "verse1", None, only={1}, kept={0: (a0, s0)}, beats_per_bar=4)
    assert len(infers) == 1  # line 1 only
    assert np.array_equal(out[s0:s0 + len(a0)], a0)
    assert [x["index"] for x in lines] == [0, 1]
    assert lines[0]["start_sample"] == s0 and np.array_equal(lines[0]["audio"], a0)
    sung = lines[1]
    assert sung["start_sample"] == int(3.75 * 100)  # its breath before beat 8
    assert np.array_equal(out[sung["start_sample"]:sung["start_sample"] + len(sung["audio"])], sung["audio"][: len(out) - sung["start_sample"]])
    # A full sing returns every line too, all sung.
    infers.clear()
    full, every = singer.sing(notes, BPM, 4, "verse1", None, beats_per_bar=4)
    assert len(infers) == 2 and [x["index"] for x in every] == [0, 1]
    rebuilt = np.zeros_like(full)
    for x in every:
        rebuilt[x["start_sample"]:x["start_sample"] + len(x["audio"])] += x["audio"][: len(full) - x["start_sample"]]
    assert np.array_equal(rebuilt, full)


@pytest.mark.parametrize("only, kept, message", [
    ({1}, {}, "line 0 is neither sung nor kept"),
    ({1}, {0: "x", 1: "y"}, "line 1 is both sung and kept"),
    ({2}, None, "line 2"),
    (None, {0: "x"}, "kept lines without lines to sing"),
])
def test_lines_to_sing_and_kept_lines_must_cover_the_section_once(only, kept, message):
    singer = object.__new__(soulx.Singer)
    singer.sr = 100
    import numpy as np
    kept = None if kept is None else {k: (np.zeros(10, np.float32), 0) for k in kept}
    with pytest.raises(ValueError, match=f"verse1: .*{message}"):
        singer.sing([n(0, 1, 60), n(8, 1, 64)], BPM, 4, "verse1", None, only=only, kept=kept, beats_per_bar=4)


def test_a_kept_part_plays_the_old_recording_between_its_cuts_and_the_new_one_elsewhere():
    from pipeline.soulx import splice_part, SPLICE_FADE_S
    sr = 1000
    new = np.full(3000, 1.0, dtype=np.float32)
    new[1400:1600] = 0.0  # the rest between the two lyric lines, silent in both
    old = np.full(2800, 2.0, dtype=np.float32)
    old[1300:1500] = 0.0  # the old recording starts 100 samples later: its rest at the same section samples
    # keep the old first part: from the line start to a cut in the rest (section samples 1400-1600)
    out, i0 = splice_part(new, 0, old, 100, None, (1400, 1600), sr)
    assert i0 == 0 and len(out) == 3000
    assert np.allclose(out[100:1350], 2.0)  # the old part
    assert np.allclose(out[1650:], 1.0)  # the new rest of the line
    assert np.allclose(out[:100], 0.0)  # before the old recording starts: nothing of the new (the kept part runs from the start)
    # keep the old second part instead
    out, _ = splice_part(new, 0, old, 100, (1400, 1600), None, sr)
    assert np.allclose(out[:1350], 1.0) and np.allclose(out[1650:2900], 2.0)
    with pytest.raises(ValueError, match="outside the line"):
        splice_part(new, 0, old, 100, None, (5000, 6000), sr)
    assert SPLICE_FADE_S * sr < 200


def test_a_pickup_before_the_section_starts_the_first_phrase_early():
    # owner 2026-12-13: "If" sung a beat before the chorus, in the chorus's first line
    ph = soulx.phrases([n(-1, 1, 60, "If"), n(0, 2, 62, "I")], BPM, 16, beats_per_bar=4)
    assert len(ph) == 1 and ph[0]["start"] == pytest.approx(-0.5) and ph[0]["pitch"] == [60, 62]
