// A section's snare rolls as the song stores them (arrangement[section].transitions): the roll at the section's end is
// keyed "edmSnareDrumRoll", a roll into a bar in the middle of a long section carries `atBar` (the bar it runs up to),
// and a second roll in a section is keyed "edmSnareDrumRoll@<bar>". A roll's pattern is one 'x' (hit) or '0' (rest) a
// step, `stepsPerBar` steps a bar (32 when it is not stored; 192 for rolls with triplets), over its `lengthInBars` bars,
// which end where the roll ends.
//
// Pure functions, shared by the arrangement's setRoll, the Studio's Roll panel and the producer's click path.

import type { Song } from './schemas/index.js';

export const SNARE_ROLL_TYPE = 'edmSnareDrumRoll';
export const ROLL_STEPS_PER_BAR = [32, 192] as const;
export type RollStepsPerBar = (typeof ROLL_STEPS_PER_BAR)[number];
export const ROLL_LANES = ['snareDrum1', 'snareDrum2'] as const;
export type RollLane = (typeof ROLL_LANES)[number];

export interface RollPattern {
  readonly snareDrum1: string;
  readonly snareDrum2?: string;
}
export interface RollRise {
  readonly fromVelocity: number;
  readonly semitones: number;
  readonly toVelocity: number;
}

/** One stored roll, read. */
export interface SnareRoll {
  /** Its key in the section's transitions. */
  readonly key: string;
  /** The bar it runs up to; absent: the section's end. */
  readonly atBar?: number;
  readonly lengthInBars: number;
  readonly stepsPerBar: RollStepsPerBar;
  readonly pattern: RollPattern;
  readonly rise?: RollRise;
  readonly soundId?: string;
  readonly soundId2?: string;
}

/** Where a roll ends, in words: "bar 9 of bridge2" or "the end of chorus2". */
export const rollPlace = (section: string, atBar: number | undefined): string => (atBar === undefined ? `the end of ${section}` : `bar ${atBar} of ${section}`);

/** The section's snare rolls, in key order. Throws on a stored roll that is not one. */
export function snareRollsOf(song: Song, section: string): SnareRoll[] {
  const payload = song.arrangement[section];
  if (payload === undefined) throw new Error(`The song has no section "${section}".`);
  const transitions = (payload.transitions ?? {}) as Record<string, unknown>;
  return Object.keys(transitions)
    .filter((key) => key.split('@')[0] === SNARE_ROLL_TYPE)
    .sort()
    .map((key) => readRoll(section, key, transitions[key]));
}

function readRoll(section: string, key: string, raw: unknown): SnareRoll {
  const bad = (why: string): never => {
    throw new Error(`The snare roll ${key} in ${section} ${why}.`);
  };
  if (typeof raw !== 'object' || raw === null) return bad('is not an object');
  const e = raw as Record<string, unknown>;
  const lengthInBars = e['lengthInBars'];
  if (typeof lengthInBars !== 'number' || !Number.isInteger(lengthInBars) || lengthInBars < 1) return bad(`has no length in bars (${JSON.stringify(lengthInBars)})`);
  const spb = e['stepsPerBar'] ?? 32;
  if (spb !== 32 && spb !== 192) return bad(`has ${JSON.stringify(spb)} steps a bar (32 or 192)`);
  const p = e['pattern'] as Record<string, unknown> | undefined;
  if (typeof p?.['snareDrum1'] !== 'string') return bad('has no snareDrum1 pattern');
  if (p['snareDrum2'] !== undefined && typeof p['snareDrum2'] !== 'string') return bad('has a snareDrum2 pattern that is not a string');
  const atBar = e['atBar'];
  if (atBar !== undefined && typeof atBar !== 'number') return bad(`has atBar ${JSON.stringify(atBar)}`);
  const rise = e['rise'];
  if (rise !== undefined) {
    const r = rise as Record<string, unknown> | null;
    if (typeof r !== 'object' || r === null || !(['fromVelocity', 'semitones', 'toVelocity'] as const).every((k) => typeof r[k] === 'number')) {
      return bad(`has a rise that is not three numbers (fromVelocity, semitones, toVelocity): ${JSON.stringify(rise)}`);
    }
  }
  return {
    key,
    ...(atBar !== undefined ? { atBar } : {}),
    lengthInBars,
    stepsPerBar: spb,
    pattern: { snareDrum1: p['snareDrum1'], ...(typeof p['snareDrum2'] === 'string' ? { snareDrum2: p['snareDrum2'] } : {}) },
    ...(rise !== undefined ? { rise: rise as RollRise } : {}),
    ...(typeof e['soundId'] === 'string' ? { soundId: e['soundId'] } : {}),
    ...(typeof e['soundId2'] === 'string' ? { soundId2: e['soundId2'] } : {}),
  };
}

/** The section has no snare roll where one was asked for (the asker's mistake, unlike a stored roll that is broken). */
export class NoSnareRollError extends Error {}

/** The roll that runs up to `atBar` (absent: the section's end). Throws NoSnareRollError naming the section and where
 *  its rolls are; a stored roll that is broken throws a plain Error. */
export function snareRollAt(song: Song, section: string, atBar: number | undefined): SnareRoll {
  const rolls = snareRollsOf(song, section);
  if (rolls.length === 0) throw new NoSnareRollError(`${section} has no snare roll.`);
  const roll = rolls.find((r) => r.atBar === atBar);
  if (roll !== undefined) return roll;
  // One roll and no bar asked: that one.
  if (atBar === undefined && rolls.length === 1) return rolls[0]!;
  throw new NoSnareRollError(
    `${section} has no snare roll running up to ${atBar === undefined ? 'its end' : `bar ${atBar}`}: its roll${rolls.length > 1 ? 's run' : ' runs'} up to ${rolls.map((r) => rollPlace(section, r.atBar)).join(' and ')}.`,
  );
}

/** How many bars a roll ending at `atBar` (absent: the section's end) has room for in a section of `sectionBars`. */
export const rollRoom = (sectionBars: number, atBar: number | undefined): number => (atBar === undefined ? sectionBars : atBar - 1);

/**
 * A roll lane's grid at another length or steps a bar, as the Roll panel changes it: the bars stay lined up with the
 * roll's end (a shorter roll keeps its last bars, a longer one gets silent bars before), and a hit moves to the step at
 * the same time on the new grid (192 → 32 keeps the hits that land on a 32nd).
 */
export function regridRollLane(lane: string, from: { lengthInBars: number; stepsPerBar: number }, to: { lengthInBars: number; stepsPerBar: number }): string {
  if (lane.length !== from.lengthInBars * from.stepsPerBar) {
    throw new Error(`A roll lane of ${lane.length} steps is not ${from.lengthInBars} bars of ${from.stepsPerBar} steps.`);
  }
  const out = Array.from({ length: to.lengthInBars * to.stepsPerBar }, () => '0');
  const shiftBars = to.lengthInBars - from.lengthInBars;
  for (let i = 0; i < lane.length; i++) {
    if (lane[i] !== 'x') continue;
    const bar = Math.floor(i / from.stepsPerBar) + shiftBars;
    const within = ((i % from.stepsPerBar) * to.stepsPerBar) / from.stepsPerBar;
    if (bar < 0 || !Number.isInteger(within)) continue;
    out[bar * to.stepsPerBar + within] = 'x';
  }
  return out.join('');
}

/** Whether a lane has no hit (a second snare with none is not stored). */
export const isSilentLane = (lane: string): boolean => !lane.includes('x');
