// Drum step-lane resolution — re-implements casperaki_engine's Drums
// (instruments/Drums.h) drum-grid expansion. Port order = PORTING-MAP.md step 2.
//
// A drum instrument resolves to four step tracks ("<name>-kicks/-snares/-toms/
// -rest"). Each sub-instrument's pattern string ("x0--0x..", 8 steps a beat after
// retainCharacters("0x-")) is tiled across the segment's bars and routed to one
// of the four step clips by its instrumentGroup (Drums.h:225-240). Velocity is
// by the hit's place in the bar, as the legacy app played it (legacyDrumVelocity below) — no RNG — so step hits
// assert exact.
//
// Two faithfulness notes carried from the original:
//   - Pattern application is setNote semantics: 'x' sets a hit, '0' CLEARS one.
//     Fills overlay the base pattern and can clear base hits on the same channel
//     (the fixtures' fills touch bassDrum1/snareDrum1), so hits are accumulated
//     into a (channel,step) map that 'x' writes and '0' erases — last write wins
//     across base-then-fills, exactly like te::StepClip::Pattern::setNote.
//   - The per-segment override pattern is IGNORED unless override.reset==true;
//     otherwise the BASE pattern is applied, optionally group-filtered by
//     override.type (Drums.h createSegmentClip:329-342). The 8-genre fixtures
//     all use type "brainRoundtrip" (-> OverrideType::all, no filter) with
//     reset:false, so the base pattern drives every segment.
#pragma once

#include "ResolvedEvents.h"
#include "Metre.h"
#include "Tonal.h"            // asStr
#include "../vendor/json.hpp"

#include <cctype>
#include <cmath>
#include <stdexcept>
#include <string>

namespace casperaki {

using nlohmann::json;

// Drums.h:225-240 — sub-instrument instrumentGroup -> output step track.
enum DrumGroup { dgKicks = 0, dgSnares = 1, dgToms = 2, dgRest = 3 };
inline DrumGroup drumGroupFor(const std::string& instrumentGroup) {
    if (instrumentGroup == "kickDrums")          return dgKicks;
    if (instrumentGroup == "snareDrumsClapSnap") return dgSnares;
    if (instrumentGroup == "toms")               return dgToms;
    return dgRest;
}

// Drums.h:15-37 — override type, selects which sub-instruments a base pattern
// applies to. Unknown strings (e.g. "brainRoundtrip") map to `all`.
enum DrumOverrideType {
    doAll, doBassDrumOnly, doNoBassDrum, doBassDrumAndSnareDrumOnly, doHiHatOnly,
    doBassDrumAndHiHatOnly, doBassDrumSnareDrumAndHiHatOnly, doPercussionOnly, doNoPercussion
};
inline DrumOverrideType drumOverrideTypeFromString(const std::string& s) {
    if (s == "bassDrumOnly")                  return doBassDrumOnly;
    if (s == "noBassDrum")                    return doNoBassDrum;
    if (s == "bassDrumAndSnareDrumOnly")      return doBassDrumAndSnareDrumOnly;
    if (s == "hiHatOnly")                     return doHiHatOnly;
    if (s == "percussionOnly")                return doPercussionOnly;
    if (s == "noPercussion")                  return doNoPercussion;
    if (s == "bassDrumAndHiHatOnly")          return doBassDrumAndHiHatOnly;
    if (s == "bassDrumSnareDrumAndHiHatOnly") return doBassDrumSnareDrumAndHiHatOnly;
    return doAll;
}

// Drums.h:165-219 — the override-type group filter, by sub-instrument name.
inline bool drumOverridePasses(DrumOverrideType t, const std::string& name) {
    auto starts = [&](const char* p) { return name.rfind(p, 0) == 0; };
    auto isBass  = [&] { return starts("bassDrum"); };
    auto isHiHat = [&] { return starts("hiHat"); };
    auto isSnare = [&] { return starts("snareDrum"); };
    auto isPerc  = [&] {
        return !(starts("hiHat") || starts("crash") || name == "ride" ||
                 name == "clap" || name == "snap" || name == "shaker");
    };
    switch (t) {
        case doBassDrumOnly:                  return isBass();
        case doBassDrumAndHiHatOnly:          return isBass() || isHiHat();
        case doNoBassDrum:                    return !isBass();
        case doBassDrumAndSnareDrumOnly:      return isBass() || isSnare();
        case doBassDrumSnareDrumAndHiHatOnly: return isBass() || isHiHat() || isSnare();
        case doHiHatOnly:                     return isHiHat();
        case doPercussionOnly:                return isPerc();
        case doNoPercussion:                  return !isPerc();
        default:                              return true;
    }
}

// Drums.h:40-57 — drum fill placement type.
enum DrumFillType { dfNone = -1, dfFourthBar, dfTwelfthBar, dfMiddle, dfEndOfSegment };
inline DrumFillType drumFillTypeFromString(const std::string& s) {
    if (s == "patternFourthBar")       return dfFourthBar;
    if (s == "patternTwelfthBar")      return dfTwelfthBar;
    if (s == "patternMiddleOfSegment") return dfMiddle;
    if (s == "patternEndOfSegment")    return dfEndOfSegment;
    return dfNone;
}

// Drums.h:244 / 370 — lowercase then keep only the grid characters.
inline std::string retainStepChars(const std::string& s) {
    std::string out;
    for (char c : s) {
        char l = (char)std::tolower((unsigned char)c);
        if (l == '0' || l == 'x' || l == '-' || l == 'a' || l == 'g') out.push_back(l);
    }
    return out;
}

// TransitionPattern.h createSegmentClip / getPatternBarsCount — lowercase then
// keep only '0' and 'x' (no '-', unlike the drum grid).
inline std::string retainPatternStepChars(const std::string& s) {
    std::string out;
    for (char c : s) {
        char l = (char)std::tolower((unsigned char)c);
        if (l == '0' || l == 'x') out.push_back(l);
    }
    return out;
}

// The steps a bar of a drum pattern object in the song's metre: the legacy grid, 8 a beat (32nd notes), unless it says
// "stepsPerBar". The fine grid, 48 a beat (32nds, 64ths, 16th and 32nd triplets), is what the engine adapter writes for
// patterns with triplets or 64ths (owner 2026-12-02, Casperaki Pop's measured drums). A bar has the metre's beats: 4 in
// common time, 3 in three-four and six-eight. Anything else is refused.
inline int drumPatternStepsPerBar(const Metre& metre, const json& patternObj) {
    if (!patternObj.contains("stepsPerBar")) return metre.legacyDrumStepsPerBar();
    const int spb = patternObj.at("stepsPerBar").get<int>();
    if (spb != metre.legacyDrumStepsPerBar() && spb != metre.fineDrumStepsPerBar())
        throw std::runtime_error("drum pattern stepsPerBar in " + metre.name() + " must be " +
                                 std::to_string(metre.legacyDrumStepsPerBar()) + " or " +
                                 std::to_string(metre.fineDrumStepsPerBar()) + ", got " + std::to_string(spb));
    return spb;
}

// Drums.h:363-372 — bars in a pattern = ceil(firstChannelString.len / stepsPerBar).
// `patternObj` is the {pattern:{<sub>:<grid>}, stepsPerBar?} wrapper.
inline int drumPatternBarsCount(const Metre& metre, const json& patternObj) {
    if (!patternObj.contains("pattern") || !patternObj.at("pattern").is_object()) return 0;
    const json& pp = patternObj.at("pattern");
    if (pp.empty()) return 0;
    const std::string first = retainStepChars(asStr(pp.begin().value()));
    return (int)std::ceil(first.size() / (double)drumPatternStepsPerBar(metre, patternObj));
}

// A drum hit's velocity by its place in the bar, as the legacy app played it (casperaki2-engine-js
// api/v1.0/services/tracks/drumTrack.js:183-210; owner 2026-11-28 "change the engine to match legacy behavior"):
// the bar's first step 100, the middle of the bar 87 (hip-hop 90), the other beats 75 (80), every step between
// beats 50 (70). Scaled so the bar's first step keeps the engine's full 127. `stepInSegment` counts legacy steps,
// 8 a beat. The metre's strong beats: in common time the middle of the bar is step 16 (beat 2) and the beats are every
// 8th step; three-four has no middle accent and its beats are every 8th step; six-eight's middle accent is step 12
// (beat 1.5, the fourth eighth) and its other eighths (every 4th step) play as the beats.
inline int legacyDrumVelocity(const Metre& metre, int stepInSegment, bool hipHop) {
    const int bar = metre.legacyDrumStepsPerBar();
    const int s = ((stepInSegment % bar) + bar) % bar;
    const int middle = metre.kind == Metre::fourFour ? 16 : metre.kind == Metre::sixEight ? 12 : -1;
    const int beatSteps = metre.kind == Metre::sixEight ? 4 : 8;
    int legacy;
    if (s == 0) legacy = 100;
    else if (s == middle) legacy = hipHop ? 90 : 87;
    else if (s % beatSteps == 0) legacy = hipHop ? 80 : 75;
    else legacy = hipHop ? 70 : 50;
    return (int)std::lround(127.0 * legacy / 100.0);
}

// The same rule on a grid of `stepsPerBar` steps: a step that falls on a legacy step (a 32nd) keeps that step's
// velocity; a step between them (a triplet or a 64th) is between the beats.
inline int drumVelocity(const Metre& metre, int stepInSegment, int stepsPerBar, bool hipHop) {
    if (stepsPerBar % metre.legacyDrumStepsPerBar() != 0)
        throw std::runtime_error("drum grid of " + std::to_string(stepsPerBar) + " steps a bar is no whole number of " +
                                 metre.name() + " legacy grids");
    const int perLegacyStep = stepsPerBar / metre.legacyDrumStepsPerBar();
    if (stepInSegment % perLegacyStep == 0) return legacyDrumVelocity(metre, stepInSegment / perLegacyStep, hipHop);
    return legacyDrumVelocity(metre, 1, hipHop);
}

// A drum grid hit's velocity: 'x' by its place in the bar (drumVelocity), 'a' an accent at full velocity, 'g' a ghost
// note, soft wherever it falls (legacy scale 25; owner 2026-12-05, EDM fills "more varied/professional").
constexpr int kGhostLegacyVelocity = 25;
inline int drumHitVelocity(const Metre& metre, char c, int stepInSegment, int stepsPerBar, bool hipHop) {
    if (c == 'x') return drumVelocity(metre, stepInSegment, stepsPerBar, hipHop);
    if (c == 'a') return 127;
    if (c == 'g') return (int)std::lround(127.0 * kGhostLegacyVelocity / 100.0);
    throw std::runtime_error(std::string("drum grid: '") + c + "' is not a hit");
}

} // namespace casperaki
