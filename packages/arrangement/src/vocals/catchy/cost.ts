// How far a melody is from what makes its genre's songs catchy (lower is better): its measures against the genre's
// habits, moved by the song's strategy; how well its notes carry the words; how much had to be repaired; and the lift:
// the verse lies 3 to 5 semitones under the chorus, and nothing goes over the chorus's top note. (Measured 2026-12-04:
// our choruses lay level with their verses, the transcribed hits' 4 semitones above.)

import type { Habit, SungType } from './habits.js';
import { LINE_BEATS, measureMelody, type Measure, type MelodyNote } from './measure.js';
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
}

/** The average pitch, weighing every note the same, and the top note. */
export function register(notes: readonly Pick<MelodyNote, 'midi'>[]): { readonly mean: number; readonly peak: number } {
  return { mean: notes.reduce((a, n) => a + n.midi, 0) / notes.length, peak: Math.max(...notes.map((n) => n.midi)) };
}

export function melodyCost(c: CostInput): number {
  const measures = measureMelody(c.notes, c.bars);
  let cost = 0;
  for (const [m, habit] of Object.entries(c.habits) as [Measure, Habit][]) {
    const target = habit.mean + (STRATEGY_SHIFT[c.strategy][m] ?? 0) * habit.sd;
    cost += Math.min(MOST_PER_MEASURE, Math.max(0, Math.abs(measures[m] - target) / habit.sd - TYPICAL) ** 2);
  }
  cost += (c.wordFit ?? 0) / Math.ceil((c.bars * 4) / LINE_BEATS) + REPAIRED * c.repairedShare;
  if (c.chorus) {
    const own = register(c.notes);
    if (c.type !== 'chorus') {
      const lift = c.chorus.mean - own.mean;
      const wanted = LIFT[c.type];
      cost += PER_SEMITONE_OFF_LIFT * Math.max(0, wanted.min - lift, lift - wanted.max);
    }
    cost += PER_SEMITONE_OVER_PEAK * Math.max(0, own.peak - c.chorus.peak);
  }
  return cost;
}
