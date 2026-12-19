// Sung notes made quieter (owner 2026-12-13: right-click a note in the piano roll to lower its volume, e.g. for
// "breaks"): marks on the lead's notes, kept in the generator params so they move with their notes when notes are
// moved (as held notes do). The sung takes play quieter over the marked notes (engine-adapter audio-clips.ts); nothing
// is sung again. Browser-safe (the web imports it).
import { z } from 'zod';

import { lyricSlots, type VocalBarsLike } from './lyric-lines.js';
import { PICKUP_MAX_BEATS } from './pickup.js';
import type { Song } from './schemas/song.js';
import { timeSignatureOf } from './time-signature.js';

/** Generator params key: section name → its marked notes (start, beats from the section start) and their level. */
export const NOTE_LEVELS_PARAM = 'noteLevels';
/** The quietest a note can be made (dB). */
export const NOTE_LEVEL_MIN_DB = -24;
export const NoteLevelSchema = z.object({ start: z.number().finite().min(-PICKUP_MAX_BEATS), gainDb: z.number().min(NOTE_LEVEL_MIN_DB).lt(0) }).strict();
export const NoteLevelsSchema = z.record(z.string().min(1), z.array(NoteLevelSchema));
export type NoteLevel = z.infer<typeof NoteLevelSchema>;
export type NoteLevels = z.infer<typeof NoteLevelsSchema>;

/** The note levels in generator params (empty when the key is absent). */
export function noteLevelsOf(params: Readonly<Record<string, unknown>> | undefined): NoteLevels {
  const raw = params?.[NOTE_LEVELS_PARAM];
  if (raw === undefined) return {};
  return NoteLevelsSchema.parse(raw);
}

/** A song's note levels (empty without a generator block). */
export function noteLevelsOfSong(song: Pick<Song, 'generator'>): NoteLevels {
  const inner = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  return noteLevelsOf(inner);
}

/** Where marks play, in seconds from the section start: over the note starting at the mark. A mark with no note
 *  starting there (the melody was changed under it) plays nowhere: it marks a note, not a time. */
export function noteLevelSpans(marks: readonly NoteLevel[], notes: readonly { readonly start: number; readonly duration: number }[], bpm: number): { startSec: number; endSec: number; gainDb: number }[] {
  const sec = 60 / bpm;
  return marks.flatMap((m) => {
    const n = notes.find((x) => Math.abs(x.start - m.start) < 1e-6);
    return n === undefined ? [] : [{ startSec: n.start * sec, endSec: (n.start + n.duration) * sec, gainDb: m.gainDb }];
  });
}

/** A section's marks as spans over its lead's notes (seconds from the section start). */
export function sectionNoteLevelSpans(song: Song, section: string): { startSec: number; endSec: number; gainDb: number }[] {
  const marks = noteLevelsOfSong(song)[section];
  if (marks === undefined || marks.length === 0) return [];
  const bars = song.arrangement[section]?.overrides?.Vocal?.bars;
  if (!bars) return [];
  return noteLevelSpans(marks, lyricSlots(bars as VocalBarsLike, timeSignatureOf(song)), song.bpm);
}
