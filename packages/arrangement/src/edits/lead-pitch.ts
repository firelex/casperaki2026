// A lead note moved up or down (owner 2026-12-11: "Moving notes vertically should be allowed without invalidating
// anything"): only the note's pitch changes where the section's melody is kept. Its start, length, word and phonemes,
// the recorded lyrics and their rhythm all stay; what Sing sang there (sungAs) stays the record of the take as sung.

import type { Song } from '@casperaki/song-schema';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { CHOSEN_MELODIES_PARAM, chosenMelodiesOf } from '../vocals/catchy/choose.js';
import { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, sungMelodyOf } from '../vocals/sung-melody.js';
import { generatorParams, TrackEditError } from './track-edits.js';
import { spliceVocalSections } from './vocal-edits.js';

const BEATS_PER_BAR = 4;
const EPS = 1e-6;

/**
 * The song with the lead note that starts at `start` (beats from the section start) of `section` sung at `midi`.
 * Where the section's lead comes from decides what else moves with it, as with its words:
 * - a melody played in from a MIDI keyboard, or a sung melody transcribed back: that section's note only;
 * - a chosen melody (the generator's): its part, so every section singing that part (every chorus) and every repeat
 *   of its pattern inside them.
 * The vocal tracks and the parts that follow the melody are regenerated in those sections. Refused (400): an unknown
 * section, no lead note starting there, a pitch that is not a MIDI note.
 */
export function setLeadPitch(working: Song, edit: { readonly section: string; readonly start: number; readonly midi: number }): Song {
  const { section, start, midi } = edit;
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) throw new TrackEditError(400, 'bad_pitch', `${midi} is not a MIDI note (0 to 127).`);
  const base = generatorParams(working);
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  const noNote = () => new TrackEditError(400, 'no_note', `${section} has no lead note starting at beat ${start}.`);
  const moved = <N extends { readonly start: number; readonly midi: number }>(notes: readonly N[], at: number): N[] => {
    const i = notes.findIndex((n) => Math.abs(n.start - at) < EPS);
    if (i < 0) throw noNote();
    return notes.map((n, k) => (k === i ? { ...n, midi } : n));
  };

  for (const key of [PLAYED_MELODY_PARAM, SUNG_MELODY_PARAM]) {
    const of = key === PLAYED_MELODY_PARAM ? playedMelodyOf(base.params) : sungMelodyOf(base.params);
    if (!(section in of)) continue;
    inner[key] = { ...of, [section]: moved(of[section]!, start) };
    return spliceVocalSections(working, { ...base, params: inner }, (name) => name === section);
  }

  const chosen = chosenMelodiesOf(base.params);
  const type = segmentType(section);
  const part = section in chosen ? section : type in chosen ? type : undefined;
  if (part === undefined) throw new TrackEditError(400, 'no_melody', `${section} has no melody of its own to change a note of.`);
  const melody = chosen[part]!;
  const at = start % (melody.bars * BEATS_PER_BAR);
  inner[CHOSEN_MELODIES_PARAM] = { ...chosen, [part]: { ...melody, notes: moved(melody.notes, at) } };
  // The sections singing this part: the part's own section, or every section of the type without a part of its own.
  const sings = (name: string) => (part === name ? true : part === segmentType(name) && !(name in chosen));
  return spliceVocalSections(working, { ...base, params: inner }, (name) => !(name in playedMelodyOf(base.params)) && !(name in sungMelodyOf(base.params)) && sings(name));
}
