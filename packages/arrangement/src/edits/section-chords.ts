// Chords set for some sections (spec 2026-12-11-midi-keyboard-note-entry: the chords found for a melody played in
// from a MIDI keyboard, or typed): recorded as the sections' given chords (params.chords, applied after every draw),
// and every part of those sections that follows the chords made again over them (the drums keep theirs). The lead keeps its notes: the chords follow the melody here,
// not the other way round. A part whose notes were drawn by hand (part-notes.ts, marked handWritten) keeps them too
// (review 2026-12-14): regenerating it would drop the notes drawn.

import { beatsPerBar } from '@casperaki/music-theory';
import { ChordSymbolSchema, type Song } from '@casperaki/song-schema';

import { CHORDS_PARAM } from '../chords/index.js';
import { orchestrate } from '../orchestrate/index.js';
import { isHandWrittenPart } from './part-notes.js';
import { generatorParams, spliceTrack, TrackEditError } from './track-edits.js';
import { LEAD_VOCAL_TRACK, recordParams } from './vocal-edits.js';

/** Whether a track's notes depend on the chords: every pitched track. The drums and the percussion loops do not, so
 *  Apply chords keeps them as they are, hand edits included (review 2026-12-11, ruling R31). */
const followsChords = (def: { readonly instrumentGroup?: string }): boolean =>
  !(def.instrumentGroup?.endsWith('Drums') === true || def.instrumentGroup === 'percussion');

/**
 * The song with `bars` (one chord list per bar: one chord for the whole bar, two for its halves, or one a beat) as the
 * chords of every section in `sections`, stored a chord per beat as the song's structure holds them, and every track
 * of those sections that follows the chords (not the lead, the drums or a percussion loop) regenerated over them. Refused (400): no sections, a section listed twice or unknown,
 * a bar count that differs from a section's, a bar whose chord count does not divide the bar, a chord that is not a
 * chord symbol.
 */
export function setSectionChords(working: Song, sections: readonly string[], bars: readonly (readonly string[])[]): Song {
  if (sections.length === 0) throw new TrackEditError(400, 'no_sections', 'Choose at least one section to set the chords of.');
  if (new Set(sections).size !== sections.length) throw new TrackEditError(400, 'duplicate_section', `A section is listed twice: ${sections.join(', ')}.`);
  for (const name of sections) {
    const seg = working.songStructure.find((s) => s.name === name);
    if (!seg) throw new TrackEditError(400, 'unknown_section', `The song has no section ${name}.`);
    if (seg.bars.length !== bars.length) throw new TrackEditError(400, 'bar_count', `${name} has ${seg.bars.length} bars but ${bars.length} bars of chords were given.`);
  }
  const beats = beatsPerBar();
  const perBeat = bars.map((chords, i) => {
    if (chords.length === 0 || beats % chords.length !== 0) {
      throw new TrackEditError(400, 'bad_bar', `Bar ${i + 1} has ${chords.length} chords: a bar takes 1, 2 or ${beats} chords.`);
    }
    const symbols = chords.map((c) => {
      const parsed = ChordSymbolSchema.safeParse(c);
      if (!parsed.success) throw new TrackEditError(400, 'bad_chord', `Bar ${i + 1}: "${c}" is not a chord symbol.`);
      return parsed.data;
    });
    return Array.from({ length: beats }, (_, b) => symbols[Math.floor((b * symbols.length) / beats)]!);
  });

  const params = generatorParams(working);
  const given = (params.params?.[CHORDS_PARAM] ?? {}) as Record<string, unknown>;
  const next = { ...params, params: { ...(params.params ?? {}), [CHORDS_PARAM]: { ...given, ...Object.fromEntries(sections.map((s) => [s, perBeat])) } } };
  const generated = orchestrate(next);
  const names = new Set(sections);
  const only = (name: string) => names.has(name);
  let song = working;
  for (const def of working.instrumentDefinitions) {
    if (def.name === LEAD_VOCAL_TRACK || !followsChords(def) || !generated.instrumentDefinitions.some((d) => d.name === def.name)) continue;
    // a part written out note by note (notes drawn on it, part-notes.ts) keeps its notes: they are the user's
    song = spliceTrack(song, generated, def.name, undefined, (s) => only(s) && !isHandWrittenPart(working, s, def.name));
  }
  const songStructure = song.songStructure.map((seg) => (only(seg.name) ? { ...seg, bars: seg.bars.map((bar, i) => ({ ...bar, chords: [...perBeat[i]!] })) } : seg));
  return recordParams({ ...song, songStructure }, next);
}
