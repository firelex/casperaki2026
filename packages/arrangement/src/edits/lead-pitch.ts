// A lead note moved up or down (owner 2026-12-11: "Moving notes vertically should be allowed without invalidating
// anything"): only the note's pitch changes where the section's melody is kept. Its start, length, word and phonemes,
// the recorded lyrics and their rhythm all stay; what Sing sang there (sungAs) stays the record of the take as sung.

import { beatsPerBar, type Song } from '@casperaki/song-schema';
import { PICKUP_MAX_BEATS } from '@casperaki/song-schema/pickup';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { CHOSEN_MELODIES_PARAM, chosenMelodiesOf, type ChosenMelodies } from '../vocals/catchy/choose.js';
import { CHILDREN_TUNES_PARAM, storedChildrenTunes } from '../vocals/catchy/children-tunes.js';
import { isChildren } from '../vocals/catchy/children-rules.js';
import type { GenerateParams } from '../context.js';
import { SECTION_PICKUP_BEATS } from '../vocals/recut.js';
import { PLAYED_MELODY_PARAM, playedMelodyOf, SUNG_MELODY_PARAM, sungMelodyOf } from '../vocals/sung-melody.js';
import { lyricLines } from '../vocals/lyric-lines.js';
import { HELD_NOTES_PARAM, heldNotesOf, LYRIC_LINE_STARTS_PARAM, lyricLineStartsOf, writtenLyricsOf } from '../vocals/written-lyrics.js';
import { generatorParams, TrackEditError } from './track-edits.js';
import { LEAD_VOCAL_TRACK, spliceVocalSections } from './vocal-edits.js';
import { carryNoteLevels } from './note-levels.js';
import { timeSignatureOf } from '@casperaki/song-schema/time-signature';

const EPS = 1e-6;

/** How far before `section` its lead may start (owner 2026-12-13, pickups): a bar, except in the song's first section
 *  (nothing comes before it). */
function pickupRoom(working: Song, section: string): number {
  return working.songStructure[0]?.name === section ? 0 : PICKUP_MAX_BEATS;
}
/** How far before its sections a chosen melody's part may start (its pickup: recut.ts SECTION_PICKUP_BEATS), none where
 *  the part's type opens the song. */
function chosenPickupRoom(working: Song, type: string): number {
  return working.songStructure[0] !== undefined && segmentType(working.songStructure[0].name) === type ? 0 : SECTION_PICKUP_BEATS;
}
/** A children's song's tune follows a hand edit of the notes it is sung from (children-tunes.ts): an edit to the type's
 *  own part (`verse`, before words) or to its first part in song order (verse1) stores that part's new notes as the
 *  type's tune, so the next Write lyrics sings them in every verse; an edit to a later verse stays with that verse. */
function followTune(working: Song, base: GenerateParams, inner: Record<string, unknown>, chosen: ChosenMelodies, part: string): void {
  if (!isChildren(base.genre)) return;
  const type = segmentType(part);
  const first = working.songStructure.find((s) => segmentType(s.name) === type && s.name in chosen)?.name;
  if (part !== type && part !== first) return;
  const edited = (inner[CHOSEN_MELODIES_PARAM] as ChosenMelodies)[part];
  if (!edited) throw new Error(`lead edit: the children's song's ${part} melody is not recorded after the edit`);
  inner[CHILDREN_TUNES_PARAM] = { ...storedChildrenTunes(base.params), [type]: edited };
}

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
  const per = beatsPerBar(timeSignatureOf(working));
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
  const at = start % (melody.bars * per);
  const was = melody.notes.find((n) => Math.abs(n.start - at) < EPS);
  if (!was) throw noNote();
  const next = { ...chosen, [part]: { ...melody, notes: moved(melody.notes, at) } };
  // The parts of the other sections of this kind (verse2 for verse1): their note at the same place, when it was the
  // same pitch, moves too.
  const kin = Object.keys(chosen).filter((other) => other !== part && segmentType(other) === segmentType(part));
  for (const other of kin) {
    const m = chosen[other]!;
    const there = start % (m.bars * per);
    const same = m.notes.find((n) => Math.abs(n.start - there) < EPS);
    if (same && same.midi === was.midi) next[other] = { ...m, notes: moved(m.notes, there) };
  }
  inner[CHOSEN_MELODIES_PARAM] = next;
  followTune(working, base, inner, chosen, part);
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
function setLeadTimingNotes(working: Song, edit: { readonly section: string; readonly start: number; readonly to: number; readonly duration: number }): Song {
  const per = beatsPerBar(timeSignatureOf(working));
  const { section, start, to, duration } = edit;
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (!Number.isFinite(to) || !Number.isFinite(duration) || !(duration > 0)) throw new TrackEditError(400, 'bad_note', `A note must start somewhere and last longer than nothing (start ${to}, length ${duration}).`);
  const base = generatorParams(working);
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  const retimed = <N extends { readonly start: number; readonly duration: number }>(notes: readonly N[], at: number, shift: number, span: number, room = 0): N[] => {
    const i = notes.findIndex((n) => Math.abs(n.start - at) < EPS);
    if (i < 0) throw new TrackEditError(400, 'no_note', `${section} has no lead note starting at beat ${start}.`);
    const from = at + shift;
    const prev = notes[i - 1];
    const next = notes[i + 1];
    if (from < -room - EPS || from + duration > span + EPS) throw new TrackEditError(400, 'note_outside', `The note would run from beat ${to} to ${to + duration}, outside ${section}.`);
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
  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * per;

  for (const key of [PLAYED_MELODY_PARAM, SUNG_MELODY_PARAM]) {
    const of = key === PLAYED_MELODY_PARAM ? playedMelodyOf(base.params) : sungMelodyOf(base.params);
    if (!(section in of)) continue;
    inner[key] = { ...of, [section]: retimed(of[section]!, start, to - start, sectionBeats, pickupRoom(working, section)) };
    return spliceVocalSections(working, { ...base, params: inner }, (name) => name === section);
  }

  const chosen = chosenMelodiesOf(base.params);
  const type = segmentType(section);
  const part = section in chosen ? section : type in chosen ? type : undefined;
  if (part === undefined) throw new TrackEditError(400, 'no_melody', `${section} has no melody of its own to change a note of.`);
  const melody = chosen[part]!;
  const pattern = melody.bars * per;
  // within the pattern the section repeats: the same shift, from the note's place in it
  const at = start % pattern;
  const notes = retimed(melody.notes, at, to - start, pattern, chosenPickupRoom(working, type));
  inner[CHOSEN_MELODIES_PARAM] = { ...chosen, [part]: { ...melody, notes } };
  followTune(working, base, inner, chosen, part);
  const sings = (name: string) => name === part || (part === segmentType(name) && !(name in chosen));
  const only = (name: string) => !(name in playedMelodyOf(base.params)) && !(name in sungMelodyOf(base.params)) && sings(name);
  keepLyricLines(working, inner, base.params, only, melody.notes, notes, pattern);
  return spliceVocalSections(working, { ...base, params: inner }, only);
}

/**
 * The song with several lead notes of `section` (their starts, beats from the section start) moved together
 * (owner 2026-12-12: select several notes in the piano roll and move them): `rows` semitones up (or down, below 0), or
 * `shift` beats later (or earlier). One edit, so one re-render and one undo. What moves with them is as for one note:
 * setLeadPitch for a pitch (the other verses' notes at the same places, where they had the same pitch), setLeadTiming for
 * time (the notes before and after the group are shortened to fit, keeping MIN_NEIGHBOUR beats). Notes moved in time
 * must follow one another (a run of notes, as a selection in the piano roll gives). Refused (400): an unknown section,
 * no notes, a start with no note, a pitch outside 0 to 127, both or neither of rows and shift, a run with gaps, a group
 * that would leave its section (or pattern) or leave a neighbour too short.
 */
function moveLeadNotesNotes(working: Song, edit: { readonly section: string; readonly starts: readonly number[]; readonly rows: number; readonly shift: number }): Song {
  const per = beatsPerBar(timeSignatureOf(working));
  const { section, starts, rows, shift } = edit;
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (starts.length === 0) throw new TrackEditError(400, 'no_note', 'No notes to move.');
  if (!Number.isInteger(rows) || !Number.isFinite(shift)) throw new TrackEditError(400, 'bad_move', `Notes move by whole semitones and by a number of beats (got ${rows} and ${shift}).`);
  if ((rows !== 0) === (Math.abs(shift) > EPS)) throw new TrackEditError(400, 'bad_move', 'Notes move either up or down, or in time, one at a time.');
  const base = generatorParams(working);
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  const indices = (notes: readonly { readonly start: number }[], ats: readonly number[]): number[] => {
    const out = [...new Set(ats.map((at) => {
      const i = notes.findIndex((n) => Math.abs(n.start - at) < EPS);
      if (i < 0) throw new TrackEditError(400, 'no_note', `${section} has no lead note starting at beat ${at}.`);
      return i;
    }))].sort((a, b) => a - b);
    return out;
  };
  const pitched = <N extends { readonly midi: number }>(notes: readonly N[], idx: readonly number[]): N[] =>
    notes.map((n, k) => {
      if (!idx.includes(k)) return n;
      const midi = n.midi + rows;
      if (midi < 0 || midi > 127) throw new TrackEditError(400, 'bad_pitch', `A note would go to ${midi}, outside the MIDI notes (0 to 127).`);
      return { ...n, midi };
    });
  const timed = <N extends { readonly start: number; readonly duration: number }>(notes: readonly N[], idx: readonly number[], span: number, room = 0): N[] => {
    const first = idx[0]!;
    const last = idx[idx.length - 1]!;
    if (last - first + 1 !== idx.length) throw new TrackEditError(400, 'not_together', 'Notes moved in time together must follow one another.');
    const from = notes[first]!.start + shift;
    const end = notes[last]!.start + notes[last]!.duration + shift;
    if (from < -room - EPS || end > span + EPS) throw new TrackEditError(400, 'note_outside', `The notes would run from beat ${from} to ${end}, outside ${section}.`);
    const prev = notes[first - 1];
    const next = notes[last + 1];
    if (prev && from < prev.start + MIN_NEIGHBOUR - EPS) throw new TrackEditError(400, 'notes_overlap', 'The notes would start too early: the note before them would be left too short.');
    if (next && end > next.start + next.duration - MIN_NEIGHBOUR + EPS) throw new TrackEditError(400, 'notes_overlap', 'The notes would run too far: the note after them would be left too short.');
    return notes.map((n, k) => {
      if (k >= first && k <= last) return { ...n, start: n.start + shift };
      if (k === first - 1 && from < n.start + n.duration - EPS) return { ...n, duration: from - n.start };
      if (k === last + 1 && end > n.start + EPS) return { ...n, start: end, duration: n.start + n.duration - end };
      return n;
    });
  };
  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * per;

  for (const key of [PLAYED_MELODY_PARAM, SUNG_MELODY_PARAM]) {
    const of = key === PLAYED_MELODY_PARAM ? playedMelodyOf(base.params) : sungMelodyOf(base.params);
    if (!(section in of)) continue;
    const notes = of[section]!;
    const idx = indices(notes, starts);
    inner[key] = { ...of, [section]: rows !== 0 ? pitched(notes, idx) : timed(notes, idx, sectionBeats, pickupRoom(working, section)) };
    return spliceVocalSections(working, { ...base, params: inner }, (name) => name === section);
  }

  const chosen = chosenMelodiesOf(base.params);
  const type = segmentType(section);
  const part = section in chosen ? section : type in chosen ? type : undefined;
  if (part === undefined) throw new TrackEditError(400, 'no_melody', `${section} has no melody of its own to change a note of.`);
  const melody = chosen[part]!;
  const pattern = melody.bars * per;
  // within the pattern the section repeats: the notes' places in it
  const idx = indices(melody.notes, starts.map((s) => s % pattern));
  const partNotes = rows !== 0 ? pitched(melody.notes, idx) : timed(melody.notes, idx, pattern, chosenPickupRoom(working, type));
  const next = { ...chosen, [part]: { ...melody, notes: partNotes } };
  const changed = new Set([part]);
  if (rows !== 0) {
    // The other verses' parts: their notes at the same places, where they had the same pitch, move too (as setLeadPitch).
    for (const other of Object.keys(chosen).filter((o) => o !== part && segmentType(o) === segmentType(part))) {
      const m = chosen[other]!;
      const same = idx.flatMap((i) => {
        const was = melody.notes[i]!;
        const k = m.notes.findIndex((n) => Math.abs(n.start - (was.start % (m.bars * per))) < EPS);
        return k >= 0 && m.notes[k]!.midi === was.midi ? [k] : [];
      });
      if (same.length > 0) {
        next[other] = { ...m, notes: pitched(m.notes, same) };
        changed.add(other);
      }
    }
  }
  inner[CHOSEN_MELODIES_PARAM] = next;
  followTune(working, base, inner, chosen, part);
  const sings = (name: string) => changed.has(name) || (changed.has(segmentType(name)) && !(name in chosen));
  const only = (name: string) => !(name in playedMelodyOf(base.params)) && !(name in sungMelodyOf(base.params)) && sings(name);
  if (rows === 0) keepLyricLines(working, inner, base.params, only, melody.notes, partNotes, pattern);
  return spliceVocalSections(working, { ...base, params: inner }, only);
}

/**
 * The song with a new lead note in `section` at `start` (beats from the section start), `duration` beats long, at `midi`
 * (owner 2026-12-13: drag on empty space in the piano roll draws a note, as in Reaper). The lead sings one note at a
 * time: a note sounding through `start` is cut there, and the new note ends where the next one starts. Every other note
 * keeps its place, pitch and word. What takes it is as for a note moved in time (setLeadTiming): a played or
 * transcribed melody, that section only (the new note has no word until one is typed); a chosen melody, its part
 * (every chorus, every repeat of its pattern), whose written words are fitted again (a spare note holds a syllable) with
 * the lyric lines kept where they start. Refused (400): an unknown section, a pitch that is not a MIDI note, a length
 * not above 0, a note outside the section (or its pattern), a note already starting there, a note cut shorter than
 * MIN_NEIGHBOUR, no room before the next note.
 */
function addLeadNoteNotes(working: Song, edit: { readonly section: string; readonly start: number; readonly duration: number; readonly midi: number }): Song {
  const per = beatsPerBar(timeSignatureOf(working));
  const { section, start, duration, midi } = edit;
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) throw new TrackEditError(400, 'bad_pitch', `${midi} is not a MIDI note (0 to 127).`);
  if (!Number.isFinite(start) || !Number.isFinite(duration) || !(duration > 0)) throw new TrackEditError(400, 'bad_note', `A note must start somewhere and last longer than nothing (start ${start}, length ${duration}).`);
  const base = generatorParams(working);
  const inner: Record<string, unknown> = { ...(base.params ?? {}) };
  const sectionBeats = working.songStructure.find((s) => s.name === section)!.bars.length * per;
  const added = <N extends { readonly start: number; readonly duration: number; readonly midi: number }>(notes: readonly N[], at: number, span: number, room = 0): { notes: N[]; index: number } => {
    if (at < -room - EPS || at + duration > span + EPS) throw new TrackEditError(400, 'note_outside', `The note would run from beat ${start} to ${start + duration}, outside ${section}.`);
    if (notes.some((n) => Math.abs(n.start - at) < EPS)) throw new TrackEditError(400, 'note_there', `${section} already has a note starting at beat ${start}.`);
    const next = notes.find((n) => n.start > at + EPS);
    const length = next ? Math.min(duration, next.start - at) : duration;
    if (length < MIN_NEIGHBOUR - EPS) throw new TrackEditError(400, 'no_room', `There is no room for a note at beat ${start}: the next note starts too soon.`);
    const out = notes.map((n) => {
      if (n.start < at && n.start + n.duration > at + EPS) {
        if (at - n.start < MIN_NEIGHBOUR - EPS) throw new TrackEditError(400, 'notes_overlap', `The note at beat ${start} would leave the note before it too short.`);
        return { ...n, duration: at - n.start };
      }
      return n;
    });
    const index = out.filter((n) => n.start < at).length;
    out.splice(index, 0, { start: at, duration: length, midi } as N);
    return { notes: out, index };
  };

  for (const key of [PLAYED_MELODY_PARAM, SUNG_MELODY_PARAM]) {
    const of = key === PLAYED_MELODY_PARAM ? playedMelodyOf(base.params) : sungMelodyOf(base.params);
    if (!(section in of)) continue;
    inner[key] = { ...of, [section]: added([...of[section]!].sort((a, b) => a.start - b.start), start, sectionBeats, pickupRoom(working, section)).notes };
    return spliceVocalSections(working, { ...base, params: inner }, (name) => name === section);
  }

  const chosen = chosenMelodiesOf(base.params);
  const type = segmentType(section);
  const part = section in chosen ? section : type in chosen ? type : undefined;
  if (part === undefined) throw new TrackEditError(400, 'no_melody', `${section} has no melody of its own to add a note to.`);
  const melody = chosen[part]!;
  const pattern = melody.bars * per;
  // within the pattern the section repeats: the note's place in it
  // (a note drawn before the section is refused on a chosen melody: its written lyrics would gain a syllable's note
  // their lines cannot take; its notes may be moved there)
  const { notes, index } = added(melody.notes, start % pattern, pattern);
  inner[CHOSEN_MELODIES_PARAM] = { ...chosen, [part]: { ...melody, notes } };
  followTune(working, base, inner, chosen, part);
  const sings = (name: string) => name === part || (part === segmentType(name) && !(name in chosen));
  const only = (name: string) => !(name in playedMelodyOf(base.params)) && !(name in sungMelodyOf(base.params)) && sings(name);
  // the old notes in their new places (the new one aside), in the same order as before
  keepLyricLines(working, inner, base.params, only, melody.notes, notes.filter((_, k) => k !== index), pattern, notes[index]!.start);
  return spliceVocalSections(working, { ...base, params: inner }, only);
}

/**
 * Lead notes of a chosen melody's part moved in time (`before` → `after`, the same notes in the same order, the part
 * `pattern` beats long): every section singing it with written lyrics keeps its lyric lines, their starts recorded
 * (LYRIC_LINE_STARTS_PARAM) and moved with their first notes, so the words stay on their notes (owner 2026-12-12: an
 * upbeat dragged earlier fell into the line before, whose words then no longer fitted). Into `inner`.
 */
function keepLyricLines(
  working: Song,
  inner: Record<string, unknown>,
  params: Readonly<Record<string, unknown>> | undefined,
  sings: (section: string) => boolean,
  before: readonly { readonly start: number }[],
  after: readonly { readonly start: number }[],
  pattern: number,
  added?: number,
): void {
  const per = beatsPerBar(timeSignatureOf(working));
  const written = writtenLyricsOf(params);
  const kept: Record<string, number[]> = { ...lyricLineStartsOf(params) };
  const held: Record<string, number[]> = { ...heldNotesOf(params) };
  for (const { name, bars: sectionBars } of working.songStructure) {
    if (!sings(name) || !(name in written)) continue;
    const bars = working.arrangement[name]?.overrides?.[LEAD_VOCAL_TRACK]?.bars;
    if (!bars) throw new Error(`${name} has written lyrics but no lead vocal`);
    const moved = (t: number, what: string) => {
      const repeat = Math.floor(t / pattern + EPS);
      const at = t - repeat * pattern;
      const k = before.findIndex((n) => Math.abs(n.start - at) < EPS);
      if (k < 0) throw new Error(`${name}: ${what} at beat ${t} is on no note of its melody`);
      return repeat * pattern + after[k]!.start;
    };
    kept[name] = lyricLines(bars, timeSignatureOf(working)).slice(1).map((line) => moved(line[0]!.start, 'its lyric line starting'));
    // The notes drawn by hand move with their notes; a new one is held in every repeat of the pattern.
    const marks = (held[name] ?? []).map((t) => moved(t, 'a held note'));
    if (added !== undefined) for (let t = added; t < sectionBars.length * per - EPS; t += pattern) marks.push(t);
    if (marks.length > 0) held[name] = marks.sort((a, b) => a - b);
  }
  inner[LYRIC_LINE_STARTS_PARAM] = kept;
  if (Object.keys(held).length > 0) inner[HELD_NOTES_PARAM] = held;
}

/** setLeadTiming with the note levels moved with their notes (carryNoteLevels). */
export function setLeadTiming(working: Song, edit: Parameters<typeof setLeadTimingNotes>[1]): Song {
  return carryNoteLevels(working, setLeadTimingNotes(working, edit));
}

/** moveLeadNotes with the note levels moved with their notes (carryNoteLevels). */
export function moveLeadNotes(working: Song, edit: Parameters<typeof moveLeadNotesNotes>[1]): Song {
  return carryNoteLevels(working, moveLeadNotesNotes(working, edit));
}

/** addLeadNote with the note levels moved with their notes (carryNoteLevels). */
export function addLeadNote(working: Song, edit: Parameters<typeof addLeadNoteNotes>[1]): Song {
  return carryNoteLevels(working, addLeadNoteNotes(working, edit));
}
