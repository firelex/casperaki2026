// A recipe's drop (EDM, Bubblegum; owner 2026-12-02: the drop's effects and the run-up to it, "please go ahead"; docs/71).
// The drop is the section type the recipe names (the bridge). Besides its transitions (transitions.ts dropTransitions):
//   - the drop hits fully open: the bridge's low-pass filter on its drums is left out;
//   - the section before it, when it has no drums (EDM's sung chorus), opens a low-pass filter on its synths, pad and
//     keys from a dark 300 Hz to fully open across the section;
//   - the section before it breathes on its last half beat: every part but the voice is silent, so the drop lands
//     out of a gap.

import { beatsPerBar, type AutomationPoint, type SignalProcessorBlock, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import type { SelectionResult } from '../selection/types.js';
import { addNoteEvent, emptyBarPattern } from '../patterns/shared.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import type { ArrangementSignalProcessors } from './signal-processors.js';
import { segmentType } from './segment-type.js';

/** The breath: the last half beat before the drop. */
const BREATH_BEATS = 0.5;
/** The filter opens from here (Hz) ... */
const SWEEP_FROM_HZ = 300;
/** ... to fully open (the engine's open filter is 30000 Hz). */
const SWEEP_TO_HZ = 20000;
/** The sweep's points: share of the section, cutoff (Hz). Slow at first, opening fast at the end, as a producer rides
 *  the filter into a drop. */
const SWEEP: readonly (readonly [number, number])[] = [
  [0, SWEEP_FROM_HZ],
  [0.5, 900],
  [0.8, 3000],
  [0.95, 9000],
  [1, SWEEP_TO_HZ],
];
const SWEPT_FAMILIES: ReadonlySet<string> = new Set(['pad', 'synths', 'pluckedSynths', 'keys']);

/** The names of the sections just before a drop. */
function beforeDrops(ctx: GeneratorContext, structure: SongStructure): Set<string> {
  const drop = ctx.recipe?.drop?.sectionType;
  if (!drop) return new Set();
  return new Set(structure.filter((_, i) => i + 1 < structure.length && segmentType(structure[i + 1]!.name) === drop && segmentType(structure[i]!.name) !== drop).map((s) => s.name));
}

/** The bars (of the metre `ts`) with nothing sounding in the last `beats` of the last bar (notes there dropped, notes
 *  into it cut). */
function breathe(bars: readonly BarPattern[], beats: number, ts: TimeSignature): BarPattern[] {
  const perBar = beatsPerBar(ts);
  const stopAt = bars.length * perBar - beats;
  return bars.map((bar, b) => {
    const out = emptyBarPattern();
    for (const [key, events] of Object.entries(bar.notes)) {
      const beat = Number.parseFloat(key);
      const start = b * perBar + beat;
      if (start >= stopAt - 1e-9) continue;
      for (const e of events ?? []) {
        const end = start + (e.duration ?? 0);
        addNoteEvent(out, beat, end > stopAt ? { ...e, duration: stopAt - start } : e);
      }
    }
    return out;
  });
}

/** The patterns with the breath before each drop. Unchanged without a recipe drop. */
export function applyDropBreath(ctx: GeneratorContext, structure: SongStructure, patterns: PatternResult): PatternResult {
  const before = beforeDrops(ctx, structure);
  if (before.size === 0) return patterns;
  return {
    segments: patterns.segments.map((seg) =>
      before.has(seg.segmentName)
        ? { ...seg, lanes: Object.fromEntries(Object.entries(seg.lanes).map(([lane, p]) => [lane, { bars: breathe(p.bars, BREATH_BEATS, ctx.timeSignature) }])) }
        : seg,
    ),
  };
}

/** The filter sweep of one section, `bars` bars of the metre `ts` long. Times from the section's start. */
export function sweepPoints(bars: number, bpm: number, ts: TimeSignature): AutomationPoint[] {
  if (!(bpm > 0)) throw new Error(`sweepPoints: bad tempo ${bpm}`);
  const beats = bars * beatsPerBar(ts);
  return SWEEP.map(([share, hz]) => ({ pointIn32ndNotes: share * beats * 8, pointInSeconds: (share * beats * 60) / bpm, value: hz }));
}

/** The signal processors with the drop's: no filter on the drop's drums, the sweep before a drumless run-up. */
export function applyDropSignals(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, processors: ArrangementSignalProcessors): ArrangementSignalProcessors {
  const drop = ctx.recipe?.drop?.sectionType;
  if (!drop) return processors;
  const familyOf = new Map(selection.instruments.map((s) => [s.lane, s.family]));
  const drums = new Set(selection.instruments.filter((s) => s.family === 'drums').map((s) => s.lane));
  const activeOf = new Map(selection.segments.map((s) => [s.segmentName, s.activeLanes]));
  const before = beforeDrops(ctx, structure);
  const bySegment: Record<string, Record<string, SignalProcessorBlock>> = {};
  for (const [name, blocks] of Object.entries(processors.bySegment)) bySegment[name] = { ...blocks };
  for (const segment of structure) {
    const blocks = bySegment[segment.name];
    if (segmentType(segment.name) === drop && blocks) {
      // the bridge's filter tag on the drums (a filtered breakdown) does not belong in a drop
      for (const lane of drums) {
        const b = blocks[lane];
        if (b && typeof b.type === 'string' && b.type.startsWith('lowPassFilter')) {
          const { type: _type, ...rest } = b;
          if (Object.keys(rest).length === 0) delete blocks[lane];
          else blocks[lane] = rest as SignalProcessorBlock;
        }
      }
    }
    if (!before.has(segment.name)) continue;
    const active = activeOf.get(segment.name);
    if (!active) throw new Error(`applyDropSignals: no selection for section "${segment.name}"`);
    if (active.some((l) => drums.has(l))) continue;
    const target = (bySegment[segment.name] ??= {});
    for (const lane of active) {
      if (!SWEPT_FAMILIES.has(familyOf.get(lane) ?? '')) continue;
      target[lane] = { ...(target[lane] ?? {}), lowPassFilter: sweepPoints(segment.bars.length, ctx.params.bpm, ctx.timeSignature) } as SignalProcessorBlock;
    }
  }
  return { bySegment };
}
