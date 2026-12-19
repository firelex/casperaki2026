// A genre recipe's chorus stop (owner 2026-12-02, from "Need For Speed", docs/69 "Arrangement and production"): the
// last bar of every section before a chorus stops, with no kick and no bass, so the chorus lands. The riser before a
// chorus plays on (transitions.ts injectNoiseRiseBeforeChorus).

import { beatsPerBar, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import type { SelectionResult } from '../selection/types.js';
import { addNoteEvent, emptyBarPattern } from '../patterns/shared.js';
import type { BarPattern, PatternResult } from '../patterns/types.js';
import { segmentType } from './segment-type.js';

const KICK_MIDI: ReadonlySet<number> = new Set([35, 36]);

/** The bar without its kicks. */
function withoutKicks(bar: BarPattern): BarPattern {
  const out = emptyBarPattern();
  for (const [key, events] of Object.entries(bar.notes)) {
    for (const e of events ?? []) if (!(e.type === 'note' && typeof e.note === 'number' && KICK_MIDI.has(e.note))) addNoteEvent(out, Number.parseFloat(key), e);
  }
  return out;
}

/** The bars (of the metre `ts`) with nothing sounding from `stopBar` on: notes there dropped, notes before it cut at its
 *  start. */
function silencedFrom(bars: readonly BarPattern[], stopBar: number, ts: TimeSignature): BarPattern[] {
  const perBar = beatsPerBar(ts);
  const stopAt = stopBar * perBar;
  return bars.map((bar, b) => {
    if (b >= stopBar) return emptyBarPattern();
    const out = emptyBarPattern();
    for (const [key, events] of Object.entries(bar.notes)) {
      const beat = Number.parseFloat(key);
      const start = b * perBar + beat;
      for (const e of events ?? []) {
        const end = start + (e.duration ?? 0);
        addNoteEvent(out, beat, end > stopAt ? { ...e, duration: stopAt - start } : e);
      }
    }
    return out;
  });
}

/** The patterns with the recipe's chorus stops: the last bar of each section followed by a chorus has no kick and no
 *  bass. Unchanged without a recipe that asks for it. */
export function applyChorusStops(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, patterns: PatternResult): PatternResult {
  if (!ctx.recipe?.chorusStop) return patterns;
  const drumLanes = new Set(selection.instruments.filter((s) => s.family === 'drums').map((s) => s.lane));
  const bassLanes = new Set(selection.instruments.filter((s) => s.family === 'bass').map((s) => s.lane));
  const beforeChorus = structure.filter((s, i) => segmentType(structure[i + 1]?.name ?? '') === 'chorus').map((s) => s.name);
  // 'last': only before the last chorus (Casperaki Pop – Bubblegum, "Heart to Break": the build's stop, docs/70).
  const stopped = new Set(ctx.recipe.chorusStop === 'last' ? beforeChorus.slice(-1) : beforeChorus);
  return {
    segments: patterns.segments.map((seg) => {
      if (!stopped.has(seg.segmentName)) return seg;
      const lanes = Object.fromEntries(
        Object.entries(seg.lanes).map(([lane, p]) => {
          const last = p.bars.length - 1;
          if (drumLanes.has(lane)) return [lane, { bars: p.bars.map((bar, b) => (b === last ? withoutKicks(bar) : bar)) }];
          if (bassLanes.has(lane)) return [lane, { bars: silencedFrom(p.bars, last, ctx.timeSignature) }];
          return [lane, p];
        }),
      );
      return { ...seg, lanes };
    }),
  };
}
