// The song's metre (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md), the engine's copy of
// packages/song-schema/src/time-signature.ts: change both together. A beat is a quarter note in every metre and the
// song's tempo counts quarter notes; a bar is 4 beats in 4/4 and 3 in both 3/4 and 6/8. A bar's `chords` has one entry
// per pulse: 4 quarters, 3 quarters, or 2 dotted quarters (6/8: entry k covers beats 1.5k up to 1.5k + 1.5).
//
// Only the Resolver, reading song.json, may take a missing `timeSignature` as 4/4. Every helper takes the metre
// explicitly; parse throws on anything but the three metres.
#pragma once

#include <stdexcept>
#include <string>

namespace casperaki {

struct Metre {
    enum Kind { fourFour, threeFour, sixEight };
    Kind kind = fourFour;
    double beatsPerBar = 4;
    double beatsPerPulse = 1;
    int pulsesPerBar = 4;

    // What song.json's missing timeSignature means (only the Resolver, reading the song file, uses it).
    static constexpr const char* kSongFileDefault = "4/4";

    static Metre parse(const std::string& ts) {
        if (ts == "4/4") return Metre{fourFour, 4, 1, 4};
        if (ts == "3/4") return Metre{threeFour, 3, 1, 3};
        if (ts == "6/8") return Metre{sixEight, 3, 1.5, 2};
        throw std::runtime_error("unknown time signature \"" + ts + "\" (the engine plays 4/4, 3/4 and 6/8)");
    }

    std::string name() const {
        switch (kind) {
            case fourFour: return "4/4";
            case threeFour: return "3/4";
            case sixEight: return "6/8";
        }
        throw std::logic_error("Metre: unknown kind");
    }

    // Drum grid steps in a bar: 8 a beat on the legacy grid (32nd notes), 48 a beat on the fine grid.
    int legacyDrumStepsPerBar() const { return (int)beatsPerBar * 8; }
    int fineDrumStepsPerBar() const { return (int)beatsPerBar * 48; }
};

} // namespace casperaki
