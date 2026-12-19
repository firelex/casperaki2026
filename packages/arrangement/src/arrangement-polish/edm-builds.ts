// EDM builds (owner 2026-12-05: "our drum fills in EDM are a bit repetitive. And maybe look also at our
// programmatically generated drum rolls. If we can make it more varied/professional"; then "all of this, please").
//
// The legacy snare roll (edm-snare-roll.ts) has four grids, one ladder of quarters, 8ths, 16ths and 32nds, every hit at
// full velocity, and lockSegments copies one roll to every section of a type, so both pre-choruses roll alike. A build
// roll here is drawn from several shapes (the ladder, straight 16ths that thicken only at the end, triplets, a slow
// burn from half notes, a dotted push), ends to the drop, takes a breath before it or stops on one hit, and plays on one
// snare, doubles the second at the end, or trades between the two. It rises: the engine ramps each hit's velocity from
// soft to full and its pitch up (TransitionPattern rise). A song never plays the same roll twice, and each build is at
// least as big as the one before (longer, softer start, more rise); the song's last build is the biggest.
//
// Fresh songs carry the mark (EDM_BUILDS_PARAM, freshGenerateParams); songs made before keep their rolls and fills.

import type { Rng } from '@casperaki/music-theory';

import type { GeneratorContext } from '../context.js';
import { beatsPerBar, drumStepsPerBar, type SongStructure, type TimeSignature, type TransitionEntry } from '@casperaki/song-schema';

export const EDM_BUILDS_PARAM = 'edmBuilds';
export const EDM_SNARE_ROLL_TAG = 'edmSnareDrumRoll';

/** The song carries the mark and is EDM (or a recipe on it). */
export function hasEdmBuilds(ctx: GeneratorContext): boolean {
  return ctx.params.params?.[EDM_BUILDS_PARAM] === true && ctx.params.genre === 'edm';
}

export interface RollRise {
  readonly fromVelocity: number;
  readonly toVelocity: number;
  readonly semitones: number;
}

export interface RiseRoll {
  readonly pattern: Readonly<Record<string, string>>;
  readonly lengthInBars: number;
  /** The fine drum grid's steps a bar (drumStepsPerBar 'fine') when the roll has triplets; absent = the legacy grid. */
  readonly stepsPerBar?: number;
  readonly rise: RollRise;
}

/** A phase of a roll: its share of the roll and the beats between its hits. */
type Phase = readonly [share: number, every: number];

/** The shapes of a roll, phases from its start to its end. */
const SHAPES: Readonly<Record<string, readonly Phase[]>> = {
  // quarters, 8ths, 16ths, 32nds (the legacy ladder)
  ladder: [[0.25, 1], [0.25, 1 / 2], [0.25, 1 / 4], [0.25, 1 / 8]],
  // quarters, then straight 16ths: it thickens only at the end
  late16: [[0.5, 1], [0.5, 1 / 4]],
  // quarters, 8th triplets, 16th triplets, 32nds
  triplets: [[0.25, 1], [0.25, 1 / 3], [0.25, 1 / 6], [0.25, 1 / 8]],
  // 8ths, then 16ths, then 32nds
  eighthsUp: [[0.5, 1 / 2], [0.25, 1 / 4], [0.25, 1 / 8]],
  // half notes, quarters, 8ths, 16ths: a slow burn
  slowBurn: [[0.5, 2], [0.25, 1], [0.125, 1 / 2], [0.125, 1 / 4]],
  // dotted 8ths across the beat, then 16ths
  dotted: [[0.5, 3 / 4], [0.5, 1 / 4]],
};

/** How a roll meets the drop: on to its last 32nd, a breath (the last beat silent), or one hit on the last beat. */
const ENDINGS = ['full', 'breath', 'stop'] as const;
/** The second snare: not at all, doubling the roll's last quarter, or trading hits with the first. */
const CHANNELS = ['single', 'double', 'trade'] as const;

/** The roll lengths each build draws from: the first build may be short, the later ones are longer. */
function rollBarsPool(index: number, last: boolean): readonly number[] {
  if (last) return [4];
  return index === 0 ? [1, 2, 2, 4] : [2, 4, 4];
}

/** How a build rises: later builds start softer and climb at least as far as the one before, the last a full
 *  octave. Owner 2026-12-06: the rolls were hard to hear, so each starts 0.3 louder than at first (0.45/0.35/0.3). */
function riseOf(rng: Rng, index: number, last: boolean, before: RollRise | undefined): RollRise {
  if (last) return { fromVelocity: 0.6, toVelocity: 1, semitones: 12 };
  if (index === 0) return { fromVelocity: 0.75, toVelocity: 1, semitones: rng.pick([5, 7]) };
  return { fromVelocity: 0.65, toVelocity: 1, semitones: rng.pick([7, 12].filter((s) => s >= (before?.semitones ?? 0))) };
}

/** The roll's hits (in beats from its start) for a shape over `beats` beats. */
function hitsOf(shape: readonly Phase[], beats: number): number[] {
  const out: number[] = [];
  let start = 0;
  for (const [share, every] of shape) {
    const end = start + share * beats;
    for (let t = start; t < end - 1e-9; t += every) out.push(t);
    start = end;
  }
  return out;
}

/**
 * One build roll over `cappedBars` bars of `ts` (the section's last bars, up to 4), the `build.index`-th of the song (`last`:
 * the song's final build). `used` holds the rolls the song already has (keys of shape, ending, channels and length);
 * the roll drawn is added to it, and none is drawn twice.
 */
export function buildRiseRoll(
  ts: TimeSignature,
  rng: Rng,
  cappedBars: number,
  build: { readonly index: number; readonly last: boolean; readonly before?: RollRise },
  used: Set<string>,
): RiseRoll {
  const lengthInBars = Math.max(1, Math.floor(cappedBars));
  const fits = rollBarsPool(build.index, build.last).filter((b) => b <= lengthInBars);
  const pool = fits.length > 0 ? fits : [lengthInBars];
  const options: string[] = [];
  for (const shape of Object.keys(SHAPES)) for (const ending of new Set(ENDINGS)) for (const channels of CHANNELS) for (const bars of new Set(pool)) options.push(`${shape}/${ending}/${channels}/${bars}`);
  const free = options.filter((o) => !used.has(o));
  if (free.length === 0) throw new Error(`edm builds: every roll of ${lengthInBars} bars is used already`);
  // Draw the length first (weighted by the pool), then the rest among the unused rolls of that length.
  const wanted = rng.pick(pool);
  const ofLength = free.filter((o) => o.endsWith(`/${wanted}`));
  const pick = rng.pick(ofLength.length > 0 ? ofLength : free);
  used.add(pick);
  const [shapeName, ending, channels, barsText] = pick.split('/') as [string, (typeof ENDINGS)[number], (typeof CHANNELS)[number], string];
  const rollBars = Number(barsText);
  const shape = SHAPES[shapeName]!;
  const triplets = shape.some(([, every]) => Math.abs(every * 8 - Math.round(every * 8)) > 1e-9);
  const spb = drumStepsPerBar(ts, triplets ? 'fine' : 'legacy');
  const perBeat = spb / beatsPerBar(ts);
  const rollBeats = rollBars * beatsPerBar(ts);
  let hits = hitsOf(shape, rollBeats);
  if (ending === 'breath') hits = hits.filter((t) => t < rollBeats - 1);
  if (ending === 'stop') hits = [...hits.filter((t) => t < rollBeats - 1), rollBeats - 1];
  const steps = hits.map((t) => Math.round(t * perBeat));
  const offset = (lengthInBars - rollBars) * spb;
  const grid = (on: readonly number[]) => {
    const cells = Array.from({ length: lengthInBars * spb }, () => '0');
    for (const s of on) cells[offset + s] = 'x';
    return cells.join('');
  };
  const pattern: Record<string, string> = {};
  if (channels === 'trade') {
    pattern['snareDrum1'] = grid(steps.filter((_, i) => i % 2 === 0));
    pattern['snareDrum2'] = grid(steps.filter((_, i) => i % 2 === 1));
  } else {
    pattern['snareDrum1'] = grid(steps);
    // the roll's last quarter
    if (channels === 'double') pattern['snareDrum2'] = grid(steps.filter((s) => s >= rollBeats * perBeat * 0.75));
  }
  return { pattern, lengthInBars, ...(triplets ? { stepsPerBar: spb } : {}), rise: riseOf(rng, build.index, build.last, build.before) };
}

/**
 * Every snare roll of the song as a build roll (in song order, the last one the biggest), in place of the legacy grids.
 * Returns the transitions and the sections a roll ends.
 */
export function applyEdmBuilds(
  ctx: GeneratorContext,
  structure: SongStructure,
  bySegment: Readonly<Record<string, Readonly<Record<string, TransitionEntry>>>>,
): { readonly bySegment: Record<string, Record<string, TransitionEntry>>; readonly rolled: ReadonlySet<string> } {
  const out: Record<string, Record<string, TransitionEntry>> = Object.fromEntries(Object.entries(bySegment).map(([k, v]) => [k, { ...v }]));
  const rolled = structure.filter((s) => out[s.name]?.[EDM_SNARE_ROLL_TAG] !== undefined).map((s) => s.name);
  if (!hasEdmBuilds(ctx)) return { bySegment: out, rolled: new Set(rolled) };
  const rng = ctx.rng.fork('edmBuilds/rolls');
  const used = new Set<string>();
  let before: RollRise | undefined;
  rolled.forEach((name, index) => {
    const entry = out[name]![EDM_SNARE_ROLL_TAG] as { type: string; placement: string; lengthInBars: number; atBar?: number; soundId?: string; soundId2?: string };
    const roll = buildRiseRoll(ctx.timeSignature, rng.fork(name), entry.lengthInBars, { index, last: index === rolled.length - 1 && rolled.length > 1, before }, used);
    before = roll.rise;
    out[name]![EDM_SNARE_ROLL_TAG] = {
      type: entry.type,
      placement: entry.placement,
      ...(entry.atBar !== undefined ? { atBar: entry.atBar } : {}),
      // the snares stored when the song was written
      ...(entry.soundId !== undefined ? { soundId: entry.soundId } : {}),
      ...(entry.soundId2 !== undefined ? { soundId2: entry.soundId2 } : {}),
      ...roll,
    } as unknown as TransitionEntry;
  });
  return { bySegment: out, rolled: new Set(rolled) };
}
