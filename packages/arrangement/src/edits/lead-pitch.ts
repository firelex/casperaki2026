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
/** The least a neighbour shortened by a lengthened or moved note keeps (beats: a 32nd note). */
const MIN_NEIGHBOUR = 0.125;

/**
 * The song with the lead note that starts at `start` (beats from the section start) of `section` sung at `midi`.
 * Where the section's lead comes from decides what else moves with it, as with its words:
 * - a melody played in from a MIDI keyboard, or a sung melody transcribed back: that section's note only;
 * - a chosen melody (the generator's): its part, so every section singing that part (every chorus) and every repeat
 *   of its pattern inside them; and where sections of the same kind have parts of their own (verse1, verse2), the
 *   note at the same place in theirs when it has the same pitch as the moved one had (owner 2026-12-11: a change in
 *   verse 1 did not carry over to verse 2).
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
  const was = melody.notes.find((n) => Math.abs(n.start - at) < EPS);
  if (!was) throw noNote();
  const next = { ...chosen, [part]: { ...melody, notes: moved(melody.notes, at) } };
  // The parts of the other sections of this kind (verse2 for verse1): their note at the same place, when it was the
  // same pitch, moves too.
  const kin = Object.keys(chosen).filter((other) => other !== part && segmentType(other) === segmentType(part));
  for (const other of kin) {
    const m = chosen[other]!;
    const there = start % (m.bars * BEATS_PER_BAR);
    const same = m.notes.find((n) => Math.abs(n.start - there) < EPS);
    if (same && same.midi === was.midi) next[other] = { ...m, notes: moved(m.notes, there) };
  }
  inner[CHOSEN_MELODIES_PARAM] = next;
  const changed = new Set([part, ...kin.filter((o) => next[o] !== chosen[o])]);
  // The sections singing a changed part: the part's own section, or every section of the type without a part of its own.
  const sings = (name: string) => changed.has(name) || (changed.has(segmentType(name)) && !(name in chosen));
  return spliceVocalSections(working, { ...base, params: inner }, (name) => !(name in playedMelodyOf(base.params)) && !(name in sungMelodyOf(base.params)) && sings(name));
}

/**
 * The song with the lead note that starts at `start` (beats from the section start) of `section` moved to `to` and
 * lasting `duration` beats (owner 2026-12-12: notes moved and lengthened in the piano roll). The note keeps its pitch
 * and its place among the notes, so its word goes with it. What moves with it is as for a pitch (setLeadPitch): a
 * played or transcribed melody, that section's note only; a chosen melody, its part (every chorus, and every repeat of
 * its pattern), but not the other verses' parts, whose words and rhythms are their own. A note reaching into the note
 * before or after it shortens that one to fit (owner 2026-12-12: lengthen one note, then the other fits), which keeps at
 * least MIN_NEIGHBOUR beats. Refused (400): an unknown section, no lead note starting there, a length not above 0, a note
 * that would leave its section (or its pattern) or leave a neighbour shorter than that.
 */
export function setLeadTiming(working: Song, edit: { readonly section: string; readonly start: number; readonly to: number; readonly duration: number }): Song {
  const { section, start, to, duration } = edit;
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (!Number.isFinite(to) || !Number.isFinite(duration) || !(duration > 0)) throw new TrackEditError(400, 'bad_note', `A note must start somewhere and last longer than nothing (start ${to}, length ${duration}).`);
  const base = generatorParams(working);
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  const retimed = <N extends { readonly start: number; readonly duration: number }>(notes: readonly N[], at: number, shift: number, span: number): N[] => {
    const i = notes.findIndex((n) => Math.abs(n.start - at) < EPS);
    if (i < 0) throw new TrackEditError(400, 'no_note', `${section} has no lead note starting at beat ${start}.`);
    const from = at + shift;
    const prev = notes[i - 1];
    const next = notes[i + 1];
    if (from < -EPS || from + duration > span + EPS) throw new TrackEditError(400, 'note_outside', `The note would run from beat ${to} to ${to + duration}, outside ${section}.`);
    const end = from + duration;
    if (prev && from < prev.start + MIN_NEIGHBOUR - EPS) throw new TrackEditError(400, 'notes_overlap', `The note would start too early: the note before it (from beat ${prev.start + (to - from)}) would be left too short.`);
    if (next && end > next.start + next.duration - MIN_NEIGHBOUR + EPS) throw new TrackEditError(400, 'notes_overlap', `The note would run too far: the next note (to beat ${next.start + next.duration + (to - from)}) would be left too short.`);
    return notes.map((n, k) => {
      if (k === i) return { ...n, start: from, duration };
      // a neighbour it reaches into is shortened to fit
      if (k === i - 1 && from < n.start + n.duration - EPS) return { ...n, duration: from - n.start };
      if (k === i + 1 && end > n.start + EPS) return { ...n, start: end, duration: n.start + n.duration - end };
      return n;
    });
  };
  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * BEATS_PER_BAR;

  for (const key of [PLAYED_MELODY_PARAM, SUNG_MELODY_PARAM]) {
    const of = key === PLAYED_MELODY_PARAM ? playedMelodyOf(base.params) : sungMelodyOf(base.params);
    if (!(section in of)) continue;
    inner[key] = { ...of, [section]: retimed(of[section]!, start, to - start, sectionBeats) };
    return spliceVocalSections(working, { ...base, params: inner }, (name) => name === section);
  }

  const chosen = chosenMelodiesOf(base.params);
  const type = segmentType(section);
  const part = section in chosen ? section : type in chosen ? type : undefined;
  if (part === undefined) throw new TrackEditError(400, 'no_melody', `${section} has no melody of its own to change a note of.`);
  const melody = chosen[part]!;
  const pattern = melody.bars * BEATS_PER_BAR;
  // within the pattern the section repeats: the same shift, from the note's place in it
  const at = start % pattern;
  inner[CHOSEN_MELODIES_PARAM] = { ...chosen, [part]: { ...melody, notes: retimed(melody.notes, at, to - start, pattern) } };
  const sings = (name: string) => name === part || (part === segmentType(name) && !(name in chosen));
  return spliceVocalSections(working, { ...base, params: inner }, (name) => !(name in playedMelodyOf(base.params)) && !(name in sungMelodyOf(base.params)) && sings(name));
}
