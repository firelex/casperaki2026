// The song's metre (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md), the Tracktion engine's copy
// of packages/song-schema/src/time-signature.ts and of the browser engine's apps/web/wasm/engine/src/Metre.h: change
// them together. A song beat is a quarter note in every metre and the song's tempo counts quarter notes; a bar is 4
// beats in 4/4 and 3 in both 3/4 and 6/8. A bar's `chords` has one entry per pulse: 4 quarters, 3 quarters, or 2
// dotted quarters (6/8: entry k covers beats 1.5k up to 1.5k + 1.5).
//
// Tracktion counts its beats in the time signature's denominator (EngineBehaviour::
// lengthOfOneBeatDependsOnTimeSignature, true by default and in Waveform): a quarter note in 4/4 and 3/4, an eighth
// note in 6/8, where a bar is 6 Tracktion beats = 3 quarter notes. Its tempo still counts quarter notes. So every
// song-beat position the engine hands to Tracktion goes through beatPosition / beatDuration (x 1 in 4/4 and 3/4, x 2
// in 6/8), and every Tracktion beat read back goes through quartersOf.
//
// Only the Sequencer, reading song.json (ofSong), may take a missing `timeSignature` as 4/4. Everything else takes
// the metre from the edit the Sequencer set it on (ofEdit); parse throws on anything but the three metres. Metre
// errors are MetreError.
#pragma once

#include <JuceHeader.h>
#include <stdexcept>
#include <string>

// Every error about the song's metre: an unknown time signature, a song or pattern the engine cannot play in its
// metre. The Sequencer lets it through its per-segment catch (which logs and skips other errors), so the export
// fails instead of writing an incomplete edit.
struct MetreError : std::runtime_error
{
    using std::runtime_error::runtime_error;
};

struct Metre
{
    enum Kind { fourFour, threeFour, sixEight };
    Kind kind = fourFour;
    double beatsPerBar = 4;
    double beatsPerPulse = 1;
    int pulsesPerBar = 4;
    int numerator = 4;
    int denominator = 4;

    // What song.json's missing timeSignature means (only ofSong, reading the song file, uses it).
    static constexpr const char* kSongFileDefault = "4/4";

    static Metre parse (const std::string& ts)
    {
        if (ts == "4/4") return Metre { fourFour, 4, 1, 4, 4, 4 };
        if (ts == "3/4") return Metre { threeFour, 3, 1, 3, 3, 4 };
        if (ts == "6/8") return Metre { sixEight, 3, 1.5, 2, 6, 8 };
        throw MetreError ("unknown time signature \"" + ts + "\" (the engine plays 4/4, 3/4 and 6/8)");
    }

    static Metre ofSong (const juce::var& songData)
    {
        if (! songData.hasProperty ("timeSignature")) return parse (kSongFileDefault);
        const juce::var& ts = songData["timeSignature"];
        if (! ts.isString())
            throw MetreError ("song.json timeSignature is not a string: " + juce::JSON::toString (ts).toStdString());
        return parse (ts.toString().toStdString());
    }

    // The edit's time signature at its start, as the Sequencer set it from the song.
    static Metre ofEdit (tracktion_engine::Edit& edit)
    {
        if (! edit.engine.getEngineBehaviour().lengthOfOneBeatDependsOnTimeSignature())
            throw MetreError ("Metre: the engine counts every beat as a quarter note; the song metres need "
                                    "Tracktion beats in the time signature's denominator");
        auto* ts = edit.tempoSequence.getTimeSig (0);
        if (ts == nullptr) throw MetreError ("Metre: the edit has no time signature");
        return parse (ts->getStringTimeSig().toStdString());
    }

    std::string name() const
    {
        switch (kind)
        {
            case fourFour: return "4/4";
            case threeFour: return "3/4";
            case sixEight: return "6/8";
        }
        throw MetreError ("Metre: unknown kind");
    }

    // Tracktion beats in one quarter note (see the top of the file).
    double tracktionBeatsPerQuarter() const { return denominator / 4.0; }
    tracktion::BeatPosition beatPosition (double quarters) const { return tracktion::BeatPosition::fromBeats (quarters * tracktionBeatsPerQuarter()); }
    tracktion::BeatDuration beatDuration (double quarters) const { return tracktion::BeatDuration::fromBeats (quarters * tracktionBeatsPerQuarter()); }
    double quartersOf (tracktion::BeatPosition b) const { return b.inBeats() / tracktionBeatsPerQuarter(); }
    double quartersOf (tracktion::BeatDuration b) const { return b.inBeats() / tracktionBeatsPerQuarter(); }

    // Drum grid steps in a bar: 8 a beat on the legacy grid (32nd notes), 48 a beat on the fine grid.
    int legacyDrumStepsPerBar() const { return (int) beatsPerBar * 8; }
    int fineDrumStepsPerBar() const { return (int) beatsPerBar * 48; }

    // The steps a bar of a drum pattern (a lane pattern, a fill or a snare roll) whose own `stepsPerBar` is
    // `stepsPerBar` (void when absent). Common time keeps the engine's 32 a bar as it always has. In 3/4 and 6/8 an
    // absent field is the legacy grid (24); a present one must be the legacy or the fine grid (24 or 144).
    int drumStepsPerBar (const juce::var& stepsPerBar) const
    {
        if (kind == fourFour) return 32;
        if (stepsPerBar.isVoid() || stepsPerBar.isUndefined()) return legacyDrumStepsPerBar();
        const int s = (int) stepsPerBar;
        if (! (stepsPerBar.isInt() || stepsPerBar.isInt64() || stepsPerBar.isDouble()) || (double) stepsPerBar != (double) s
            || (s != legacyDrumStepsPerBar() && s != fineDrumStepsPerBar()))
            throw MetreError ("a " + name() + " drum pattern has " + juce::JSON::toString (stepsPerBar).toStdString()
                                      + " steps a bar; it takes " + std::to_string (legacyDrumStepsPerBar()) + " or "
                                      + std::to_string (fineDrumStepsPerBar()));
        return s;
    }
};
