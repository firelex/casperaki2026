// The brass writer's section step (docs/superpowers/specs/2026-12-09-brass-writer-design.md): a section's two brass
// tracks from its style's variant. In a sung section the brass answers the lead's breaths and never plays while it
// sings; elsewhere it plays the variant's own figures.

import { parseBarBeat, type Rng } from '@casperaki/music-theory';
import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema';

import type { BarPattern } from '../../patterns/types.js';
import type { VocalBar } from '../../vocals/types.js';
import { sungSpans } from '../brass-answers.js';
import type { SegmentType } from '../segment-type.js';
import { breaths } from './breaths.js';
import { drumHitsOf } from './latin-accents.js';
import { lowVoicing, placeFigure, toBars, type Figure, type Placed } from './figures.js';
import { HELD, HELD_TAIL, type BrassStyle, type BrassVariant } from './styles.js';

export interface SectionInput {
  readonly style: BrassStyle;
  readonly variant: BrassVariant;
  readonly bars: number;
  /** Per bar, the chord on each pulse of the metre. */
  readonly chords: readonly (readonly string[])[];
  /** The song's metre. */
  readonly timeSignature: TimeSignature;
  /** The written lead melody; absent or silent: nobody sings here. */
  readonly lead?: readonly VocalBar[];
  readonly sectionType: SegmentType;
  /** A solo instrument (one note at a time). */
  readonly solo: boolean;
  readonly accents?: readonly number[];
  /** The section's drum part (absent: the drums do not play here). */
  readonly drums?: readonly BarPattern[];
  /** The next section is a chorus (a variant may run into it). */
  readonly nextIsChorus?: boolean;
  /** This section's draws. */
  readonly rng: Rng;
  /** The song's draws, the same for every section. */
  readonly songRng: Rng;
}

const RUN_BEATS = 2;

export interface SectionBrass {
  readonly stabs: BarPattern[];
  readonly long: BarPattern[];
  /** The notes by beat, before they take the section's chords: what a later section of the same type copies. */
  readonly placed: readonly Placed[];
}

export function writeBrassSection(input: SectionInput): SectionBrass {
  const { variant, bars, chords, lead, rng } = input;
  const ts = input.timeSignature;
  const ctx = { bars, timeSignature: ts, sectionType: input.sectionType, ...(input.accents ? { accents: input.accents } : {}), rng: rng.fork('figures'), songRng: input.songRng, answered: [], repeats: new Map(), ...(input.drums ? { drums: drumHitsOf(input.drums, ts) } : {}) };
  const sung = lead !== undefined && sungSpans(lead, ts).length > 0;
  const end = bars * beatsPerBar(ts);
  let figures: Figure[] = sung ? breaths(lead, bars, ts).flatMap((b) => variant.sung(b, ctx)) : variant.unsung(ctx);
  if (variant.maxPerTwoBars !== undefined) figures = figures.slice(0, Math.floor((variant.maxPerTwoBars * bars) / 2));
  // A run into the chorus takes the section's last two beats, where nobody sings.
  let run: Figure | undefined;
  if (variant.runIntoChorus && input.nextIsChorus) {
    const free = sung ? breaths(lead, bars, ts).some((b) => b.at + b.room >= end - 1e-9 && b.at <= end - RUN_BEATS + 1e-9) : true;
    if (free) run = { kind: 'run', at: end - RUN_BEATS, room: RUN_BEATS };
  }
  const voicing = lowVoicing(rng.fork('voicing'), input.solo);
  const placeRng = rng.fork('place');
  let placed: Placed[] = figures.flatMap((f) => placeFigure(f, voicing, placeRng, ts));
  if (run) {
    const cut = run.at;
    placed = placed.filter((p) => p.at < cut - 1e-9).map((p) => (p.at + p.duration > cut ? { ...p, duration: cut - p.at } : p));
    placed.push(...placeFigure(run, voicing, placeRng, ts));
  }
  return { stabs: toBars(placed, 'stabs', bars, chords, ts), long: toBars(placed, 'long', bars, chords, ts), placed };
}

/** A later section of a type plays its first section's brass (owner 2026-12-10: "patterns should stay consistent across
 *  segment types"): the same notes by beat (repeated where the section is longer, cut where shorter) on its own
 *  chords, without any note its own singer sings over (a long note may sound under a held note's tail, as written). */
export function copyBrassSection(source: SectionBrass, sourceBars: number, bars: number, chords: readonly (readonly string[])[], ts: TimeSignature, lead?: readonly VocalBar[]): SectionBrass {
  const perBar = beatsPerBar(ts);
  const length = sourceBars * perBar;
  const end = bars * perBar;
  const repeated: Placed[] = [];
  for (let shift = 0; shift < end; shift += length) for (const p of source.placed) if (p.at + shift < end - 1e-9) repeated.push({ ...p, at: p.at + shift, duration: Math.min(p.duration, end - p.at - shift) });
  const sung = (lead ?? []).flatMap((bar, b) =>
    Object.entries(bar.notes).flatMap(([key, evs]) => (evs ?? []).map((e) => [b * perBar + parseBarBeat(key), b * perBar + parseBarBeat(key) + (e.duration ?? 0)] as const)),
  );
  const clear = (p: Placed) =>
    sung.every(([vs, ve]) => {
      if (!(vs < p.at + p.duration - 1e-9 && ve > p.at + 1e-9)) return true;
      return p.role === 'long' && ve - vs >= HELD - 1e-9 && p.at >= Math.max(vs + 1, ve - HELD_TAIL) - 1e-9;
    });
  const placed = repeated.filter(clear);
  return { stabs: toBars(placed, 'stabs', bars, chords, ts), long: toBars(placed, 'long', bars, chords, ts), placed };
}
