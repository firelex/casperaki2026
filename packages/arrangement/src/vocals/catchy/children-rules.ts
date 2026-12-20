// The children's melody rules (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Melody"): a toddler sings a
// narrow tune that mostly steps. A children's song's melody is drawn again until it keeps them (choose.ts), and an action
// song's repeated tune leaves the last 2 beats of every 2-bar line empty, for the accompaniment's answer (the action gap).

import { baseGenre, beatsPerBar, beatStrength, splitBeat, type TimeSignature } from '@casperaki/song-schema';

import { COMMON_TIME_GRID, type MelodyGrid } from './measure.js';

/** The widest range a children's melody may span: a ninth. */
export const CHILDREN_MAX_RANGE = 14;
/** Moves of at most this many semitones are steps. */
export const CHILDREN_STEP = 2;
/** The share of moves that must be steps or repeated notes. */
export const CHILDREN_MIN_STEPS = 0.7;
/** Beats left empty at the end of each 2-bar line of an action song's tune. */
export const ACTION_GAP_BEATS = 2;
/** Draws of a children's melody before the rules give up and throw. */
export const CHILDREN_DRAWS = 50;
const EPS = 1e-6;

export interface RuleCheck {
  readonly ok: boolean;
  readonly why?: string;
}

/** Whether the song is a children's song (any of its kinds). */
export const isChildren = (genre: string): boolean => baseGenre(genre) === 'children';

/** A children's melody keeps a range of at most a ninth, and at least 70% of its moves are steps or repeated notes. */
export function childrenMelodyOk(notes: readonly { readonly midi: number }[]): RuleCheck {
  if (notes.length === 0) return { ok: false, why: 'the melody has no notes' };
  const midis = notes.map((n) => n.midi);
  const range = Math.max(...midis) - Math.min(...midis);
  if (range > CHILDREN_MAX_RANGE) return { ok: false, why: `its range is ${range} semitones, wider than a ninth (${CHILDREN_MAX_RANGE})` };
  const moves = midis.slice(1).map((m, i) => Math.abs(m - midis[i]!));
  if (moves.length === 0) return { ok: true };
  const steps = moves.filter((d) => d <= CHILDREN_STEP).length / moves.length;
  if (steps < CHILDREN_MIN_STEPS - EPS) return { ok: false, why: `only ${Math.round(steps * 100)}% of its moves are steps or repeated notes (at least ${CHILDREN_MIN_STEPS * 100}%)` };
  return { ok: true };
}

/** Where the gap after the line holding beat `start` begins: 2 beats before the line's end (or the section's, when the
 *  section ends inside the line). */
const gapFrom = (grid: MelodyGrid, start: number, bars: number): number => Math.min((Math.floor((start + EPS) / grid.lineBeats) + 1) * grid.lineBeats, bars * grid.barBeats) - ACTION_GAP_BEATS;

/** An action song's tune: no note sounds in the last 2 beats of any 2-bar line (a pickup into the next line included), nor
 *  before the section (no pickup into the gap of the line before it). */
export function actionGapsOk(notes: readonly { readonly start: number; readonly duration: number }[], bars: number): RuleCheck {
  return actionGapsOkOn(COMMON_TIME_GRID, notes, bars);
}

/** actionGapsOk on the grid's lines. */
export function actionGapsOkOn(grid: MelodyGrid, notes: readonly { readonly start: number; readonly duration: number }[], bars: number): RuleCheck {
  for (const n of notes) {
    if (n.start < -EPS) return { ok: false, why: `a pickup at beat ${n.start} sings into the gap before the section` };
    if (n.start + n.duration > gapFrom(grid, n.start, bars) + EPS) return { ok: false, why: `the note at beat ${n.start} (${n.duration} beats) sounds in the ${ACTION_GAP_BEATS}-beat gap at the end of line ${Math.floor((n.start + EPS) / grid.lineBeats) + 1}` };
  }
  return { ok: true };
}

/** A rhythm of `bars` bars with the action gap: in each 2-bar line, notes starting in its last 2 beats are left out and
 *  the others end before them. Notes before the start (a lead-in) are left out too. */
export function withActionGaps<T extends { readonly start: number; readonly duration: number }>(notes: readonly T[], bars: number): T[] {
  return withActionGapsOn(COMMON_TIME_GRID, notes, bars);
}

/** withActionGaps on the grid's lines. */
export function withActionGapsOn<T extends { readonly start: number; readonly duration: number }>(grid: MelodyGrid, notes: readonly T[], bars: number): T[] {
  return notes.flatMap((n) => {
    const from = gapFrom(grid, n.start, bars);
    if (n.start < -EPS || n.start >= from - EPS) return [];
    return [{ ...n, duration: Math.min(n.duration, from - n.start) }];
  });
}

/** A tune's rhythm of `bars` bars in the metre `ts` without the pickup it closes on: the notes after its last note on a
 *  strong or medium beat that start in the section's last bar lead into a line the section does not have, so they are
 *  left out and the line ends on that note (held to the section's end). A rhythm with no such note keeps every note. */
export function withoutClosingPickup<T extends { readonly start: number; readonly duration: number }>(ts: TimeSignature, notes: readonly T[], bars: number): T[] {
  const end = bars * beatsPerBar(ts);
  const lastBar = end - beatsPerBar(ts);
  let last = notes.length - 1;
  while (last > 0 && notes[last]!.start >= lastBar - EPS && beatStrength(ts, splitBeat(ts, notes[last]!.start).beat) === 'weak') last--;
  if (last === notes.length - 1 || beatStrength(ts, splitBeat(ts, notes[last]!.start).beat) === 'weak') return [...notes];
  return [...notes.slice(0, last), { ...notes[last]!, duration: end - notes[last]!.start }];
}
