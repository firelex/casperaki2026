// 3/4 and 6/8 in the engine (task 12 of docs/superpowers/plans/2026-12-19-three-four-six-eight): song.json's
// timeSignature sets the bar (3 beats in 3/4 and 6/8, 4 without it), a bar's chords are one a pulse (3/4: a beat,
// 6/8: a dotted quarter), notes and strums land on 3-beat bars, the velocities follow the metre's strong beats, drum
// grids are 24 (legacy) or 144 (fine) steps a bar, and a loop (a 4/4 recording) in a 3/4 song is refused.
#include "../src/Resolver.h"
#include "../src/audio/Mixer.h"
#include "../vendor/json.hpp"

#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

using namespace casperaki;
using nlohmann::json;

namespace {
int failures = 0;
void check(bool ok, const std::string& what) {
    if (!ok) { std::printf("FAIL %s\n", what.c_str()); ++failures; }
}
bool near(double a, double b, double eps = 1e-9) { return std::fabs(a - b) < eps; }
bool throwsWith(const std::function<void()>& f, const std::string& part) {
    try { f(); } catch (const std::exception& e) { return std::string(e.what()).find(part) != std::string::npos; }
    return false;
}
std::string rootOf(Chord c) { return MNote(c.getRootNote()).toString(false); }

const Metre common = Metre::parse("4/4");
const Metre waltz = Metre::parse("3/4");
const Metre jig = Metre::parse("6/8");

// The mean velocity of `n` draws at `beat`, on the 0..1 legacy scale (before the 0.9/0.8 scaling).
double meanTonal(const Metre& m, double beat) {
    Random rng; rng.setSeed(Random::seedFromString("metre tonal velocity"));
    double sum = 0; const int n = 4000;
    for (int i = 0; i < n; ++i) sum += legacyTonalVelocity(m, beat, rng);
    return sum / n / 127.0 / (0.9 / 0.8);
}
int scaled(int legacy) { return (int)std::lround(127.0 * legacy / 100.0); }

const Track* trackNamed(const ResolvedEvents& ev, const std::string& name) {
    for (const auto& t : ev.tracks) if (t.name == name) return &t;
    return nullptr;
}
} // namespace

int main() {
    // (1) metres
    check(waltz.beatsPerBar == 3 && waltz.pulsesPerBar == 3 && waltz.beatsPerPulse == 1, "3/4: 3 beats, 3 pulses");
    check(jig.beatsPerBar == 3 && jig.pulsesPerBar == 2 && jig.beatsPerPulse == 1.5, "6/8: 3 beats, 2 dotted-quarter pulses");
    check(common.beatsPerBar == 4 && common.pulsesPerBar == 4, "4/4: 4 beats");
    check(throwsWith([] { Metre::parse("5/4"); }, "unknown time signature \"5/4\""), "5/4 is refused");

    // (2) chord lookup: the waltz at beats 2.9 / 3.0 gives bar 1's chord 3 / bar 2's chord 1; the jig at 1.4 / 1.5
    // gives chord 1 / chord 2.
    {
        const json waltzBars = json::parse(R"([{"chords":["C","F","G"]},{"chords":["A","D","E"]}])");
        check(rootOf(getChordAtTime(waltz, waltzBars, 0, 2.9)) == "G", "waltz 2.9 is bar 1 chord 3");
        check(rootOf(getChordAtTime(waltz, waltzBars, 0, 3.0)) == "A", "waltz 3.0 is bar 2 chord 1");
        check(rootOf(getChordAtTime(waltz, waltzBars, 0, 1.0)) == "F", "waltz beat 1 is chord 2");
        check(getChordAtTime(waltz, waltzBars, 0, 6.0).getType() == Chord::invalidChord, "waltz past the section: none");
        const json jigBars = json::parse(R"([{"chords":["C","G"]},{"chords":["F","D"]}])");
        check(rootOf(getChordAtTime(jig, jigBars, 0, 1.4)) == "C", "jig 1.4 is chord 1");
        check(rootOf(getChordAtTime(jig, jigBars, 0, 1.5)) == "G", "jig 1.5 is chord 2");
        check(rootOf(getChordAtTime(jig, jigBars, 0, 2.9)) == "G", "jig 2.9 is chord 2");
        check(rootOf(getChordAtTime(jig, jigBars, 0, 3.0)) == "F", "jig 3.0 is bar 2 chord 1");
        check(rootOf(getChordAtTime(jig, jigBars, 0, 4.5)) == "D", "jig 4.5 is bar 2 chord 2");
        // A pickup (a note before beat 0 of the bar) reads the bar's first chord, as common time's trunc does.
        check(rootOf(getChordAtTime(waltz, waltzBars, 0, -0.5)) == "C", "a 3/4 pickup at -0.5 reads chord 1");
        check(rootOf(getChordAtTime(jig, jigBars, 0, -0.25)) == "C", "a 6/8 pickup at -0.25 reads chord 1");
        // A time that rounds onto the bar end names a pulse past the bar's chords: an error, not a read out of range.
        check(throwsWith([&] { getChordAtTime(waltz, waltzBars, 0, 3.0 - 1e-10); }, "no chord for pulse 4"),
              "a pulse past the 3/4 bar's chords is refused");
        const json fourChords = json::parse(R"([{"chords":["C","C","G","G"]}])");
        check(throwsWith([&] { getChordAtTime(waltz, fourChords, 0, 0.0); }, "a 3/4 bar needs 3 chords"), "a waltz bar of 4 chords is refused");
        check(rootOf(getChordAtTime(common, fourChords, 0, 2.0)) == "G", "4/4 unchanged");
    }

    // (3) a tonal note in bar 3 of the waltz starts at beat 6 + its offset; a 6/8 note held over the bar's second
    // pulse breaks at beat 1.5 onto the second chord.
    {
        const json noteBars = json::parse(R"([{"notes":{"0.5":[{"type":"noteAbsolute","note":"c4","duration":0.5}]}}])");
        const json segBars = json::parse(R"([{"chords":["C","C","C"]},{"chords":["C","C","C"]},{"chords":["C","C","C"]}])");
        Chord key{"C"};
        const auto notes = buildTonalNotes(waltz, noteBars, segBars, key, 0, false);
        check(notes.size() == 3, "one note a bar over 3 bars");
        if (notes.size() == 3) {
            check(near(notes[0].start, 0.5) && near(notes[1].start, 3.5) && near(notes[2].start, 6.5),
                  "waltz notes at 0.5, 3.5, 6.5 (bar 3 = beat 6 + 0.5)");
        }
        const json held = json::parse(R"([{"notes":{"0.0":[{"type":"note","note":"c4","duration":3}]}}])");
        const json jigBars = json::parse(R"([{"chords":["C","G"]}])");
        const auto broken = buildTonalNotes(jig, held, jigBars, key, 0, false);
        check(broken.size() == 2, "the held 6/8 note breaks once");
        if (broken.size() == 2) {
            check(near(broken[0].start, 0) && near(broken[0].duration, 1.5) && broken[0].note.midiNote == 60, "C for the first dotted quarter");
            check(near(broken[1].start, 1.5) && near(broken[1].duration, 1.5) && broken[1].note.midiNote == 55, "G (the nearest G, G3) from beat 1.5");
        }
        const json arp = json::parse(R"([{"notes":{"0":[{"type":"EDMArpeggiator","arpeggioRhythm":"eighthNotes","arpeggioType":"up","numberOfOctaves":2,"noteDuration":0.25}]}}])");
        check(throwsWith([&] { buildTonalNotes(waltz, arp, segBars, key, 0, false); }, "common-time bars, this song is in 3/4"),
              "an EDM arpeggio in a waltz is refused");
        // a strum in bar 2 of a waltz: written at beat 3 + its place
        const json strumBars = json::parse(R"([{"notes":{"1.0":[{"type":"virtualGuitarist","event":"chordShortStrumDown","duration":0.25}]}}])");
        const auto g = buildGuitarSegment(waltz, strumBars, json::parse(R"([{"chords":["C","C","C"]},{"chords":["G","A","D"]}])"), key, 0, false, 110.0, false);
        check(g.timeStrums.size() == 2 && near(g.timeStrums[1].gridBeat, 4.0), "waltz strum in bar 2 written at beat 4");
        if (g.timeStrums.size() == 2) check(rootOf(g.timeStrums[1].chord) == "A", "the strum takes its pulse's chord");
    }

    // (4) tonal velocity: 3/4 beat 0 -> 0.8, beats 1, 2 -> 0.6; 6/8 beat 0 -> 0.8, 1.5 -> 0.7, 0.5, 1, 2, 2.5 -> 0.6;
    // every other position the off-beat 0.5; 4/4 unchanged (0.8, 0.7 at beat 2, 0.6, 0.5).
    {
        struct Case { const Metre* m; double beat; double want; const char* what; } cases[] = {
            {&waltz, 0, 0.8, "3/4 beat 0"}, {&waltz, 1, 0.6, "3/4 beat 1"}, {&waltz, 2, 0.6, "3/4 beat 2 (no middle accent)"},
            {&waltz, 3, 0.8, "3/4 next bar"}, {&waltz, 6, 0.8, "3/4 bar 3"}, {&waltz, 0.5, 0.5, "3/4 off-beat"}, {&waltz, 2.5, 0.5, "3/4 off-beat 2.5"},
            {&jig, 0, 0.8, "6/8 beat 0"}, {&jig, 1.5, 0.7, "6/8 beat 1.5"}, {&jig, 0.5, 0.6, "6/8 eighth 2"},
            {&jig, 1, 0.6, "6/8 eighth 3"}, {&jig, 2, 0.6, "6/8 eighth 5"}, {&jig, 2.5, 0.6, "6/8 eighth 6"},
            {&jig, 3, 0.8, "6/8 next bar"}, {&jig, 4.5, 0.7, "6/8 bar 2 beat 1.5"}, {&jig, 0.25, 0.5, "6/8 a 16th"}, {&jig, 1.75, 0.5, "6/8 a 16th after 1.5"},
            {&common, 0, 0.8, "4/4 beat 0"}, {&common, 2, 0.7, "4/4 beat 2"}, {&common, 3, 0.6, "4/4 beat 3"}, {&common, 0.5, 0.5, "4/4 off-beat"},
        };
        for (const auto& c : cases) {
            const double got = meanTonal(*c.m, c.beat);
            check(std::fabs(got - c.want) < 0.01, std::string("tonal velocity ") + c.what + " = " + std::to_string(got));
        }
    }

    // (5) drum velocity: 4/4 unchanged (step 16 the middle); 3/4 no middle accent, every 8th step a beat; 6/8 the
    // middle accent at step 12, the other eighths (every 4th step) as beats.
    {
        check(legacyDrumVelocity(waltz, 0, false) == 127, "3/4 bar start");
        check(legacyDrumVelocity(waltz, 24, false) == 127, "3/4 next bar start is step 24");
        check(legacyDrumVelocity(waltz, 8, false) == scaled(75), "3/4 beat 1");
        check(legacyDrumVelocity(waltz, 16, false) == scaled(75), "3/4 beat 2: a beat, not a middle accent");
        check(legacyDrumVelocity(waltz, 12, false) == scaled(50), "3/4 step 12 is between beats");
        check(legacyDrumVelocity(waltz, 4, true) == scaled(70), "3/4 hip-hop between beats");
        check(legacyDrumVelocity(jig, 0, false) == 127, "6/8 bar start");
        check(legacyDrumVelocity(jig, 12, false) == scaled(87), "6/8 middle accent at step 12");
        check(legacyDrumVelocity(jig, 12, true) == scaled(90), "6/8 hip-hop middle accent");
        check(legacyDrumVelocity(jig, 4, false) == scaled(75), "6/8 eighth 2");
        check(legacyDrumVelocity(jig, 8, false) == scaled(75), "6/8 eighth 3");
        check(legacyDrumVelocity(jig, 16, false) == scaled(75), "6/8 eighth 5");
        check(legacyDrumVelocity(jig, 20, false) == scaled(75), "6/8 eighth 6");
        check(legacyDrumVelocity(jig, 2, false) == scaled(50), "6/8 a 16th");
        check(legacyDrumVelocity(jig, 24 + 12, false) == scaled(87), "6/8 bar 2 middle");
        check(legacyDrumVelocity(common, 16, false) == scaled(87) && legacyDrumVelocity(common, 12, false) == scaled(50),
              "4/4 middle at 16 as before");
        // the fine grid, 48 a beat: 144 a bar in 3/4 and 6/8
        check(drumVelocity(jig, 72, 144, false) == scaled(87), "6/8 fine middle (step 72 of 144)");
        check(drumVelocity(waltz, 96, 144, false) == scaled(75), "3/4 fine beat 2 (step 96)");
        check(drumVelocity(waltz, 16, 144, false) == scaled(50), "3/4 fine triplet");
        check(drumVelocity(waltz, 144, 144, false) == 127, "3/4 fine next bar");
        // steps a bar: 24 / 144 in 3/4 and 6/8, 32 / 192 in 4/4; the legacy grid by default
        const json fine = json::parse(R"({"pattern":{"hiHatClosed1":")" + std::string(288, '0') + R"("},"stepsPerBar":144})");
        const json legacy = json::parse(R"({"pattern":{"hiHatClosed1":")" + std::string(48, '0') + R"("}})");
        check(drumPatternStepsPerBar(waltz, fine) == 144 && drumPatternBarsCount(waltz, fine) == 2, "3/4 fine pattern: 144, 2 bars");
        check(drumPatternStepsPerBar(jig, legacy) == 24 && drumPatternBarsCount(jig, legacy) == 2, "6/8 default legacy grid: 24, 2 bars");
        check(drumPatternStepsPerBar(common, legacy) == 32, "4/4 default 32");
        check(throwsWith([] { drumPatternStepsPerBar(waltz, json::parse(R"({"stepsPerBar":32})")); }, "in 3/4 must be 24 or 144, got 32"),
              "a 3/4 pattern of 32 steps is refused");
        check(throwsWith([] { drumPatternStepsPerBar(common, json::parse(R"({"stepsPerBar":24})")); }, "in 4/4 must be 32 or 192, got 24"),
              "a 4/4 pattern of 24 steps is refused");
    }

    // (6) a whole 3/4 song through the Resolver: 3 bars at 96 bpm last 3 x 3 x 0.625 s; the keys play on 3-beat bars;
    // the drums grid is 24 steps a bar with a fill on the legacy grid; a snare roll on the default 24 grid.
    {
        const std::string fillGrid = "x00000000000000000000000";
        json song = json::parse(R"({
          "tempo": 96, "timeSignature": "3/4", "genre": "ballad", "key": "C",
          "structure": [{"segment":"verse","bars":[{"chords":["C","F","G"]},{"chords":["C","F","G"]},{"chords":["C","F","G"]}]}],
          "patterns": [{"pattern": [
            {"instrumentId": 1, "bars": [{"notes": {"1.0": [{"type":"noteAbsolute","note":"c4","duration":0.5,"velocity":80}]}}]},
            {"instrumentId": 2, "bars": []}
          ]}],
          "arrangement": {"verse": {
            "overrides": {"Drums": {"type":"brainRoundtrip","reset":true,"stepsPerBar":24,
                                     "pattern":{"bassDrum1":"x00000000000x00000000000x00000000000x00000000000x00000000000x00000000000"}}},
            "fills": {"Drums": {"patterns": {"patternEndOfSegment": {"snareDrum1": "FILL"}}}},
            "transitions": {"roll": {"id": 7, "sequenceStartPosition": 48, "sequenceStartPositionOffsetInSeconds": 0,
                                     "config": {"details": {"lengthInBars": 1, "pattern": {"snareDrum1": "xxxxxxxxxxxxxxxxxxxxxxxx"}}}}}
          }}
        })");
        song["arrangement"]["verse"]["fills"]["Drums"]["patterns"]["patternEndOfSegment"]["snareDrum1"] = fillGrid;
        const std::vector<std::string> insts = {
            R"({"id":1,"name":"Piano","type":"keys","lowLevelType":"keysAcousticPiano"})",
            R"({"id":2,"name":"Drums","type":"drums","ids":{"bassDrum1":1,"snareDrum1":2},
                "subInstruments":{"bassDrum1":{"instrumentGroup":"kickDrums"},"snareDrum1":{"instrumentGroup":"snareDrumsClapSnap"}}})",
            R"({"id":7,"name":"Roll","type":"transitionPattern","samples":[{"note":"C1"}]})",
        };
        Resolver r;
        const ResolvedEvents ev = r.resolve(song.dump(), insts);
        const double spb = 60.0 / 96.0;
        check(near(ev.lengthSec, 9 * spb), "3 bars of 3 beats: " + std::to_string(ev.lengthSec));
        check(ev.beatsPerBar == 3, "the IR carries 3 beats a bar");
        const Track* piano = trackNamed(ev, "Piano");
        check(piano && piano->clips.size() == 1, "one piano clip");
        if (piano && piano->clips.size() == 1) {
            const Clip& c = piano->clips[0];
            check(near(c.endSec - c.startSec, 9 * spb), "the piano clip spans the 9 beats");
            check(c.notes.size() == 3, "a note a bar");
            for (size_t i = 0; i < c.notes.size(); ++i)
                check(std::fabs(c.notes[i].startBeat - (3.0 * i + 1.0)) < 0.02 && c.notes[i].vel == 80,
                      "piano note " + std::to_string(i) + " at beat " + std::to_string(3 * i + 1) + ", got " + std::to_string(c.notes[i].startBeat));
        }
        const Track* kicks = trackNamed(ev, "Drums-kicks");
        check(kicks && kicks->clips.size() == 1 && kicks->clips[0].patterns[0].numSteps == 72, "the kicks: 3 bars of 24 steps");
        if (kicks && kicks->clips.size() == 1) {
            std::vector<int> steps;
            for (const auto& h : kicks->clips[0].patterns[0].hits) steps.push_back(h.step);
            check(steps == std::vector<int>({0, 12, 24, 36, 48, 60}), "kicks on 0 and 12 of every bar");
            for (const auto& h : kicks->clips[0].patterns[0].hits)
                check(h.vel == (h.step % 24 == 0 ? 127 : scaled(50)), "3/4 kick velocity at " + std::to_string(h.step));
        }
        const Track* snares = trackNamed(ev, "Drums-snares");
        check(snares && snares->clips.size() == 1 && snares->clips[0].patterns[0].hits.size() == 1 &&
              snares->clips[0].patterns[0].hits[0].step == 48, "the end fill (24 steps, no stepsPerBar) plays in the last bar, step 48");
        const Track* roll = trackNamed(ev, "Roll");
        check(roll && roll->clips.size() == 1, "one roll clip");
        if (roll && roll->clips.size() == 1) {
            const Clip& c = roll->clips[0];
            check(near(c.startSec, 6 * spb) && near(c.endSec - c.startSec, 3 * spb), "the roll: from beat 6 (48 units), one 3-beat bar");
            check(c.patterns[0].numSteps == 24 && c.patterns[0].hits.size() == 24, "the roll: 24 steps a bar");
        }

        // a 32-step grid in a 3/4 song is refused, naming the metre
        json bad = song;
        bad["arrangement"]["verse"]["overrides"]["Drums"]["stepsPerBar"] = 32;
        check(throwsWith([&] { Resolver r2; r2.resolve(bad.dump(), insts); }, "in 3/4 must be 24 or 144, got 32"), "3/4 drums of 32 steps refused");
        json badRoll = song;
        badRoll["arrangement"]["verse"]["transitions"]["roll"]["config"]["details"]["stepsPerBar"] = 192;
        check(throwsWith([&] { Resolver r2; r2.resolve(badRoll.dump(), insts); }, "`stepsPerBar` in 3/4 must be 24 or 144"), "3/4 roll of 192 refused");
        json unknown = song; unknown["timeSignature"] = "12/8";
        check(throwsWith([&] { Resolver r2; r2.resolve(unknown.dump(), insts); }, "unknown time signature \"12/8\""), "12/8 refused");
        json none = song; none.erase("timeSignature");
        none["arrangement"]["verse"]["overrides"]["Drums"].erase("stepsPerBar");
        { Resolver r2; const auto ev4 = r2.resolve(none.dump(), insts); check(ev4.beatsPerBar == 4 && near(ev4.lengthSec, 12 * spb), "no timeSignature: 4/4"); }
    }

    // (7) a loop (a 4/4 recording) in a 3/4 song is refused by the mixer; a 4/4 song plays it.
    {
        auto pcm = [] {
            auto d = std::make_shared<SampleData>();
            d->sampleRate = 44100; d->frames = 44100 * 4;
            d->audio.setSize(1, (int)d->frames + 8192);
            return d;
        };
        auto stubPcm = [] { auto d = std::make_shared<SampleData>(); d->audio.setSize(1, 8192 + 100); d->frames = 100; return d; };
        StubSamples stubs{stubPcm(), stubPcm(), stubPcm(), stubPcm(), stubPcm()};
        auto build = [&](double beatsPerBar) {
            ResolvedEvents ev;
            ev.secPerBeat = 0.5; ev.lengthSec = 6; ev.beatsPerBar = beatsPerBar;
            Track t; t.name = "Loop";
            Clip c; c.name = "verse"; c.type = "wave"; c.startSec = 0; c.endSec = 6; c.source = "playsample-9.ogg"; c.loop = true;
            t.clips.push_back(c);
            ev.tracks.push_back(t);
            Mixer m(44100.0, 128, 0.5, stubs);
            m.setSample("playsample-9.ogg", pcm());
            m.build(ev, {});
        };
        check(throwsWith([&] { build(3); }, "loops are common-time recordings"), "a loop in a 3/4 song throws");
        bool ok = true;
        try { build(4); } catch (const std::exception& e) { ok = false; std::printf("4/4 loop threw: %s\n", e.what()); }
        check(ok, "a loop in a 4/4 song builds");
    }

    if (failures == 0) std::printf("metre_test: all passed\n");
    return failures == 0 ? 0 : 1;
}
