// Chords set for some sections (spec 2026-12-11-midi-keyboard-note-entry: the chords found for a melody played in
// from a MIDI keyboard, or typed): recorded as the sections' given chords (params.chords, applied after every draw),
// and every part of those sections that follows the chords made again over them (the drums keep theirs). The lead keeps its notes: the chords follow the melody here,
// not the other way round.

import { ChordSymbolSchema, pulsesPerBar, type Song, type TimeSignature } from '@casperaki/song-schema';

import { CHORDS_PARAM } from '../chords/index.js';
import { orchestrate } from '../orchestrate/index.js';
import { generatorParams, refuseMusicProgramSong, spliceTrack, TrackEditError } from './track-edits.js';
import { LEAD_VOCAL_TRACK, recordParams } from './vocal-edits.js';
import { timeSignatureOf } from '@casperaki/song-schema/time-signature';

/** Whether a track's notes depend on the chords: every pitched track. The drums and the percussion loops do not, so
 *  Apply chords keeps them as they are, hand edits included (review 2026-12-11, ruling R31). */
/** How many chords a bar may be given: one for the whole bar, one a half (common time, and six-eight's two dotted quarters), or one
 *  a pulse. */
function chordCountsOf(ts: TimeSignature): readonly number[] {
  const pulses = pulsesPerBar(ts);
  if (pulses === 4) return [1, 2, 4];
  return [1, pulses];
}

const followsChords = (def: { readonly instrumentGroup?: string }): boolean =>
  !(def.instrumentGroup?.endsWith('Drums') === true || def.instrumentGroup === 'percussion');

/**
 * The song with `bars` (one chord list per bar: one chord for the whole bar, two for its halves, or one a pulse:
 * chordCountsOf) as the chords of every section in `sections`, stored a chord per pulse as the song's structure holds
 * them, and every track
 * of those sections that follows the chords (not the lead, the drums or a percussion loop) regenerated over them. Refused (400): no sections, a section listed twice or unknown,
 * a bar count that differs from a section's, a bar whose chord count does not divide the bar, a chord that is not a
 * chord symbol.
 */
export function setSectionChords(working: Song, sections: readonly string[], bars: readonly (readonly string[])[]): Song {
  refuseMusicProgramSong(working, 'Change chords');
  if (sections.length === 0) throw new TrackEditError(400, 'no_sections', 'Choose at least one section to set the chords of.');
  if (new Set(sections).size !== sections.length) throw new TrackEditError(400, 'duplicate_section', `A section is listed twice: ${sections.join(', ')}.`);
  for (const name of sections) {
    const seg = working.songStructure.find((s) => s.name === name);
    if (!seg) throw new TrackEditError(400, 'unknown_section', `The song has no section ${name}.`);
    if (seg.bars.length !== bars.length) throw new TrackEditError(400, 'bar_count', `${name} has ${seg.bars.length} bars but ${bars.length} bars of chords were given.`);
  }
  const ts = timeSignatureOf(working);
  const counts = chordCountsOf(ts);
  const pulses = pulsesPerBar(ts);
  const perPulse = bars.map((chords, i) => {
    if (!counts.includes(chords.length)) {
      const allowed = `${counts.slice(0, -1).join(', ')} or ${counts[counts.length - 1]!}`;
      throw new TrackEditError(400, 'bad_bar', `Bar ${i + 1} has ${chords.length} chords: a ${ts} bar takes ${allowed} chords.`);
    }
    const symbols = chords.map((c) => {
      const parsed = ChordSymbolSchema.safeParse(c);
      if (!parsed.success) throw new TrackEditError(400, 'bad_chord', `Bar ${i + 1}: "${c}" is not a chord symbol.`);
      return parsed.data;
    });
    return Array.from({ length: pulses }, (_, b) => symbols[Math.floor((b * symbols.length) / pulses)]!);
  });

  const params = generatorParams(working);
  const given = (params.params?.[CHORDS_PARAM] ?? {}) as Record<string, unknown>;
  const next = { ...params, params: { ...(params.params ?? {}), [CHORDS_PARAM]: { ...given, ...Object.fromEntries(sections.map((s) => [s, perPulse])) } } };
  const generated = orchestrate(next);
  const names = new Set(sections);
  const only = (name: string) => names.has(name);
  let song = working;
  for (const def of working.instrumentDefinitions) {
    if (def.name === LEAD_VOCAL_TRACK || !followsChords(def) || !generated.instrumentDefinitions.some((d) => d.name === def.name)) continue;
    song = spliceTrack(song, generated, def.name, undefined, only);
  }
  const songStructure = song.songStructure.map((seg) => (only(seg.name) ? { ...seg, bars: seg.bars.map((bar, i) => ({ ...bar, chords: [...perPulse[i]!] })) } : seg));
  return recordParams({ ...song, songStructure }, next);
}
