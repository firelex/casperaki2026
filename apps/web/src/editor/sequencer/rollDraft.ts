// The Roll panel's draft of a snare roll (RollPanel.tsx): what the panel shows while it is changed, and the setRoll
// request Apply sends. Shared with the producer's click path (producer/clickPaths.ts), which plays the same changes to
// know which cells to click, so: pure functions, song-schema by subpath only, no React or browser imports.

import { regridRollLane, ROLL_LANES, type RollLane, type RollRise, type RollStepsPerBar, type SnareRoll } from '@casperaki/song-schema/snare-rolls';

/** The roll as the panel holds it: both lanes always (a silent second snare is not stored), the rise as typed. */
export interface RollDraft {
  readonly lengthInBars: number;
  readonly stepsPerBar: RollStepsPerBar;
  readonly lanes: Readonly<Record<RollLane, string>>;
  readonly rise: { readonly from: string; readonly semitones: string; readonly to: string };
  /** '' = none stored (the song picks, or the second snare plays the first). */
  readonly soundId: string;
  readonly soundId2: string;
}

/** What Apply sends to the brain (its setRoll). */
export interface RollRequest {
  readonly section: string;
  readonly atBar?: number;
  readonly lengthInBars: number;
  readonly stepsPerBar: RollStepsPerBar;
  readonly pattern: { readonly snareDrum1: string; readonly snareDrum2: string };
  /** Always sent: blank rise fields are no rise (null), so a stored rise is taken away rather than kept. */
  readonly rise: RollRise | null;
  readonly soundId?: string;
  /** Always sent: '' in the panel ("The same as Snare 1") is null, no snare of its own. */
  readonly soundId2: string | null;
}

type RollIn = Pick<SnareRoll, 'lengthInBars' | 'stepsPerBar' | 'pattern' | 'atBar'> & { readonly rise?: RollRise | undefined; readonly soundId?: string | undefined; readonly soundId2?: string | undefined };

export function draftOf(roll: RollIn): RollDraft {
  const steps = roll.lengthInBars * roll.stepsPerBar;
  return {
    lengthInBars: roll.lengthInBars,
    stepsPerBar: roll.stepsPerBar,
    lanes: { snareDrum1: roll.pattern.snareDrum1, snareDrum2: roll.pattern.snareDrum2 ?? '0'.repeat(steps) },
    rise: roll.rise === undefined ? { from: '', semitones: '', to: '' } : { from: String(roll.rise.fromVelocity), semitones: String(roll.rise.semitones), to: String(roll.rise.toVelocity) },
    soundId: roll.soundId ?? '',
    soundId2: roll.soundId2 ?? '',
  };
}

function regrid(d: RollDraft, to: { lengthInBars: number; stepsPerBar: RollStepsPerBar }): RollDraft {
  const lanes = Object.fromEntries(ROLL_LANES.map((l) => [l, regridRollLane(d.lanes[l], d, to)])) as Record<RollLane, string>;
  return { ...d, ...to, lanes };
}

/** Another length: the bars stay lined up with the roll's end. */
export const withLength = (d: RollDraft, lengthInBars: number): RollDraft => regrid(d, { lengthInBars, stepsPerBar: d.stepsPerBar });
/** Another grid: each hit at the same time (a finer grid to a coarser one keeps the hits on its steps). */
export const withSteps = (d: RollDraft, stepsPerBar: RollStepsPerBar): RollDraft => regrid(d, { lengthInBars: d.lengthInBars, stepsPerBar });

/** A cell clicked: a hit becomes a rest and a rest a hit. */
export function toggleStep(d: RollDraft, lane: RollLane, step: number): RollDraft {
  const grid = d.lanes[lane];
  if (step < 0 || step >= grid.length) throw new Error(`The roll has no step ${step} (it has ${grid.length}).`);
  return { ...d, lanes: { ...d.lanes, [lane]: `${grid.slice(0, step)}${grid[step] === 'x' ? '0' : 'x'}${grid.slice(step + 1)}` } };
}

/** The setRoll request for the draft, or why it cannot be sent. */
export function requestOf(section: string, roll: Pick<SnareRoll, 'key' | 'atBar'>, d: RollDraft): { request: RollRequest } | { problem: string } {
  const typed = [d.rise.from, d.rise.semitones, d.rise.to].map((v) => v.trim());
  const filled = typed.filter((v) => v !== '').length;
  if (filled !== 0 && filled !== 3) return { problem: 'Fill in all three rise values (or none).' };
  const [from, semitones, to] = typed.map(Number) as [number, number, number];
  if (filled === 3 && ![from, semitones, to].every(Number.isFinite)) return { problem: 'The rise values must be numbers.' };
  return {
    request: {
      section,
      ...(roll.atBar !== undefined ? { atBar: roll.atBar } : {}),
      lengthInBars: d.lengthInBars,
      stepsPerBar: d.stepsPerBar,
      pattern: { snareDrum1: d.lanes.snareDrum1, snareDrum2: d.lanes.snareDrum2 },
      rise: filled === 3 ? { fromVelocity: from, semitones, toVelocity: to } : null,
      ...(d.soundId !== '' ? { soundId: d.soundId } : {}),
      soundId2: d.soundId2 === '' ? null : d.soundId2,
    },
  };
}
