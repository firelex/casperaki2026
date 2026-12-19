// How far a melody is from what makes its genre's songs catchy (lower is better): its measures against the genre's
// habits, moved by the song's strategy; how well its notes carry the words; how much had to be repaired; and the lift:
// the verse lies 3 to 5 semitones under the chorus, and nothing goes over the chorus's top note. (Measured 2026-12-04:
// our choruses lay level with their verses, the transcribed hits' 4 semitones above.)

import { parseChord } from '@casperaki/music-theory';

import type { Habit, SungType } from './habits.js';
import { COMMON_TIME_GRID, lineEndingsOn, measureMelodyOn, measureRhythm, NOTE_KINDS, noteKind, type ChordShape, type Measure, type MelodyGrid, type MelodyNote, type NoteKind } from './measure.js';
import type { KindShares, PitchHabits, RhythmHabits } from './phrasing-habits.js';
import type { RepairPhrasing } from './repair.js';
import { STRATEGY_SHIFT, type Strategy } from './strategy.js';

/** Semitones the chorus's average pitch lies above each other section's. */
export const LIFT = { verse: { min: 3, max: 5 }, preChorus: { min: 0, max: 4 }, bridge: { min: 0, max: 4 } } as const;
const PER_SEMITONE_OFF_LIFT = 1.5;
const PER_SEMITONE_OVER_PEAK = 4;
const REPAIRED = 10;
/** A measure this many standard deviations off its target is still typical. */
const TYPICAL = 0.5;
const MOST_PER_MEASURE = 4;

export interface CostInput {
  readonly notes: readonly MelodyNote[];
  readonly bars: number;
  readonly type: SungType;
  /** None for a melody that is the style's own. */
  readonly habits: Readonly<Partial<Record<Measure, Habit>>>;
  readonly strategy: Strategy;
  /** recutFit, summed over the section. */
  readonly wordFit?: number;
  /** The share of notes the repair changed (0..1). */
  readonly repairedShare: number;
  readonly chorus?: { readonly mean: number; readonly peak: number };
  /** A genre with a melody profile (profile-rules.ts): the lift drawn for this song, in place of LIFT[type], and whether the
   *  section may go over the chorus's top note (a verse level with its chorus or above it). */
  readonly lift?: { readonly min: number; readonly max: number };
  readonly overPeak?: boolean;
  /** A melody profile's register rule: the weight drawn for this melody (scales the lift's cost). */
  readonly liftWeight?: number;
}

/** The average pitch, weighing every note the same, and the top note. */
export function register(notes: readonly Pick<MelodyNote, 'midi'>[]): { readonly mean: number; readonly peak: number } {
  return { mean: notes.reduce((a, n) => a + n.midi, 0) / notes.length, peak: Math.max(...notes.map((n) => n.midi)) };
}

/** What a line ending costs on another kind than the one drawn for it (phrasing). */
const ENDING_WEIGHT = 2;
/** The section's last line counts this many times another's. */
const LAST_LINE = 2;
/** Enough held notes for any section. */
const HELD_DRAWS = 64;

const shapes = new Map<string, ChordShape>();
const shapeOf = (symbol: string): ChordShape => {
  let s = shapes.get(symbol);
  if (!s) shapes.set(symbol, (s = parseChord(symbol)));
  return s;
};

/** A section's draws from the precedents' habits (songs with phrasing): the kind each line ends on, which held notes
 *  may sit off their chord, and the leap habits. Drawn, not the commonest every time, so a style's songs end their lines
 *  as variously as its own songs do (a fixed target put 55% of Short and sweet verse endings on the root against 40%). */
export function drawPhrasing(habits: PitchHabits, type: SungType, lines: number, tonic: number, rng: { pickWeighted<T>(items: readonly T[], weights: readonly number[]): T; next(): number }): RepairPhrasing {
  const draw = (s: KindShares['kind']) => rng.pickWeighted(NOTE_KINDS, NOTE_KINDS.map((k) => s[k]));
  const held = habits.held[type].kind;
  const off = held.colour + held.leaning + held.early;
  return {
    tonic,
    endings: { last: draw(habits.endings[type].last.kind), lines: Array.from({ length: lines }, () => draw(habits.endings[type].other.kind)) },
    heldOff: Array.from({ length: HELD_DRAWS }, () => rng.next() < off),
    leaps: habits.leaps,
  };
}

/** The share of the melody's line endings (measure.ts lineEndings) of another kind than drawn, times ENDING_WEIGHT, the
 *  section's last line weighing LAST_LINE times another (`leaning` and `colour` count as one: both sit off the chord). */
export function endingCost(notes: readonly MelodyNote[], bars: number, chordAt: (beat: number) => string, drawn: RepairPhrasing): number {
  return endingCostOn(COMMON_TIME_GRID, notes, bars, chordAt, drawn);
}

/** endingCost on the grid's lines. */
export function endingCostOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number, chordAt: (beat: number) => string, drawn: RepairPhrasing): number {
  const wanted = drawn.endings;
  if (!wanted) return 0;
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const ends = lineEndingsOn(grid, sorted, bars);
  if (ends.length === 0) return 0;
  const same = (a: NoteKind, b: NoteKind) => a === b || (a !== 'early' && b !== 'early' && ['colour', 'leaning'].includes(a) && ['colour', 'leaning'].includes(b));
  let sum = 0;
  let weight = 0;
  ends.forEach(({ index, line }, i) => {
    const last = i === ends.length - 1;
    const kind = noteKind(sorted, index, (b) => shapeOf(chordAt(b)), drawn.tonic).kind;
    sum += (last ? LAST_LINE : 1) * Number(!same(kind, last ? wanted.last : wanted.lines[line % wanted.lines.length]!));
    weight += last ? LAST_LINE : 1;
  });
  return (ENDING_WEIGHT * sum) / weight;
}

/** How far a melody's rhythm is from its precedents' near its tempo (songs with phrasing; owner 2026-12-05: "it often
 *  leads to just a series of eighth notes"): per habit, as melodyCost weighs a measure, times RHYTHM_WEIGHT. */
const RHYTHM_WEIGHT = 1;
export function rhythmCost(notes: readonly MelodyNote[], bars: number, habits: RhythmHabits): number {
  const measured = measureRhythm(notes, bars);
  let cost = 0;
  for (const [m, h] of Object.entries(habits.measures) as [keyof typeof measured, { mean: number; sd: number }][]) {
    cost += RHYTHM_WEIGHT * Math.min(MOST_PER_MEASURE, Math.max(0, Math.abs(measured[m] - h.mean) / h.sd - TYPICAL) ** 2);
  }
  return cost;
}

export function melodyCost(c: CostInput): number {
  return melodyCostOn(COMMON_TIME_GRID, c);
}

/** melodyCost on the grid's bars and lines. */
export function melodyCostOn(grid: MelodyGrid, c: CostInput): number {
  const measures = measureMelodyOn(grid, c.notes, c.bars);
  let cost = 0;
  for (const [m, habit] of Object.entries(c.habits) as [Measure, Habit][]) {
    const target = habit.mean + (STRATEGY_SHIFT[c.strategy][m] ?? 0) * habit.sd;
    cost += Math.min(MOST_PER_MEASURE, Math.max(0, Math.abs(measures[m] - target) / habit.sd - TYPICAL) ** 2);
  }
  cost += (c.wordFit ?? 0) / Math.ceil((c.bars * grid.barBeats) / grid.lineBeats) + REPAIRED * c.repairedShare;
  if (c.chorus) {
    const own = register(c.notes);
    if (c.type !== 'chorus') {
      const lift = c.chorus.mean - own.mean;
      const wanted = c.lift ?? LIFT[c.type];
      cost += (c.liftWeight ?? 1) * PER_SEMITONE_OFF_LIFT * Math.max(0, wanted.min - lift, lift - wanted.max);
    }
    if (c.overPeak !== true) cost += PER_SEMITONE_OVER_PEAK * Math.max(0, own.peak - c.chorus.peak);
  }
  return cost;
}
