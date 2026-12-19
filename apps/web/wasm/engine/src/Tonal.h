// Tonal lane resolution — re-implements casperaki_engine's TonalInstrument
// (instruments/TonalInstrument.h) + the note-builders in SequencerUtils.h and
// the Synths/Bass createSegmentClip overrides. Drives every Synths-class
// instrument (leadSynths/synths/keys/popBrass/popStrings/orchestral/vocals) and
// Bass.
//
// Port order = PORTING-MAP.md step 1. The fixtures use four tonal note types —
// note / noteAbsolute / chord / noteRelative — plus the chord-breaking pass
// (TonalInstrument.h:141-189) and the sustain tail (+2.0 beats, Synths.h:54 /
// Bass.h:55). Velocity is VelocityMode::beat (SequencerUtils.h:643-651), a pure
// function of the note's beat position — no RNG — so pitch, timing AND velocity
// hard-assert exact against the oracle.
#pragma once

#include "ResolvedEvents.h"
#include "Metre.h"
#include "Random.h"
#include "music/Chord.h"
#include "../vendor/json.hpp"

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <string>
#include <vector>

namespace casperaki {

using nlohmann::json;
using music::Chord;
using MNote = music::Note; // the music-theory note (vs. the IR `Note` in ResolvedEvents.h)

// A note before it lands in a clip; mirrors SequencerUtils.h TimeNote.
// `kind` mirrors TimeNote::Type (tonal vs fretNoise) — only the Guitar lane
// distinguishes them (fret noises route to their own track and skip the
// randomised-velocity / overlap-shortener path); every other lane is tonal.
struct TimeNote {
    enum Kind { ntTonal, ntFretNoise };
    MNote note;
    double start = 0;
    double duration = 0;
    int velocity = 65;
    Kind kind = ntTonal;
    // A single note written with its own velocity (piano school: p 50, f 100) plays at it, not by its position in
    // the bar (set from a noteAbsolute event's "velocity"; every other note keeps the legacy by-position velocity).
    bool fixedVelocity = false;
};

// SequencerUtils.h:25-29
enum VelocityMode { vmNone, vmBeat, vmRandomised };

// JSON values for note fields arrive as numbers; juce read them via
// toString().getDoubleValue()/(int), which also tolerates string-encoded
// numbers. Mirror that leniency.
inline double asDouble(const json& v) {
    if (v.is_number()) return v.get<double>();
    if (v.is_string()) { try { return std::stod(v.get<std::string>()); } catch (...) { return 0.0; } }
    return 0.0;
}
inline int asInt(const json& v) {
    if (v.is_number()) return (int)v.get<double>();
    if (v.is_string()) { try { return std::stoi(v.get<std::string>()); } catch (...) { return 0; } }
    return 0;
}
inline std::string asStr(const json& v) {
    return v.is_string() ? v.get<std::string>() : std::string();
}

// SequencerUtils.h:330-341. Chords live on the *structure* bars, one per pulse of the metre (Metre.h); time rolls
// past bar boundaries at the metre's bar. Out of range -> invalid chord (segment over). Common time reads the chord of
// the beat as the legacy did; three-four and six-eight need exactly one chord a pulse (six-eight: a chord every dotted
// quarter, 1.5 beats). A pickup (negative time) reads the bar's first chord in every metre; in three-four and
// six-eight a time that rounds onto the bar's end (a pulse past its chords) throws.
inline Chord getChordAtTime(const Metre& metre, const json& segmentBars, int barIndex, double time) {
    while (time >= metre.beatsPerBar) { time -= metre.beatsPerBar; barIndex++; }
    if (barIndex >= (int)segmentBars.size())
        return Chord(MNote(0), Chord::invalidChord);
    const json& chords = segmentBars.at(barIndex).at("chords");
    if (metre.kind == Metre::fourFour) return Chord(chords[(int)std::trunc(time)].get<std::string>());
    if ((int)chords.size() != metre.pulsesPerBar)
        throw std::runtime_error("a " + metre.name() + " bar needs " + std::to_string(metre.pulsesPerBar) +
                                 " chords, bar " + std::to_string(barIndex + 1) + " has " + std::to_string(chords.size()));
    // A pickup (time before the bar's first beat) reads the bar's first chord, as common time's trunc does for it.
    const int pulse = time < 0 ? 0 : (int)std::floor(time / metre.beatsPerPulse + 1e-9);
    if (pulse >= metre.pulsesPerBar)
        throw std::runtime_error("no chord for pulse " + std::to_string(pulse + 1) + " of a " + metre.name() + " bar of " +
                                 std::to_string(metre.pulsesPerBar) + " (bar " + std::to_string(barIndex + 1) +
                                 ", beat " + std::to_string(time) + ")");
    return Chord(chords.at(pulse).get<std::string>());
}

// The next place a chord may change after `t` (beats from the section's first bar line), for the chord-breaking walk:
// the next pulse (a beat, or a dotted quarter in 6/8). `t` from a whole pulse moves one pulse on.
inline double pulseFloor(const Metre& metre, double t) {
    return std::trunc(t / metre.beatsPerPulse) * metre.beatsPerPulse;
}

// Required-field lookup for the arpeggio builders: a missing key is a malformed
// song.json, so throw naming the note type and field (no silent default).
inline const json& requireNoteField(const json& noteData, const char* key, const char* noteType) {
    if (!noteData.contains(key))
        throw std::runtime_error(std::string(noteType) + " note is missing required field \"" + key +
                                 "\": " + noteData.dump());
    return noteData.at(key);
}

// SequencerUtils.h:343-599 — the EDM arpeggiator. One seed event expands into a
// full 8-beat run (2 bars of common time) on a fixed rhythm grid, re-deriving the chord at every
// step via getChordAtTime (so the run follows the segment's chord track and
// spills into the next bar). Each step walks to the next chord tone
// (findNextNote, `increment` chord tones at a time) from the last note in the
// current direction; the walk resets to the range edge (or middle) at beat 0
// and/or at the rhythm's cycle mid-points. Unlike every other note type the
// returned starts are ABSOLUTE in the segment (barIndex * the bar's beats + step time) — the
// caller must not add the bar/beat offset again — and the event's own time key
// is ignored (TonalInstrument.h:97-101). No RNG. `noteDuration` is required: the
// original reads a missing one as 0 (zero-length notes); we throw instead.
inline std::vector<TimeNote> getEDMArpeggiatorNotes(const Metre& metre, const json& noteData, int barIndex,
                                                    const json& segmentBars, int octaveAdjustment) {
    static const char* kType = "EDMArpeggiator";
    // Its rhythms are two bars of common time; the three-four and six-eight banks never write one.
    if (metre.kind != Metre::fourFour)
        throw std::invalid_argument("EDMArpeggiator: its rhythms are common-time bars, this song is in " + metre.name());
    const std::string rhythm = asStr(requireNoteField(noteData, "arpeggioRhythm", kType));
    const std::string arpeggioType = asStr(requireNoteField(noteData, "arpeggioType", kType));
    const int numberOfOctaves = asInt(requireNoteField(noteData, "numberOfOctaves", kType));
    const double maxNoteDuration = asDouble(requireNoteField(noteData, "noteDuration", kType));

    // getMetadata (SequencerUtils.h:356-516)
    std::vector<double> timePattern;
    int increment = 0;
    std::vector<double> cycleMidPointBeat;
    MNote lowestNote, highestNote, middleNote;

    auto badOctaves = [&]() {
        return std::invalid_argument("EDMArpeggiator: invalid numberOfOctaves " +
                                     std::to_string(numberOfOctaves) + " (rhythm \"" + rhythm + "\")");
    };

    switch (numberOfOctaves) {
        case 2: lowestNote = MNote{"C4"}.getTransposed(-1); highestNote = MNote{"C6"}; middleNote = MNote{"F#5"}; break;
        case 3: lowestNote = MNote{"C3"}.getTransposed(-1); highestNote = MNote{"C6"}; middleNote = MNote{"F#4"}; break;
        case 4: lowestNote = MNote{"C3"}.getTransposed(-1); highestNote = MNote{"C7"}; middleNote = MNote{"F#5"}; break;
        default: throw badOctaves();
    }

    if (rhythm == "quarterNotes") {
        timePattern = {0, 1, 2, 3, 4, 5, 6, 7};
        switch (numberOfOctaves) {
            case 2: increment = 1; cycleMidPointBeat = {4}; break;
            case 3: increment = 2; cycleMidPointBeat = {4}; break;
            case 4: increment = 3; cycleMidPointBeat = {4}; break;
            default: throw badOctaves();
        }
    } else if (rhythm == "eighthNotes") {
        timePattern = {0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5};
        switch (numberOfOctaves) {
            case 2: increment = 1; cycleMidPointBeat = {4}; break;
            case 3:
            case 4: increment = 2; cycleMidPointBeat = {2, 4, 6}; break;
            default: throw badOctaves();
        }
    } else if (rhythm == "sixteenthNotes") {
        timePattern = {0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75,
                       4, 4.25, 4.5, 4.75, 5, 5.25, 5.5, 5.75, 6, 6.25, 6.5, 6.75, 7, 7.25, 7.5, 7.75};
        switch (numberOfOctaves) {
            case 2:
            case 3: increment = 1; cycleMidPointBeat = {2, 4, 6}; break;
            case 4: increment = 1; cycleMidPointBeat = {4}; break;
            default: throw badOctaves();
        }
    } else if (rhythm == "quarterNotes332") {
        timePattern = {0, 1.5, 3, 4, 5.5, 7};
        switch (numberOfOctaves) {
            case 2:
            case 3: increment = 2; cycleMidPointBeat = {4}; break;
            case 4: increment = 3; cycleMidPointBeat = {4}; break;
            default: throw badOctaves();
        }
    } else if (rhythm == "eighthNotes332") {
        timePattern = {0, 0.75, 1.5, 2, 2.75, 3.5, 4, 4.75, 5.5, 6, 6.75, 7.5};
        switch (numberOfOctaves) {
            case 2: increment = 1; cycleMidPointBeat = {4}; break;
            case 3:
            case 4: increment = 2; cycleMidPointBeat = {4}; break;
            default: throw badOctaves();
        }
    } else {
        throw std::invalid_argument("EDMArpeggiator: invalid arpeggioRhythm \"" + rhythm + "\"");
    }

    highestNote = highestNote.getTransposed(octaveAdjustment * 12);
    lowestNote = lowestNote.getTransposed(octaveAdjustment * 12);
    middleNote = middleNote.getTransposed(octaveAdjustment * 12);

    auto isMidPoint = [&](double t) {
        return std::find(cycleMidPointBeat.begin(), cycleMidPointBeat.end(), t) != cycleMidPointBeat.end();
    };

    std::vector<TimeNote> ret;
    MNote lastLowestNote = lowestNote;
    MNote lastHighestNote = highestNote;
    Chord::FindDirection currentDirection = arpeggioType == "downAndUp" ? Chord::down : Chord::up;

    for (int i = 0; i < (int)timePattern.size(); i++) {
        double time = timePattern[i];
        Chord currentChord = getChordAtTime(metre, segmentBars, barIndex, time);
        MNote nextNote;

        // An invalid chord means the segment is over.
        if (currentChord.getType() == Chord::invalidChord) break;

        double noteDuration = std::min(
            ((i < (int)timePattern.size() - 1) ? timePattern[i + 1] : 8.0) - time,
            maxNoteDuration);

        if (arpeggioType == "up") {
            if (time == 0 || isMidPoint(time)) lastLowestNote = lowestNote;
            nextNote = currentChord.findNextNote(lastLowestNote, Chord::up, increment);
            lastLowestNote = nextNote;
        } else if (arpeggioType == "down") {
            if (time == 0 || isMidPoint(time)) lastHighestNote = highestNote;
            nextNote = currentChord.findNextNote(lastHighestNote, Chord::down, increment);
            lastHighestNote = nextNote;
        } else if (arpeggioType == "downAndUp" || arpeggioType == "upAndDown") {
            if (isMidPoint(time)) {
                currentDirection = currentDirection == Chord::up ? Chord::down : Chord::up;
                lastHighestNote = highestNote;
                lastLowestNote = lowestNote;
            }
            if (currentDirection == Chord::up) {
                nextNote = currentChord.findNextNote(lastLowestNote, Chord::up, increment);
                lastLowestNote = nextNote;
            } else {
                nextNote = currentChord.findNextNote(lastHighestNote, Chord::down, increment);
                lastHighestNote = nextNote;
            }
        } else if (arpeggioType == "insideOut") {
            if (time == 0 || isMidPoint(time)) {
                lastLowestNote = middleNote;
                lastHighestNote = middleNote;
            }
            if (currentDirection == Chord::up) {
                nextNote = currentChord.findNextNote(lastHighestNote, Chord::down, increment);
                lastHighestNote = nextNote;
                currentDirection = Chord::down;
            } else {
                nextNote = currentChord.findNextNote(lastLowestNote, Chord::up, increment);
                lastLowestNote = nextNote;
                currentDirection = Chord::up;
            }
        } else if (arpeggioType == "outsideIn") {
            if (isMidPoint(time)) {
                lastLowestNote = lowestNote;
                lastHighestNote = highestNote;
            }
            if (currentDirection == Chord::up) {
                nextNote = currentChord.findNextNote(lastLowestNote, Chord::up, increment);
                lastLowestNote = nextNote;
                currentDirection = Chord::down;
            } else {
                nextNote = currentChord.findNextNote(lastHighestNote, Chord::down, increment);
                lastHighestNote = nextNote;
                currentDirection = Chord::up;
            }
        } else {
            throw std::invalid_argument("EDMArpeggiator: invalid arpeggioType \"" + arpeggioType + "\"");
        }
        ret.push_back(TimeNote{nextNote, (barIndex * metre.beatsPerBar) + time, noteDuration});
    }
    return ret;
}

// SequencerUtils.h:105-112 — transpose the written note onto the chord root.
inline std::vector<TimeNote> getSimpleNote(const json& noteData, Chord& currentChord, int octaveAdjustment) {
    int delta = MNote{"C"}.deltaTo(currentChord.getRootNote(), true);
    delta += 12 * octaveAdjustment;
    MNote note = MNote{asStr(noteData.at("note"))}.getTransposed(delta);
    return {TimeNote{note, 0, asDouble(noteData.value("duration", json(0)))}};
}

// SequencerUtils.h:114-158 — chord voicing per chordType, anchored to the song
// key, then shifted by the per-instrument octave correction.
inline std::vector<TimeNote> getChordNotes(const json& noteData, Chord& currentChord,
                                           Chord& songKey, int octaveAdjustment) {
    auto removeOddNotes = [](const std::vector<MNote>& notes) {
        std::vector<MNote> ret;
        for (size_t i = 0; i < notes.size(); i += 2) ret.push_back(notes[i]);
        return ret;
    };

    const std::string chordType = asStr(noteData.at("chordType"));
    std::vector<MNote> notes;
    std::string songKeyBase = songKey.getRootNote().toString(false);
    if (chordType == "pianoLeftHand")
        notes = currentChord.findNotes(MNote{songKeyBase + "3"}, Chord::up, 3);
    else if (chordType == "pianoRightHand" || chordType == "oneOctaveHigh")
        notes = currentChord.findNotes(MNote{songKeyBase + "5"}, Chord::down, 3);
    else if (chordType == "oneOctaveMid")
        notes = currentChord.findNotes(MNote{songKeyBase + "4"}, Chord::down, 3);
    else if (chordType == "oneOctaveLow")
        notes = currentChord.findNotes(MNote{songKeyBase + "3"}, Chord::down, 3);
    else if (chordType == "twoOctavesHigh")
        notes = removeOddNotes(currentChord.findNotes(MNote{songKeyBase + "5"}, Chord::down, 6));
    else if (chordType == "twoOctavesMid")
        notes = removeOddNotes(currentChord.findNotes(MNote{songKeyBase + "4"}, Chord::down, 6));
    else if (chordType == "twoOctavesLow")
        notes = removeOddNotes(currentChord.findNotes(MNote{songKeyBase + "3"}, Chord::down, 6));
    else
        throw std::runtime_error("Unknown chord type: " + chordType);

    std::vector<TimeNote> ret;
    double duration = asDouble(noteData.value("duration", json(0)));
    for (auto& note : notes)
        ret.push_back(TimeNote{note.getTransposed(octaveAdjustment * 12), 0, duration});
    return ret;
}

// SequencerUtils.h:180-218 — note relative to the chord (two encodings).
inline std::vector<TimeNote> getRelativeNote(const json& noteData, Chord& currentChord,
                                             int octaveAdjustment, bool canUseScaleNotes = false,
                                             bool isScalePentatonic = false) {
    double duration = asDouble(noteData.value("duration", json(0)));
    if (noteData.contains("distanceFromMiddleC")) {
        MNote baseNote = MNote{60 + asInt(noteData.at("distanceFromMiddleC")) + octaveAdjustment * 12};
        MNote relativeNote = canUseScaleNotes
            ? currentChord.findScaleNotes(baseNote, Chord::center, 1, isScalePentatonic)[0]
            : currentChord.findNotes(baseNote, Chord::center, 1)[0];
        return {TimeNote{relativeNote, 0, duration}};
    }

    MNote baseNote = MNote{currentChord.getRootNote()}.getTransposed(asInt(noteData.at("octave")) * 12);
    int noteIdx = asInt(noteData.at("note"));
    MNote relativeNote = currentChord.findNotes(
        baseNote, Chord::getFindDirectionFromString(asStr(noteData.at("direction"))),
        noteIdx + 1)[noteIdx];

    int offset = asInt(noteData.at("offset"));
    if (offset > 0)
        relativeNote = currentChord.findScaleNotes(relativeNote.getTransposed(offset), Chord::up, 1, isScalePentatonic)[0];
    else if (offset < 0)
        relativeNote = currentChord.findScaleNotes(relativeNote.getTransposed(offset), Chord::down, 1, isScalePentatonic)[0];

    return {TimeNote{relativeNote, 0, duration}};
}

// SequencerUtils.h:160-178 — simple chord arpeggio (keys `arpeggio` style).
// The base note is "C" + the `octave` field as juce's var::toString renders it.
// The brain emits an integer (so octave 4 -> "C4" = MIDI 60); the original port
// read it with asStr(), which yields "" for a number, giving MIDI 0 — fixed.
// Shifted by the instrument octave correction, then the chord is walked in
// `direction` for note+1 chord tones and the note-th is taken.
inline std::vector<TimeNote> getArpeggioNotes(const json& noteData, Chord& currentChord, int octaveAdjustment) {
    const json& octave = requireNoteField(noteData, "octave", "arpeggio");
    std::string octaveStr;
    if (octave.is_number_integer()) octaveStr = std::to_string(octave.get<long long>());
    else if (octave.is_string()) octaveStr = octave.get<std::string>();
    else throw std::runtime_error("arpeggio note field \"octave\" must be an integer: " + noteData.dump());
    MNote baseNote = MNote{std::string("C") + octaveStr};
    baseNote = baseNote.getTransposed(octaveAdjustment * 12);
    int noteIndex = asInt(requireNoteField(noteData, "note", "arpeggio"));
    std::vector<MNote> chordNotes = currentChord.findNotes(
        baseNote,
        Chord::getFindDirectionFromString(asStr(requireNoteField(noteData, "direction", "arpeggio"))),
        noteIndex + 1);
    return {TimeNote{chordNotes[noteIndex], 0, asDouble(noteData.value("duration", json(0)))}};
}

// SequencerUtils.h:298-328 — note-type dispatch. Guitar paths (strum/fretNoise/
// virtualGuitarist) are handled in Guitar.h and EDMArpeggiator in buildTonalNotes; here we cover the
// tonal set and drop anything unknown (returns empty), matching the original's
// "note type not implemented" fall-through.
inline std::vector<TimeNote> getRealNotes(const json& noteData, Chord& currentChord, Chord& songKey,
                                          int octaveAdjustment = 0, bool canUseScaleNotes = false,
                                          bool isScalePentatonic = false) {
    const std::string noteType = asStr(noteData.value("type", json("")));
    if (noteType == "note") return getSimpleNote(noteData, currentChord, octaveAdjustment);
    if (noteType == "noteAbsolute") { Chord c{"C"}; return getSimpleNote(noteData, c, octaveAdjustment); }
    if (noteType == "chord") return getChordNotes(noteData, currentChord, songKey, octaveAdjustment);
    if (noteType == "arpeggio") return getArpeggioNotes(noteData, currentChord, octaveAdjustment);
    if (noteType == "noteRelative") return getRelativeNote(noteData, currentChord, octaveAdjustment, canUseScaleNotes, isScalePentatonic);
    return {};
}

// The note keys in a bar ("0.0", "1.5", ...) are iterated in time order by the
// original (juce DynamicObject preserves insertion order; the brain emits them
// sorted). nlohmann's object is key-sorted, so recover numeric order explicitly.
inline std::vector<std::string> timeKeysSorted(const json& notesObj) {
    std::vector<std::string> keys;
    for (auto it = notesObj.begin(); it != notesObj.end(); ++it) keys.push_back(it.key());
    std::stable_sort(keys.begin(), keys.end(), [](const std::string& a, const std::string& b) {
        return std::stod(a) < std::stod(b);
    });
    return keys;
}

// TonalInstrument.h:78-193 — build the per-segment note list from the (pattern
// or override) bars, breaking notes at chord changes. `noteBars` carries the
// notes; `segmentBars` carries the chords + the bar count.
inline std::vector<TimeNote> buildTonalNotes(const Metre& metre, const json& noteBars, const json& segmentBars,
                                             Chord& songKey, int octaveAdjustment,
                                             bool isScalePentatonic) {
    std::vector<TimeNote> timeNotes;
    int numBarsToProcess = (int)segmentBars.size();
    int numPatternBars = (int)noteBars.size();
    if (numPatternBars == 0) return timeNotes;

    for (int barIndex = 0; barIndex < numBarsToProcess; barIndex++) {
        int patternBarIndex = barIndex % numPatternBars;
        const json& bar = noteBars.at(patternBarIndex);
        if (!bar.is_object() || !bar.contains("notes")) continue;
        const json& notesObj = bar.at("notes");

        for (const std::string& key : timeKeysSorted(notesObj)) {
            const json& notesArray = notesObj.at(key);
            double noteTime = std::stod(key);

            for (int noteIndex = 0; noteIndex < (int)notesArray.size(); noteIndex++) {
                const json& noteData = notesArray.at(noteIndex);
                const std::string ntype = asStr(noteData.value("type", json("")));

                // TonalInstrument.h:97-101 — EDMArpeggiator expands into a
                // self-timed run (absolute starts; no chord breaking).
                if (ntype == "EDMArpeggiator") {
                    auto realNotes = getEDMArpeggiatorNotes(metre, noteData, barIndex, segmentBars, octaveAdjustment);
                    timeNotes.insert(timeNotes.end(), realNotes.begin(), realNotes.end());
                    continue;
                }
                // virtualGuitarist strums are resolved by the Guitar lane — skip here.
                if (ntype == "virtualGuitarist") continue;

                if (!noteData.contains("duration") || ntype == "noteAbsolute") {
                    // add notes as they are — no chord breaking
                    Chord currentChord = getChordAtTime(metre, segmentBars, barIndex, std::fmax(noteTime, 0.0));
                    auto realNotes = getRealNotes(noteData, currentChord, songKey, octaveAdjustment);
                    const bool ownVelocity = ntype == "noteAbsolute" && noteData.contains("velocity");
                    if (ownVelocity && !noteData.at("velocity").is_number())
                        throw std::runtime_error("noteAbsolute \"velocity\" must be a number: " + noteData.dump());
                    for (auto rn : realNotes) {
                        if (ownVelocity) { rn.velocity = asInt(noteData.at("velocity")); rn.fixedVelocity = true; }
                        rn.start += (barIndex * metre.beatsPerBar) + noteTime;
                        timeNotes.push_back(rn);
                    }
                } else {
                    // break the note if the chord changes (TonalInstrument.h:141-189)
                    double noteStart = noteTime;
                    double origDuration = asDouble(noteData.at("duration"));
                    double noteDuration = origDuration;

                    while (noteDuration > 0) {
                        double thisChordBreaksAt = noteStart < 0 ? 0 : noteStart;
                        Chord thisChord = getChordAtTime(metre, segmentBars, barIndex, thisChordBreaksAt);
                        if (thisChord.getType() == Chord::invalidChord) break;

                        thisChordBreaksAt = pulseFloor(metre, thisChordBreaksAt);
                        do {
                            thisChordBreaksAt += metre.beatsPerPulse;
                        } while ((thisChordBreaksAt - noteStart) < noteDuration &&
                                 thisChord == getChordAtTime(metre, segmentBars, barIndex, thisChordBreaksAt));

                        double duration = std::fmin(thisChordBreaksAt - noteStart, origDuration);
                        json thisNoteData = noteData;
                        thisNoteData["duration"] = duration;

                        // tools.js:16881 — scale notes allowed only off-beat, with
                        // enough length, in a multi-note slot, on the first note.
                        bool canUseScaleNotes =
                            std::fmod(noteStart, 1) != 0.0 &&
                            (std::fmod(noteStart, 0.5) != 0.0 || duration >= 0.5) &&
                            notesArray.size() > 1 &&
                            noteIndex == 0;

                        auto realNotes = getRealNotes(thisNoteData, thisChord, songKey,
                                                      octaveAdjustment, canUseScaleNotes, isScalePentatonic);
                        for (auto rn : realNotes) {
                            rn.start += (barIndex * metre.beatsPerBar) + noteStart;
                            timeNotes.push_back(rn);
                        }

                        noteStart = thisChordBreaksAt;
                        noteDuration -= duration;
                    }
                }
            }
        }
    }
    return timeNotes;
}

// Tonal note (and Virtual Guitarist strum) velocity by position in the bar, as the legacy app played it
// (casperaki2-engine-js api/v1.0/services/classes/renderer/HelperClass.js:540-564; owner 2026-11-28 "Switch, like
// drums"): in common time the bar's first beat 0.8, the middle of the bar 0.7, the other beats 0.6, between beats 0.5,
// each plus a random +-0.1. Three-four: the first beat 0.8, beats 2 and 3 0.6 (no middle accent). Six-eight: the first
// eighth 0.8, the fourth (beat 1.5) 0.7, the other eighths 0.6. Everywhere else 0.5. Scaled by 0.9/0.8 so the bar's first beat keeps
// the 0.9 the engine gave it before (the C++ legacy's 0.9/0.7/0.5/0.3 without randomness). `beat` counts from a bar
// line (a section's start).
inline int legacyTonalVelocity(const Metre& metre, double beat, Random& rng) {
    const double bpb = metre.beatsPerBar;
    const double inBar = std::fmod(std::fmod(beat, bpb) + bpb, bpb);
    double v;
    if (inBar == 0.0) v = 0.8;
    else if (metre.kind == Metre::fourFour && inBar == 2.0) v = 0.7;
    else if (metre.kind == Metre::sixEight && inBar == 1.5) v = 0.7;
    else if (std::fmod(inBar, metre.kind == Metre::sixEight ? 0.5 : 1.0) == 0.0) v = 0.6;
    else v = 0.5;
    v += (rng.nextInt(20001) - 10000) / 100000.0;  // uniform -0.1 .. +0.1
    return (int)std::lround(v * (0.9 / 0.8) * 127.0);
}

// SequencerUtils.h:636-670 — add a note to a clip's note list. Computes the
// beat-mode velocity (legacyTonalVelocity) and applies the same-pitch overlap shortener against notes
// already in this clip (so a held note is trimmed when the next onset of the
// same pitch arrives). `clip` is the destination IR clip.
inline void addNoteToClip(const Metre& metre, Clip& clip, const TimeNote& tn, VelocityMode mode, Random* rng = nullptr) {
    int velocity = tn.velocity;
    if (tn.fixedVelocity) {
        // the note's own velocity: no position rule, no random draw
    } else if (mode == vmBeat) {
        if (!rng) throw std::logic_error("addNoteToClip: velocity by position needs its random stream");
        velocity = legacyTonalVelocity(metre, tn.start, *rng);
    } else if (mode == vmRandomised && rng) {
        // SequencerUtils.h:653 — humanise around the base velocity. Integer
        // division truncates toward zero (range [-13, +12]). The native golden
        // draws this from a clock-seeded global juce::Random, so the value is not
        // reproducible against it (velocity is validated statistically for the
        // Guitar tonal tracks until the golden is regenerated determinised —
        // docs/61 §2 / Phase 2); we still draw in faithful order so the engine is
        // deterministic run-to-run and Phase-2-ready.
        velocity += (rng->nextInt(127) - 65) / 5;
    }

    for (int i = (int)clip.notes.size(); --i >= 0;) {
        Note& nn = clip.notes[i];
        if (nn.n == tn.note.midiNote && nn.startBeat < tn.start &&
            (nn.startBeat + nn.lenBeats) > tn.start) {
            nn.lenBeats = tn.start - nn.startBeat;
        }
    }

    clip.notes.push_back(Note{tn.note.midiNote, tn.note.toString(),
                              tn.start, tn.duration, velocity});
}

// A recording that sounds only over part of the keyboard (the sound library's multisampleMetadata.json lowestNote /
// highestNote, carried on the instrument as "playableRange"): the slots outside it are silent, so the lowering leaves
// them out and every note outside the range moves by whole octaves into it, as an arranger would write it (a basses
// patch asked for violin notes, or violins for a bass note; owner 2026-12-07). The two semitones past each end are
// played by stretching the nearest recorded note, as between any two slots. No range: the notes are left alone.
inline void foldIntoPlayableRange(std::vector<TimeNote>& notes, const json& instData) {
    if (!instData.contains("playableRange")) return;
    const json& r = instData.at("playableRange");
    const int lo = music::getMidiNoteNumber(r.at("lowestNote").get<std::string>()) - 2;
    const int hi = music::getMidiNoteNumber(r.at("highestNote").get<std::string>()) + 2;
    if (hi - lo < 12)
        throw std::runtime_error("playableRange " + r.dump() + " spans less than an octave: notes cannot be moved into it");
    for (auto& tn : notes) {
        if (tn.kind != TimeNote::ntTonal) continue;
        int n = tn.note.midiNote;
        while (n < lo) n += 12;
        while (n > hi) n -= 12;
        tn.note = MNote{n};
    }
}

} // namespace casperaki
