// A single note (type noteAbsolute) that carries its own "velocity" plays at it, not by its position in the bar
// (piano school: p = 50, f = 100). A note without one keeps the position-based velocity; a note with a velocity
// does not draw from the random stream, so the notes after it are not changed by it.
#include "../src/Tonal.h"

#include <cstdio>

static int failures = 0;
static void expect(bool ok, const char* what, double got) {
    if (!ok) { std::printf("FAIL %s (got %.3f)\n", what, got); ++failures; }
}

int main() {
    using namespace casperaki;
    using nlohmann::json;
    // One 4-beat bar in C: p on the bar's first beat (which position would play loudest), f on beat 2, none on beat 3.
    json noteBars = json::parse(R"([{"notes":{
        "0.0":[{"type":"noteAbsolute","note":"c4","duration":1,"velocity":50}],
        "1.0":[{"type":"noteAbsolute","note":"e4","duration":1,"velocity":100}],
        "2.0":[{"type":"noteAbsolute","note":"g4","duration":1}]}}])");
    json segBars = json::parse(R"([{"chords":["C","C","C","C"]}])");
    Chord key{"C"};
    const Metre common = Metre::parse("4/4");
    std::vector<TimeNote> notes = buildTonalNotes(common, noteBars, segBars, key, 0, false);
    expect(notes.size() == 3, "three notes", (double)notes.size());

    Random rng; rng.setSeed(11);
    Clip clip;
    for (const auto& tn : notes) addNoteToClip(common, clip, tn, vmBeat, &rng);
    expect(clip.notes.size() == 3, "three notes in the clip", (double)clip.notes.size());
    expect(clip.notes[0].vel == 50, "p plays at 50 on the bar's first beat", clip.notes[0].vel);
    expect(clip.notes[1].vel == 100, "f plays at 100", clip.notes[1].vel);
    // The note without a velocity is played by position, with the random draw it would have had.
    Random same; same.setSeed(11);
    expect(clip.notes[2].vel == legacyTonalVelocity(common, 2.0, same), "no velocity: by position", clip.notes[2].vel);

    if (failures == 0) std::printf("fixed_velocity_test: all passed\n");
    return failures == 0 ? 0 : 1;
}
