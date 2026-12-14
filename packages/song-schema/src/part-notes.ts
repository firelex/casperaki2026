// The notes a melodic track plays in a section, as written in the song (Plan 2 Task 2, 2026-12-14): what the piano roll
// of an instrument part shows and edits (packages/arrangement/src/edits/part-notes.ts), one note per start (beats from
// the section's start) and pitch (the MIDI note stored in the song, before the sound's octave adjustment).
//
// Explicit notes (`type: 'note'`, an absolute `note`) are read as they are. A part the generator wrote relative to the
// chords (`noteRelative`, `chord` events) is resolved as the playback engine resolves it (apps/web/wasm/engine/src/
// Tonal.h buildTonalNotes and music/Chord.h, ported below): the pattern's bars repeated over the section, each note on
// the chord under it, broken where the chord changes. The engine then adds the sound's octave adjustment to all of them
// alike, folds notes outside the sound's range and moves each start by up to 10 ms (humanized timing); none of that is
// in the song. Patterns the engine expands itself (arpeggiators, strums) are refused (PartNotesError).
//
// Browser-safe (the web imports it by subpath).

import type { Song } from './schemas/song.js';

const BEATS_PER_BAR = 4;

/** One note of a part: beats from the section start, its length in beats, the MIDI note stored in the song. */
export interface PartNote {
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

export type PartEvent = Readonly<Record<string, unknown>>;
/** A note of a part with the event it is (or, written out, would be) stored as: `type: 'note'`, a MIDI `note`. */
export interface PlacedPartNote {
  readonly start: number;
  readonly event: PartEvent;
}
type Bar = { readonly notes?: Readonly<Record<string, readonly PartEvent[] | undefined>> };

/** Why a part's notes cannot be read: the section is not in the song, or the part is not plain notes this module can
 *  resolve exactly (a pattern the engine expands, a note walked along the chord, a chord or voicing the engine does not
 *  know). The message names the event or chord; the piano roll then shows the part read-only. */
export class PartNotesError extends Error {
  constructor(
    readonly code: 'unknown_section' | 'pattern_not_notes',
    message: string,
  ) {
    super(message);
    this.name = 'PartNotesError';
  }
}

// ---- which tracks take notes ----

/** The lane names (a number after a space aside: "Synths 2") whose parts are notes: the generated melodic lanes
 *  (arrangement selection LANE_BASE_NAME, less Drums and Guitar; the long brass lane of the brass pair too). The
 *  arrangement's tests hold this to its lane families. */
const NOTE_LANES: ReadonlySet<string> = new Set(['Bass', 'Keys', 'Pad', 'Synths', 'PluckedSynths', 'PopStrings', 'PopBrass', 'PopBrass Long']);

/** Why `track` cannot take notes drawn one by one, or undefined when it can: the one rule the edits
 *  (arrangement part-notes.ts), the Studio's piano roll and the AI producer's click paths all keep. */
export function partTrackRefusal(song: Song, track: string): { readonly code: 'unknown_track' | 'not_notes'; readonly message: string } | undefined {
  const def = song.instrumentDefinitions.find((d) => d.name === track);
  if (!def) return { code: 'unknown_track', message: `The song has no track ${track}.` };
  if (def.instrumentGroup === 'Vocal') {
    return { code: 'not_notes', message: `${track} is a vocal track: its notes are changed in its own piano roll, where they carry words.` };
  }
  const lane = track.replace(/\s+\d+$/u, '');
  if (lane === 'Drums') return { code: 'not_notes', message: 'Drums take drum hits, not notes.' };
  if (lane === 'Guitar') return { code: 'not_notes', message: `${track} plays strummed chords, not notes.` };
  if (!NOTE_LANES.has(lane)) return { code: 'not_notes', message: `${track} plays audio, not notes.` };
  return undefined;
}

// ---- the engine's chords (apps/web/wasm/engine/src/music/Chord.h) ----

/** Chord type suffix → its chord steps and its scale steps (Chord.h getChordSteps / getScaleSteps). */
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MIXOLYDIAN = [0, 2, 4, 5, 7, 9, 10];
const LYDIAN_DOM = [0, 2, 4, 6, 7, 9, 10];
const AUG_SCALE = [0, 2, 4, 5, 7, 8, 10];
const AUG_MAJ = [0, 2, 4, 6, 8, 9, 11];
const MINOR_MAJ = [0, 2, 3, 5, 7, 9, 11];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const CHORD_TYPES: Readonly<Record<string, { readonly type: string; readonly steps: readonly number[]; readonly scale: readonly number[] }>> = (() => {
  const t = (type: string, steps: number[], scale: number[]) => ({ type, steps, scale });
  const major = t('major', [0, 4, 7], MAJOR_SCALE);
  const minor = t('minor', [0, 3, 7], MINOR_MAJ);
  const sus4 = t('Msus4', [0, 5, 7], MAJOR_SCALE);
  return {
    major, '': major, minor, m: minor,
    dim: t('Mdim', [0, 3, 6], MAJOR_SCALE), dim7: t('Mdim7', [0, 3, 6, 9], [0, 2, 3, 5, 6, 9, 11]),
    sus2: t('Msus2', [0, 2, 7], MAJOR_SCALE), sus4, sus: sus4, '7sus4': t('M7sus4', [0, 5, 7, 10], MIXOLYDIAN),
    '5': t('M5', [0, 7], MAJOR_SCALE), alt: t('Malt', [0, 4, 6], LYDIAN_DOM), aug: t('Maug', [0, 4, 8], AUG_SCALE),
    '6': t('M6', [0, 4, 7, 9], MAJOR_SCALE), '69': t('M69', [0, 2, 4, 7, 9], MAJOR_SCALE), '7': t('M7', [0, 4, 7, 10], MIXOLYDIAN),
    '7b5': t('M7b5', [0, 4, 6, 10], LYDIAN_DOM), aug7: t('Maug7', [0, 4, 8, 10], AUG_SCALE), '9': t('M9', [0, 2, 4, 7, 10], MIXOLYDIAN),
    '9b5': t('M9b5', [0, 2, 4, 6, 10], LYDIAN_DOM), aug9: t('Maug9', [0, 2, 4, 8, 10], AUG_SCALE),
    '7b9': t('M7b9', [0, 1, 4, 7, 10], [0, 1, 3, 4, 7, 9, 10]), '7#9': t('M7s9', [0, 3, 4, 7, 10], [0, 1, 3, 4, 7, 9, 10]),
    '11': t('M11', [0, 4, 5, 10], MIXOLYDIAN), '9#11': t('M9s11', [0, 2, 4, 6, 10], LYDIAN_DOM), '13': t('M13', [0, 4, 5, 7, 9, 10], MIXOLYDIAN),
    maj7: t('Mmaj7', [0, 4, 7, 11], MAJOR_SCALE), maj7b5: t('Mmaj7b5', [0, 4, 6, 11], AUG_MAJ), 'maj7#5': t('Mmaj7s5', [0, 4, 8, 11], AUG_MAJ),
    maj9: t('Mmaj9', [0, 2, 4, 7, 11], MAJOR_SCALE), maj11: t('Mmaj11', [0, 4, 5, 7, 11], MAJOR_SCALE), maj13: t('Mmaj13', [0, 4, 5, 9, 11], MAJOR_SCALE),
    m6: t('m6', [0, 3, 7, 9], MINOR_MAJ), m7: t('m7', [0, 3, 7, 10], DORIAN), m7b5: t('m7b5', [0, 3, 6, 10], [0, 2, 3, 5, 6, 8, 10]),
    m9: t('m9', [0, 2, 3, 7, 10], DORIAN), m69: t('m69', [0, 2, 3, 7, 9], MINOR_MAJ), m11: t('m11', [0, 2, 3, 5, 10], DORIAN),
    mmaj7: t('mmaj7', [0, 3, 7, 11], MINOR_MAJ), mmaj7b5: t('mmaj7b5', [0, 3, 6, 11], [0, 2, 3, 5, 6, 8, 11]), mmaj9: t('mmaj9', [0, 2, 3, 11], MINOR_MAJ),
    mmaj11: t('mmaj11', [0, 3, 5, 7, 11], MINOR_MAJ), add9: t('Madd9', [0, 2, 4, 7], MAJOR_SCALE), madd9: t('madd9', [0, 2, 3, 7], MINOR_MAJ),
  };
})();

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'DB', 'D', 'EB', 'E', 'F', 'GB', 'G', 'AB', 'A', 'BB', 'B'];

interface EngineChord {
  readonly root: number;
  readonly type: string;
  readonly steps: readonly number[];
  readonly scale: readonly number[];
}

/** A chord symbol as the engine reads it (Chord(std::string)): its root, then the type named by the letters after it
 *  (a bass note after "/" is not read). Throws for a symbol or type the engine does not know. */
function engineChord(symbol: string): EngineChord {
  const m = /([A-Ga-g][#b]?)([A-Za-z0-9#]*)/u.exec(symbol);
  if (!m) throw new PartNotesError('pattern_not_notes', `The chord "${symbol}" has no root the playback engine can read.`);
  const name = m[1]!.toUpperCase();
  const root = SHARPS.indexOf(name) >= 0 ? SHARPS.indexOf(name) : FLATS.indexOf(name);
  const type = CHORD_TYPES[m[2]!];
  if (root < 0 || type === undefined) throw new PartNotesError('pattern_not_notes', `The chord "${symbol}" is not one the playback engine knows.`);
  return { root, ...type };
}

const pc = (midi: number) => midi % 12;
const inChord = (c: EngineChord, midi: number) => c.steps.some((s) => pc(c.root + s) === pc(midi));
const inScale = (c: EngineChord, midi: number, pentatonic: boolean) =>
  c.scale.filter((s) => !pentatonic || (s !== 5 && s !== 11)).some((s) => pc(c.root + s) === pc(midi));
const sameChord = (a: EngineChord, b: EngineChord | undefined) => b !== undefined && a.root === b.root && a.type === b.type;

/** Chord::findNotes / findScaleNotes: `count` notes from `base` up, down, or around it (center: sorted). */
function findNotes(base: number, direction: 'up' | 'down' | 'center', count: number, test: (midi: number) => boolean, scale: boolean): number[] {
  const out: number[] = [];
  let offset = 0;
  while (out.length < count) {
    if (test(base + offset)) out.push(base + offset);
    if (direction === 'up') offset++;
    else if (direction === 'down') offset--;
    else {
      // findNotes looks below first (0, -1, 1, -2 …), findScaleNotes above first (0, 1, -1, 2 …)
      offset = -offset;
      if (scale ? offset >= 0 : offset <= 0) offset += scale ? 1 : -1;
    }
  }
  return direction === 'center' ? out.sort((a, b) => a - b) : out;
}

/** The chord under `time` beats into bar `bar` of the section (getChordAtTime); undefined past the section's end. */
function chordAt(chords: readonly (readonly string[])[], bar: number, time: number): EngineChord | undefined {
  while (time >= BEATS_PER_BAR) {
    time -= BEATS_PER_BAR;
    bar++;
  }
  if (bar >= chords.length) return undefined;
  const symbol = chords[bar]![Math.trunc(time)];
  if (symbol === undefined) throw new PartNotesError('pattern_not_notes', `Bar ${bar + 1} of the section has no chord on beat ${Math.trunc(time) + 1}.`);
  return engineChord(symbol);
}

/** The pitches one chord-relative event plays over `chord` (getChordNotes, getRelativeNote), before the sound's octave
 *  adjustment. */
function relativePitches(ev: PartEvent, chord: EngineChord, keyRoot: number, scaleNotes: boolean, pentatonic: boolean, where: string): number[] {
  if (ev.type === 'chord') {
    const voicing = ev.chordType;
    const at = (octave: number) => keyRoot + octave * 12 + 12;
    const tones = (base: number, direction: 'up' | 'down', count: number) => findNotes(base, direction, count, (m) => inChord(chord, m), false);
    const everyOther = (ns: number[]) => ns.filter((_, i) => i % 2 === 0);
    switch (voicing) {
      case 'pianoLeftHand': return tones(at(3), 'up', 3);
      case 'pianoRightHand':
      case 'oneOctaveHigh': return tones(at(5), 'down', 3);
      case 'oneOctaveMid': return tones(at(4), 'down', 3);
      case 'oneOctaveLow': return tones(at(3), 'down', 3);
      case 'twoOctavesHigh': return everyOther(tones(at(5), 'down', 6));
      case 'twoOctavesMid': return everyOther(tones(at(4), 'down', 6));
      case 'twoOctavesLow': return everyOther(tones(at(3), 'down', 6));
      default: throw new PartNotesError('pattern_not_notes', `${where}: a chord with the voicing "${String(voicing)}", which the playback engine does not know.`);
    }
  }
  // noteRelative
  if (typeof ev.distanceFromMiddleC !== 'number') throw new PartNotesError('pattern_not_notes', `${where}: a note walked along the chord (octave, direction, note), which cannot be written out note by note.`);
  const base = 60 + ev.distanceFromMiddleC;
  return scaleNotes ? findNotes(base, 'center', 1, (m) => inScale(chord, m, pentatonic), true) : findNotes(base, 'center', 1, (m) => inChord(chord, m), false);
}

/**
 * Every note `track` plays in `section`, as written in the song (beats from the section start; pitches before the
 * sound's octave adjustment), with the events they come from: explicit notes as they are, chord-relative ones resolved
 * as the playback engine resolves them. A section where the track is switched off plays nothing.
 */
export function partEventsOf(song: Song, track: string, section: string): PlacedPartNote[] {
  const seg = song.songStructure.find((s) => s.name === section);
  if (!seg) throw new PartNotesError('unknown_section', `The song has no section ${section}.`);
  const payload = song.arrangement[section];
  if (payload?.instruments?.[track] !== true) return [];
  const override = payload.overrides?.[track] as { bars?: readonly Bar[]; scale?: unknown } | undefined;
  const pattern = override?.bars ?? [];
  if (pattern.length === 0) return [];
  const chords = seg.bars.map((b) => b.chords.map(String));
  const keyRoot = engineChord(song.key).root;
  const pentatonic = override?.scale === 'pentatonic';
  const out: PlacedPartNote[] = [];
  for (let bar = 0; bar < seg.bars.length; bar++) {
    const notes = pattern[bar % pattern.length]?.notes ?? {};
    const keys = Object.keys(notes).sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));
    for (const key of keys) {
      const time = Number.parseFloat(key);
      if (!Number.isFinite(time)) throw new PartNotesError('pattern_not_notes', `${track} in ${section}: the beat key "${key}" is not a number.`);
      const events = notes[key] ?? [];
      events.forEach((ev, index) => {
        const where = `${track} in ${section}, bar ${bar + 1}, beat ${time + 1}`;
        if (ev.type === 'note') {
          if (typeof ev.note !== 'number' || !Number.isInteger(ev.note)) throw new PartNotesError('pattern_not_notes', `${where}: a note without a MIDI number (${JSON.stringify(ev.note)}).`);
          out.push({ start: bar * BEATS_PER_BAR + time, event: ev });
          return;
        }
        if (ev.type !== 'noteRelative' && ev.type !== 'chord') {
          throw new PartNotesError('pattern_not_notes', `${track} plays a ${String(ev.type)} pattern in ${section}, which the engine expands itself: its notes cannot be written out one by one.`);
        }
        // Tonal.h buildTonalNotes: the note broken where the chord changes (the adapter gives these events a length
        // of 1 beat when they have none: packages/engine-adapter/src/index.ts tonalBarsFromBrainBars, the
        // `const duration = … : 1` at line 2138)
        const length = typeof ev.duration === 'number' ? ev.duration : 1;
        let noteStart = time;
        let left = length;
        while (left > 0) {
          let breaks = noteStart < 0 ? 0 : noteStart;
          const chord = chordAt(chords, bar, breaks);
          if (chord === undefined) break;
          breaks = Math.trunc(breaks);
          do breaks += 1;
          while (breaks - noteStart < left && sameChord(chord, chordAt(chords, bar, breaks)));
          const duration = Math.min(breaks - noteStart, length);
          // tools.js: scale notes only off the beat, long enough, in a slot of several notes, on its first note
          const scaleNotes = noteStart % 1 !== 0 && (noteStart % 0.5 !== 0 || duration >= 0.5) && events.length > 1 && index === 0;
          for (const midi of relativePitches(ev, chord, keyRoot, scaleNotes, pentatonic, where)) {
            out.push({ start: bar * BEATS_PER_BAR + noteStart, event: { type: 'note', note: midi, duration } });
          }
          noteStart = breaks;
          left -= duration;
        }
      });
    }
  }
  return out;
}

/** Beats rounded to a millionth (sums of beat keys). */
export const roundBeats = (x: number) => Math.round(x * 1e6) / 1e6;
export const partNoteMidi = (p: PlacedPartNote) => p.event.note as number;
/** A note event's length as it is played (the adapter's 1 beat for an event without one: engine-adapter
 *  tonalBarsFromBrainBars, packages/engine-adapter/src/index.ts line 2138). */
export const partNoteDuration = (p: PlacedPartNote) => (typeof p.event.duration === 'number' ? p.event.duration : 1);

/** Every note `track` plays in `section` (beats from the section start, the MIDI notes stored in the song), in time
 *  order: what the piano roll shows and the edits below change. */
export function partNotesOf(song: Song, track: string, section: string): PartNote[] {
  return partEventsOf(song, track, section)
    .map((p) => ({ start: roundBeats(p.start), duration: roundBeats(partNoteDuration(p)), midi: partNoteMidi(p) }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
}


/** What the piano roll of `track` in `section` edits: its notes, or why they are shown read-only (a pattern the
 *  engine expands, a note walked along the chord, a chord the engine does not know; the roll then shows the engine's
 *  notes). Undefined for a track that does not take notes (partTrackRefusal). Other errors are thrown. */
export function editablePart(song: Song, track: string, section: string): { readonly notes: PartNote[] } | { readonly readOnly: string } | undefined {
  if (partTrackRefusal(song, track) !== undefined) return undefined;
  try {
    return { notes: partNotesOf(song, track, section) };
  } catch (err) {
    if (err instanceof PartNotesError && err.code === 'pattern_not_notes') return { readOnly: err.message };
    throw err;
  }
}
