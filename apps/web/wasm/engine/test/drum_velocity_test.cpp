// Drum hit velocity by position in the bar, as the legacy app played it (casperaki2-engine-js
// api/v1.0/services/tracks/drumTrack.js:183-210; owner 2026-11-28 "change the engine to match legacy behavior").
// On the 32-steps-a-bar grid: the bar's first step, the middle of the bar, the other beats, and every step between
// beats; hip-hop (Urban) 100/90/80/70, every other style 100/87/75/50. The strongest hit keeps the engine's 127.
#include "../src/Drums.h"

#include <cstdio>

static int failures = 0;
static void expectEq(int got, int want, const char* what) {
    if (got != want) { std::printf("FAIL %s: got %d, want %d\n", what, got, want); ++failures; }
}
static int scaled(int legacy) { return (int)std::lround(127.0 * legacy / 100.0); }

int main() {
    const casperaki::Metre common = casperaki::Metre::parse("4/4");
    using casperaki::legacyDrumVelocity;
    expectEq(legacyDrumVelocity(common, 0, false), 127, "bar start");
    expectEq(legacyDrumVelocity(common, 32, false), 127, "next bar start");
    expectEq(legacyDrumVelocity(common, 16, false), scaled(87), "middle of the bar");
    expectEq(legacyDrumVelocity(common, 8, false), scaled(75), "beat 2");
    expectEq(legacyDrumVelocity(common, 24, false), scaled(75), "beat 4");
    expectEq(legacyDrumVelocity(common, 4, false), scaled(50), "an 8th off the beat");
    expectEq(legacyDrumVelocity(common, 2, false), scaled(50), "a 16th off the beat");
    expectEq(legacyDrumVelocity(common, 16, true), scaled(90), "hip-hop middle of the bar");
    expectEq(legacyDrumVelocity(common, 8, true), scaled(80), "hip-hop beat 2");
    expectEq(legacyDrumVelocity(common, 6, true), scaled(70), "hip-hop between beats");

    // The fine grid (192 steps a bar, owner 2026-12-02): a step on a 32nd keeps that 32nd's velocity, a step between
    // 32nds (a triplet or a 64th) plays as a step between the beats.
    using casperaki::drumVelocity;
    expectEq(drumVelocity(common, 0, 32, false), 127, "32-step grid unchanged");
    expectEq(drumVelocity(common, 8, 32, false), scaled(75), "32-step grid beat 2");
    expectEq(drumVelocity(common, 0, 192, false), 127, "fine bar start");
    expectEq(drumVelocity(common, 96, 192, false), scaled(87), "fine middle of the bar");
    expectEq(drumVelocity(common, 48, 192, false), scaled(75), "fine beat 2");
    expectEq(drumVelocity(common, 192 + 48, 192, false), scaled(75), "fine bar 2 beat 2");
    expectEq(drumVelocity(common, 4, 192, false), scaled(50), "fine 32nd triplet");
    expectEq(drumVelocity(common, 3, 192, false), scaled(50), "fine 64th");
    expectEq(drumVelocity(common, 4, 192, true), scaled(70), "fine hip-hop triplet");

    using casperaki::drumPatternBarsCount;
    using casperaki::drumPatternStepsPerBar;
    const auto j = casperaki::json::parse(R"({"pattern":{"hiHatClosed1":")" + std::string(384, '0') + R"("},"stepsPerBar":192})");
    expectEq(drumPatternStepsPerBar(common, j), 192, "stepsPerBar read");
    expectEq(drumPatternBarsCount(common, j), 2, "fine pattern bars");
    const auto legacy = casperaki::json::parse(R"({"pattern":{"hiHatClosed1":")" + std::string(64, '0') + R"("}})");
    expectEq(drumPatternStepsPerBar(common, legacy), 32, "default 32 steps");
    expectEq(drumPatternBarsCount(common, legacy), 2, "legacy pattern bars");
    bool threw = false;
    try { drumPatternStepsPerBar(common, casperaki::json::parse(R"({"stepsPerBar":96})")); } catch (const std::runtime_error&) { threw = true; }
    expectEq(threw ? 1 : 0, 1, "an unknown stepsPerBar is refused");

    if (failures == 0) std::printf("drum_velocity_test: all passed\n");
    return failures == 0 ? 0 : 1;
}
