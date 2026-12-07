// A recording that sounds only over part of the keyboard (inst "playableRange", from the sound library's
// multisampleMetadata.json): every note outside it moves by whole octaves into it; without a range nothing moves.
#include "../src/Tonal.h"

#include <cstdio>

static int failures = 0;
static void expect(bool ok, const char* what, int got) {
    if (!ok) { std::printf("FAIL %s (got %d)\n", what, got); ++failures; }
}

int main() {
    using namespace casperaki;
    using nlohmann::json;
    auto notesAt = [](std::initializer_list<int> midi) {
        std::vector<TimeNote> v;
        for (int m : midi) { TimeNote tn; tn.note = MNote{m}; v.push_back(tn); }
        return v;
    };

    // Double basses recorded c2..f#3 (MIDI 36..54): a stab's violin notes come down into the range.
    json basses = json::parse(R"({"playableRange":{"lowestNote":"c2","highestNote":"f#3"}})");
    auto b = notesAt({38, 50, 58, 66, 74});
    foldIntoPlayableRange(b, basses);
    expect(b[0].note.midiNote == 38, "D2 stays", b[0].note.midiNote);
    expect(b[1].note.midiNote == 50, "D3 stays", b[1].note.midiNote);
    expect(b[2].note.midiNote == 46, "A#3 (two past f#3 + 2) moves down an octave", b[2].note.midiNote);
    expect(b[3].note.midiNote == 54, "F#4 moves down an octave to F#3", b[3].note.midiNote);
    expect(b[4].note.midiNote == 50, "D5 moves down two octaves", b[4].note.midiNote);

    // Violins recorded a3..c6 (MIDI 57..84): a bass note comes up; up to two semitones past an end stays (stretched).
    json violins = json::parse(R"({"playableRange":{"lowestNote":"a3","highestNote":"c6"}})");
    auto v = notesAt({38, 55, 86, 87});
    foldIntoPlayableRange(v, violins);
    expect(v[0].note.midiNote == 62, "D2 moves up two octaves to D4", v[0].note.midiNote);
    expect(v[1].note.midiNote == 55, "G3 (two below a3) stays", v[1].note.midiNote);
    expect(v[2].note.midiNote == 86, "D6 (two above c6) stays", v[2].note.midiNote);
    expect(v[3].note.midiNote == 75, "D#6 moves down an octave", v[3].note.midiNote);

    // No range: nothing moves.
    auto n = notesAt({20, 110});
    foldIntoPlayableRange(n, json::object());
    expect(n[0].note.midiNote == 20 && n[1].note.midiNote == 110, "no range: notes unchanged", n[0].note.midiNote);

    // A range narrower than an octave cannot take every note: it is an error, not a guess.
    bool threw = false;
    try { auto x = notesAt({60}); foldIntoPlayableRange(x, json::parse(R"({"playableRange":{"lowestNote":"c4","highestNote":"d4"}})")); }
    catch (const std::runtime_error&) { threw = true; }
    expect(threw, "a range under an octave throws", threw);

    if (failures == 0) std::printf("playable_range_test: all passed\n");
    return failures == 0 ? 0 : 1;
}
