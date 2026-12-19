// EDM builds (owner 2026-12-05: "our drum fills in EDM are a bit repetitive ... make it more varied/professional"):
//   1. a snare roll's `rise` ramps each hit's velocity from fromVelocity to toVelocity and its pitch from 0 up to
//      `semitones`, linearly from the roll's first hit to its last;
//   2. a roll may say stepsPerBar 192 (48 a beat: triplets);
//   3. a bad rise is refused, naming the field;
//   4. a voice played `semis` up runs faster (+12 = twice the speed);
//   5. drum grids carry accents ('a', full velocity) and ghost notes ('g', soft) beside 'x' (velocity by position).
#include "../src/Resolver.h"
#include "../src/Drums.h"
#include "../src/audio/Sampler.h"
#include "../vendor/json.hpp"

#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

using namespace casperaki;

namespace {
int failures = 0;
void check(bool cond, const std::string& msg) {
    if (!cond) { std::printf("FAIL: %s\n", msg.c_str()); ++failures; }
}

std::string songJson(const std::string& details) {
    return std::string(R"({
  "genre": "edm", "tempo": 120,
  "structure": [{"segment": "drop", "bars": ["C","C","C","C"]}],
  "arrangement": {"drop": {
    "instruments": {"edmSnareDrumRoll__drop": true},
    "transitions": {"edmSnareDrumRoll__drop": {"id": 7, "sequenceStartPosition": 0,
      "sequenceStartPositionOffsetInSeconds": 0, "config": {"details": )") + details + R"(}}}
  }}
})";
}

const std::string kInst = R"({
  "id": 7, "name": "edmSnareDrumRoll__drop", "shortName": "edmSnareRoll",
  "type": "transitionPattern", "lowLevelType": "snareDrumsElectronic",
  "sampleOrVst": "twoSamples", "isSample": true, "isVst": false,
  "samples": [{"note": "C1", "id": 501}, {"note": "G1", "id": 502}]
})";

const StepPattern* rollPattern(const ResolvedEvents& ev) {
    if (ev.tracks.size() != 1 || ev.tracks[0].clips.size() != 1 || ev.tracks[0].clips[0].patterns.size() != 1) return nullptr;
    return &ev.tracks[0].clips[0].patterns[0];
}

bool throwsNaming(const std::string& details, const std::string& word) {
    try { Resolver().resolve(songJson(details), {kInst}); }
    catch (const std::runtime_error& e) { return std::string(e.what()).find(word) != std::string::npos; }
    return false;
}
} // namespace

int main() {
    const Metre common = Metre::parse("4/4");
    // (1) quarters on steps 0, 8, 16, 24 of channel 0 and one hit on channel 1 at step 16: t = 0, 1/3, 2/3, 1.
    {
        const auto ev = Resolver().resolve(songJson(R"({"lengthInBars": 1,
            "rise": {"fromVelocity": 0.4, "toVelocity": 1.0, "semitones": 12},
            "pattern": {"snareDrum1": "x0000000x0000000x0000000x0000000", "snareDrum2": "0000000000000000x000000000000000"}})"), {kInst});
        const StepPattern* p = rollPattern(ev);
        check(p != nullptr, "one roll pattern");
        if (p) {
            std::vector<std::string> got;
            for (const auto& h : p->hits) {
                char b[64]; std::snprintf(b, sizeof b, "%d/%d/%d/%.2f", h.ch, h.step, h.vel, h.semis); got.emplace_back(b);
            }
            const std::vector<std::string> want{"0/0/51/0.00", "0/8/76/4.00", "0/16/102/8.00", "0/24/127/12.00", "1/16/102/8.00"};
            check(got == want, "rise: velocity 51,76,102,127 and pitch 0,4,8,12 by place in the roll");
        }
        const auto plain = Resolver().resolve(songJson(R"({"lengthInBars": 1, "pattern": {"snareDrum1": "x0000000x0000000x0000000x0000000"}})"), {kInst});
        const StepPattern* q = rollPattern(plain);
        check(q && q->hits.size() == 4 && q->hits[3].vel == 127 && q->hits[3].semis == 0.0f && q->hits[0].vel == 127,
              "no rise: every hit 127, no pitch (the legacy roll, unchanged)");
    }
    // (2) the triplet grid: 192 steps a bar.
    {
        std::string grid(192, '0');
        for (int s = 0; s < 192; s += 16) grid[(size_t)s] = 'x';  // 8th-note triplets
        const auto ev = Resolver().resolve(songJson(R"({"lengthInBars": 1, "stepsPerBar": 192, "pattern": {"snareDrum1": ")" + grid + R"("}})"), {kInst});
        const StepPattern* p = rollPattern(ev);
        check(p && p->numSteps == 192 && p->hits.size() == 12 && p->hits[1].step == 16, "192 steps a bar, 12 triplet hits");
        check(throwsNaming(R"({"lengthInBars": 1, "stepsPerBar": 96, "pattern": {"snareDrum1": "x"}})", "stepsPerBar"), "stepsPerBar 96 refused");
    }
    // (3) a bad rise.
    check(throwsNaming(R"({"lengthInBars": 1, "rise": {"fromVelocity": 0.4, "toVelocity": 1.2, "semitones": 0}, "pattern": {"snareDrum1": "x0000000000000000000000000000000"}})", "toVelocity"),
          "toVelocity over 1 refused");
    check(throwsNaming(R"({"lengthInBars": 1, "rise": {"fromVelocity": 0.4, "toVelocity": 1}, "pattern": {"snareDrum1": "x0000000000000000000000000000000"}})", "semitones"),
          "rise without semitones refused");
    // (4) pitch: +12 semitones plays twice as fast.
    {
        auto d = std::make_shared<SampleData>();
        d->audio.setSize(1, 1000 + 8192); d->frames = 1000; d->sampleRate = 44100;
        SampledNote a, b;
        a.init(60, 60, 1.0f, d, 44100, 0, 1000, 0.0f, 0.0f, true);
        b.init(60, 60, 1.0f, d, 44100, 0, 1000, 0.0f, 0.0f, true, 12.0f);
        check(std::fabs(b.ratio() - 2.0 * a.ratio()) < 1e-9, "+12 semitones = twice the playback ratio");
    }
    // (5) accents and ghost notes in drum grids.
    check(retainStepChars("x0-ag X|G") == "x0-agxg", "grid keeps a and g (lower-cased)");
    check(drumHitVelocity(common, 'a', 2, 32, false) == 127, "an accent plays full");
    check(drumHitVelocity(common, 'g', 0, 32, false) == (int)std::lround(127.0 * 25 / 100.0), "a ghost note plays soft, even on the beat");
    check(drumHitVelocity(common, 'x', 8, 32, false) == legacyDrumVelocity(common, 8, false), "x keeps the velocity by position");

    if (failures == 0) std::printf("build_roll_test: OK\n");
    return failures == 0 ? 0 : 1;
}
