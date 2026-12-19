// A genre recipe's sidechain pump (Casperaki Pop – Bubblegum, owner 2026-12-02, after Kim Petras' "Heart to Break";
// docs/70): wherever the kick plays, the bass and the synths duck on every beat and swell back before the next, as a
// compressor keyed by the kick would (measured: the bass about 12 dB down an eighth of a beat after the kick, back by
// the next beat; the synths about 6 dB). Written as volume automation on those tracks, which the engine plays
// (Resolver.h resolveAutomation, Mixer.h applyLaneAutomation).

import { beatsPerBar, beatsPerPulse, pulsesPerBar, type AutomationPoint, type SignalProcessorBlock, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import { recipeLessons, type GeneratorContext } from '../context.js';
import type { InstrumentFamily, SelectionResult } from '../selection/types.js';
import { segmentType } from './segment-type.js';
import { sweepPoints } from './drop.js';
import type { ArrangementSignalProcessors } from './signal-processors.js';

/** The duck across one beat: [offset in beats, share of the full depth], measured on the reference's bass stem. */
const PUMP_SHAPE: readonly (readonly [number, number])[] = [
  [0, 0.15],
  [1 / 16, 0.6],
  [1 / 8, 1],
  [1 / 4, 0.85],
  [1 / 3, 0.45],
  [1 / 2, 0.2],
  [0.8, 0],
];

/** The tracks that pump, and how deep (dB), by family. */
function pumpDepthDb(family: InstrumentFamily, pump: { readonly bassDb: number; readonly synthsDb: number }): number | undefined {
  if (family === 'bass') return pump.bassDb;
  if (family === 'pad' || family === 'synths' || family === 'pluckedSynths' || family === 'keys') return pump.synthsDb;
  return undefined;
}

/** One section's pump: a duck on every pulse of the metre `ts` (where the kick plays: every beat in four-four and three-four, both
 *  dotted quarters in six-eight), `bars` bars long. Times from the section's start. */
export function pumpPoints(bars: number, bpm: number, depthDb: number, ts: TimeSignature): AutomationPoint[] {
  if (!(bpm > 0)) throw new Error(`pumpPoints: bad tempo ${bpm}`);
  const secondsPerBeat = 60 / bpm;
  const points: AutomationPoint[] = [];
  for (let pulse = 0; pulse < bars * pulsesPerBar(ts); pulse++) {
    const beat = pulse * beatsPerPulse(ts);
    for (const [offset, share] of PUMP_SHAPE) {
      const at = beat + offset;
      points.push({ pointIn32ndNotes: at * 8, pointInSeconds: at * secondsPerBeat, value: -depthDb * share });
    }
  }
  return points;
}

/** The signal processors with the recipe's pump laid on the bass and synth tracks of every section whose drums play.
 *  Unchanged without a recipe that asks for it. A track's other automation in the section (a fade or filter tag)
 *  stays beside the pump. */
export function applySidechainPump(
  ctx: GeneratorContext,
  structure: SongStructure,
  selection: SelectionResult,
  processors: ArrangementSignalProcessors,
): ArrangementSignalProcessors {
  const pump = ctx.recipe?.sidechainPump;
  if (!pump) return processors;
  const familyOf = new Map(selection.instruments.map((s) => [s.lane, s.family]));
  const drumLanes = new Set(selection.instruments.filter((s) => s.family === 'drums').map((s) => s.lane));
  const activeBySegment = new Map(selection.segments.map((s) => [s.segmentName, s.activeLanes]));
  const bySegment: Record<string, Record<string, SignalProcessorBlock>> = {};
  for (const [name, blocks] of Object.entries(processors.bySegment)) bySegment[name] = { ...blocks };
  for (const segment of structure) {
    const active = activeBySegment.get(segment.name);
    if (!active) throw new Error(`applySidechainPump: no selection for section "${segment.name}"`);
    if (!active.some((lane) => drumLanes.has(lane))) continue;
    for (const lane of active) {
      const family = familyOf.get(lane);
      if (!family) throw new Error(`applySidechainPump: lane "${lane}" is not in the selection`);
      // A recipe lesson's pulsing pad pumps deeper in its section types (EDM verses).
      const padDepth = family === 'pad' ? recipeLessons(ctx)?.pulsingPad?.[segmentType(segment.name) as keyof NonNullable<NonNullable<GeneratorContext['recipe']>['lessons']>['pulsingPad']] : undefined;
      const depth = padDepth ?? pumpDepthDb(family, pump);
      if (depth === undefined) continue;
      const target = (bySegment[segment.name] ??= {});
      target[lane] = { ...(target[lane] ?? {}), volume: pumpPoints(segment.bars.length, ctx.params.bpm, depth, ctx.timeSignature) } as SignalProcessorBlock;
    }
  }
  return { bySegment };
}

/** The melodic tracks a recipe's lesson makes quieter in some section types (EDM, owner 2026-12-03: "quieter melodies,
 *  particularly in the verse"): their volume automation in those sections moved down by the lesson's dB (the pump's
 *  ducks kept), or held there for a track without automation. Unchanged without the lesson or for songs made before it. */
export function applyQuieterParts(
  ctx: GeneratorContext,
  structure: SongStructure,
  selection: SelectionResult,
  processors: ArrangementSignalProcessors,
): ArrangementSignalProcessors {
  const quieter = recipeLessons(ctx)?.quieterParts;
  if (!quieter) return processors;
  const familyOf = new Map(selection.instruments.map((s) => [s.lane, s.family]));
  const activeBySegment = new Map(selection.segments.map((s) => [s.segmentName, s.activeLanes]));
  const bySegment: Record<string, Record<string, SignalProcessorBlock>> = {};
  for (const [name, blocks] of Object.entries(processors.bySegment)) bySegment[name] = { ...blocks };
  for (const segment of structure) {
    const db = quieter[segmentType(segment.name) as keyof typeof quieter];
    if (db === undefined) continue;
    const active = activeBySegment.get(segment.name);
    if (!active) throw new Error(`applyQuieterParts: no selection for section "${segment.name}"`);
    const beats = segment.bars.length * beatsPerBar(ctx.timeSignature);
    for (const lane of active) {
      const family = familyOf.get(lane);
      if (family !== 'keys' && family !== 'pluckedSynths' && family !== 'synths') continue;
      const target = (bySegment[segment.name] ??= {});
      const own = (target[lane] as { volume?: AutomationPoint[] } | undefined)?.volume;
      const volume = own
        ? own.map((p) => ({ ...p, value: p.value - db }))
        : [0, beats].map((at) => ({ pointIn32ndNotes: at * 8, pointInSeconds: (at * 60) / ctx.params.bpm, value: -db }));
      target[lane] = { ...(target[lane] ?? {}), volume } as SignalProcessorBlock;
    }
  }
  return { bySegment };
}

/** The gentle intro sweep: [share of the section, cutoff Hz]. */
const GENTLE_SWEEP: readonly (readonly [number, number])[] = [
  [0, 1500],
  [0.5, 3000],
  [0.85, 7000],
  [1, 20000],
];

function gentleSweep(bars: number, bpm: number, ts: TimeSignature): AutomationPoint[] {
  const beats = bars * beatsPerBar(ts);
  return GENTLE_SWEEP.map(([share, hz]) => ({ pointIn32ndNotes: share * beats * 8, pointInSeconds: (share * beats * 60) / bpm, value: hz }));
}

/** A recipe lesson's simmering pluck (EDM): its filter opens across the intro and closes across the outro, so the song
 *  fades in from a muffled arpeggio and back out to one. Unchanged without the lesson. */
export function applySimmerFilter(
  ctx: GeneratorContext,
  structure: SongStructure,
  selection: SelectionResult,
  processors: ArrangementSignalProcessors,
): ArrangementSignalProcessors {
  const simmer = recipeLessons(ctx)?.simmer;
  if (!simmer) return processors;
  const plucks = new Set(selection.instruments.filter((s) => s.family === 'pluckedSynths').map((s) => s.lane));
  const pads = new Set(selection.instruments.filter((s) => s.family === 'pad').map((s) => s.lane));
  const activeBySegment = new Map(selection.segments.map((s) => [s.segmentName, s.activeLanes]));
  const bySegment: Record<string, Record<string, SignalProcessorBlock>> = {};
  for (const [name, blocks] of Object.entries(processors.bySegment)) bySegment[name] = { ...blocks };
  for (const segment of structure) {
    const type = segmentType(segment.name);
    if ((type !== 'intro' && type !== 'outro') || !simmer.includes(type)) continue;
    const active = activeBySegment.get(segment.name);
    if (!active) throw new Error(`applySimmerFilter: no selection for section "${segment.name}"`);
    // With the intro riser lesson the intro opens gently (owner 2026-12-03: "make the swelling more subdued"): half open
    // from the start, rising evenly; the drop's sweep, from nearly closed and opening fast at the end, was a big swell.
    const opening = type === 'intro' && recipeLessons(ctx)?.introRiser === true
      ? gentleSweep(segment.bars.length, ctx.params.bpm, ctx.timeSignature)
      : sweepPoints(segment.bars.length, ctx.params.bpm, ctx.timeSignature);
    const sweep = type === 'intro' ? opening : opening.map((p, i) => ({ ...p, value: opening[opening.length - 1 - i]!.value }));
    // With the intro riser lesson the pad opens with the pluck in the intro (owner 2026-12-03: "more FX ... to the pads in
    // the beginning").
    const padsToo = type === 'intro' && recipeLessons(ctx)?.introRiser === true;
    for (const lane of active) {
      if (!plucks.has(lane) && !(padsToo && pads.has(lane))) continue;
      const target = (bySegment[segment.name] ??= {});
      target[lane] = { ...(target[lane] ?? {}), lowPassFilter: sweep } as SignalProcessorBlock;
    }
  }
  return { bySegment };
}
