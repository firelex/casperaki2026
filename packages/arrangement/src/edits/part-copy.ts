// Copy a part to other sections (Plan 2 Task 3, 2026-12-14): one track's part in one section given to other sections,
// as it plays there (Nobody knows: bridge1's Synths 2 plays a copy of bridge2's first 8 bars). Each target gets the
// source's first n bars, n the bars asked for or the shorter of the two sections; a target longer than that keeps the
// rest of what it played. The copy is written out as explicit notes (a part played from a generated pattern copies
// the notes it plays: part-notes.ts) and marked hand-written, so Apply chords keeps it as it keeps a drawn part.

import { type PlacedPartNote, type Song } from '@casperaki/song-schema';

import { requireNoteTrack, resolvedPart, withPart } from './part-notes.js';
import { TrackEditError } from './track-edits.js';

const BEATS_PER_BAR = 4;
const EPS = 1e-6;

export interface CopyPartEdit {
  readonly track: string;
  readonly from: string;
  readonly to: readonly string[];
  /** How many bars from the source's start to copy (default: the shorter of the source and each target). */
  readonly bars?: number;
}

interface Target {
  readonly section: string;
  /** Bars copied into it. */
  readonly bars: number;
  /** Its length in bars. */
  readonly length: number;
}

function barsIn(song: Song, section: string, role: 'source' | 'target'): number {
  const seg = song.songStructure.find((s) => s.name === section);
  if (!seg) throw new TrackEditError(400, 'unknown_section', `The song has no section ${section} (the ${role} of the copy).`);
  return seg.bars.length;
}

/** The checked edit: the source's notes and, per target, how many bars it gets. Refused (400): a track whose parts
 *  are not notes, unknown sections, no targets, a target twice or the source as a target, a source that does not
 *  play the track, a part that cannot be written out as notes, a bar count that is not a whole number from 1 to the
 *  length of both sections. */
function planOf(song: Song, edit: CopyPartEdit): { readonly source: PlacedPartNote[]; readonly sourceBars: number; readonly targets: Target[] } {
  const { track, from, to, bars } = edit;
  requireNoteTrack(song, track);
  const sourceBars = barsIn(song, from, 'source');
  if (to.length === 0) throw new TrackEditError(400, 'no_targets', `No section to copy ${track} from ${from} into.`);
  if (to.includes(from)) throw new TrackEditError(400, 'copy_onto_itself', `${from} cannot copy its ${track} part onto itself.`);
  if (new Set(to).size !== to.length) throw new TrackEditError(400, 'target_twice', `A section is named twice among the sections to copy into (${to.join(', ')}).`);
  if (bars !== undefined && (!Number.isInteger(bars) || bars < 1)) throw new TrackEditError(400, 'bad_bars', `The bars to copy must be a whole number of at least 1, not ${bars}.`);
  if (bars !== undefined && bars > sourceBars) throw new TrackEditError(400, 'bad_bars', `${from} has ${sourceBars} bars: it cannot give ${bars}.`);
  const targets = to.map((section) => {
    const length = barsIn(song, section, 'target');
    if (bars !== undefined && bars > length) throw new TrackEditError(400, 'bad_bars', `${section} has ${length} bars: it cannot take ${bars}.`);
    return { section, length, bars: bars ?? Math.min(sourceBars, length) };
  });
  if (song.arrangement[from]?.instruments?.[track] !== true) throw new TrackEditError(400, 'part_not_played', `${from} does not play ${track}: there is no part to copy.`);
  const source = resolvedPart(song, track, from);
  if (source.length === 0) throw new TrackEditError(400, 'part_not_played', `${from} does not play ${track}: there is no part to copy.`);
  return { source, sourceBars, targets };
}

/** A note ended at `end` beats (a held note crossing the last bar copied). */
const endingBy = (n: PlacedPartNote, end: number): PlacedPartNote => {
  const duration = typeof n.event.duration === 'number' ? n.event.duration : 1;
  return n.start + duration > end + EPS ? { start: n.start, event: { ...n.event, duration: end - n.start } } : n;
};

/**
 * The song with `track`'s part in `from` copied into each section of `to`: the source's first n bars as it plays them
 * (n = `bars`, or the shorter of the two sections), the track switched on there, the part marked hand-written; a
 * target longer than n keeps what it played after them. Nothing else changes. Refusals: see planOf.
 */
export function copyPart(song: Song, edit: CopyPartEdit): Song {
  const { source, targets } = planOf(song, edit);
  let out = song;
  for (const t of targets) {
    const end = t.bars * BEATS_PER_BAR;
    const copied = source.filter((n) => n.start < end - EPS).map((n) => endingBy(n, end));
    // the rest of the target: what it played from bar n + 1 on (read from the song before the copy)
    const kept = t.bars < t.length && song.arrangement[t.section]?.instruments?.[edit.track] === true ? resolvedPart(song, edit.track, t.section).filter((n) => n.start >= end - EPS) : [];
    out = withPart(out, edit.track, t.section, [...copied, ...kept]);
  }
  return out;
}

/** What copyPart does, in plain words: per target, how many bars of the source it gets, and what stays. Refusals: as
 *  copyPart. */
export function copyPartSummary(song: Song, edit: CopyPartEdit): string {
  const { sourceBars, targets } = planOf(song, edit);
  const plural = (n: number) => `${n} bar${n === 1 ? '' : 's'}`;
  return targets
    .map((t) => {
      const what = t.bars < sourceBars ? `the first ${plural(t.bars)}` : `the ${plural(t.bars)}`;
      const rest = t.length - t.bars;
      const tail = rest === 0 ? '' : t.bars < sourceBars ? ` (its other ${plural(rest)} stay as they were)` : ` (its first ${plural(t.bars)}; its other ${plural(rest)} stay as they were)`;
      return `Copied ${what} of ${edit.track} in ${edit.from} into ${t.section}${tail}.`;
    })
    .join(' ');
}
