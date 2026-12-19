// Sung notes made quieter (owner 2026-12-13: right-click a note in the piano roll to lower its volume, e.g. for
// "breaks"). The marks live in the generator params (@casperaki/song-schema/note-levels); the sung takes play quieter
// over them, nothing is sung again.

import { lyricSlots, NOTE_LEVEL_MIN_DB, NOTE_LEVELS_PARAM, noteLevelsOfSong, parseSong, type NoteLevel, type NoteLevels, type Song, type VocalBarsLike } from '@casperaki/song-schema';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { TrackEditError } from './track-edits.js';
import { timeSignatureOf } from '@casperaki/song-schema/time-signature';

const EPS = 1e-6;

const leadStarts = (song: Song, section: string): number[] => {
  const bars = song.arrangement[section]?.overrides?.Vocal?.bars;
  return bars ? lyricSlots(bars as VocalBarsLike, timeSignatureOf(song)).map((s) => s.start) : [];
};

/** The song with its note levels replaced (no key when there are none). */
function withLevels(song: Song, levels: NoteLevels): Song {
  const outer = song.generator!.params as Record<string, unknown> & { params?: Record<string, unknown> };
  const { [NOTE_LEVELS_PARAM]: _old, ...inner } = outer.params ?? {};
  const kept = Object.fromEntries(Object.entries(levels).filter(([, marks]) => marks.length > 0));
  const params = Object.keys(kept).length > 0 ? { ...inner, [NOTE_LEVELS_PARAM]: kept } : inner;
  return parseSong({ ...song, generator: { ...song.generator!, params: { ...outer, params } } });
}

/**
 * The song with the lead notes starting at `starts` (beats from the section start) of `section` played `gainDb`
 * quieter (null: at their level again). `everywhere`: also in every other section of its kind, on its notes starting
 * at the same places (a chorus without a note there is left alone). Refused (400): an unknown section, a start with no
 * lead note, a level that is not a cut (below 0, at least NOTE_LEVEL_MIN_DB).
 */
export function setNoteLevel(working: Song, edit: { readonly section: string; readonly starts: readonly number[]; readonly gainDb: number | null; readonly everywhere: boolean }): Song {
  const { section, starts, gainDb, everywhere } = edit;
  if (!working.songStructure.some((s) => s.name === section)) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section}.`);
  if (!working.generator) throw new TrackEditError(400, 'no_generator', 'The song has no generator block to keep note levels in.');
  if (starts.length === 0) throw new TrackEditError(400, 'no_notes', 'No notes to change the level of.');
  if (gainDb !== null && !(gainDb < 0 && gainDb >= NOTE_LEVEL_MIN_DB)) throw new TrackEditError(400, 'bad_level', `A note can only be made quieter, by up to ${-NOTE_LEVEL_MIN_DB} dB (not ${gainDb} dB).`);
  const here = leadStarts(working, section);
  for (const t of starts) if (!here.some((s) => Math.abs(s - t) < EPS)) throw new TrackEditError(400, 'no_note', `${section} has no lead note starting at beat ${t}.`);
  const type = segmentType(section);
  const sections = everywhere ? working.songStructure.map((s) => s.name).filter((n) => segmentType(n) === type) : [section];
  const levels: Record<string, NoteLevel[]> = { ...noteLevelsOfSong(working) };
  for (const name of sections) {
    const theirs = leadStarts(working, name);
    const at = starts.filter((t) => theirs.some((s) => Math.abs(s - t) < EPS));
    if (at.length === 0) continue;
    const rest = (levels[name] ?? []).filter((m) => !at.some((t) => Math.abs(m.start - t) < EPS));
    levels[name] = [...rest, ...(gainDb === null ? [] : at.map((start) => ({ start, gainDb })))].sort((a, b) => a.start - b.start);
  }
  return withLevels(working, levels);
}

/**
 * After an edit that moved lead notes (`after`, from `before`), the note levels moved with their notes: where a
 * section has as many lead notes as before, each mark goes to the note at the same place in order (notes moved in time
 * keep their order); otherwise a mark stays where a note still starts at its beat, and goes with a note that is gone.
 */
export function carryNoteLevels(before: Song, after: Song): Song {
  const levels = noteLevelsOfSong(before);
  if (Object.keys(levels).length === 0) return after;
  const out: Record<string, NoteLevel[]> = {};
  for (const [name, marks] of Object.entries(levels)) {
    const was = leadStarts(before, name);
    const now = leadStarts(after, name);
    out[name] = marks.flatMap((m) => {
      if (was.length === now.length) {
        const k = was.findIndex((s) => Math.abs(s - m.start) < EPS);
        return k < 0 ? [] : [{ start: now[k]!, gainDb: m.gainDb }];
      }
      return now.some((s) => Math.abs(s - m.start) < EPS) ? [m] : [];
    });
  }
  return withLevels(after, out);
}
