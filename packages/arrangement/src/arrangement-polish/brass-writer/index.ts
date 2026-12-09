// The brass writer (docs/superpowers/specs/2026-12-09-brass-writer-design.md, owner-approved 2026-12-09): fresh songs
// of the genres with brass (Schlager, Latin, Organic Vibes) get their brass written per section from a style per genre,
// instead of stored brass patterns. Owner: "I'm thinking of moving away from pattern-based brass altogether –
// everywhere, and then every genre that has brass right now gets algo patterns."
//
// A song's brass is two tracks of one sound (selection/brass-pair.ts): "PopBrass" (Staccato) for stabs, "PopBrass Long"
// (Legato) for held notes and slides. The style decides whether a fresh song has brass (selection), in which sections
// (brassSections) and what it plays (applyBrassWriter). Only songs with the mark (BRASS_WRITER_PARAM); older songs keep
// the brass they were made with.

import type { Rng } from '@casperaki/music-theory';
import type { SongStructure } from '@casperaki/song-schema';

import type { GeneratorContext } from '../../context.js';
import type { PatternResult } from '../../patterns/types.js';
import { brassRoleOf, isSoloBrass } from '../../selection/brass-pair.js';
import type { SelectionResult } from '../../selection/types.js';
import type { VocalResult } from '../../vocals/types.js';
import { segmentType, type SegmentType } from '../segment-type.js';
import { latinAccentsOf } from './latin-accents.js';
import { brassStyleFor, pickVariant, type BrassStyle, type BrassVariant } from './styles.js';
import { writeBrassSection } from './write.js';

export const BRASS_WRITER_PARAM = 'brassWriter';
/** The genres whose fresh songs get the brass writer. */
export const BRASS_WRITER_GENRES: ReadonlySet<string> = new Set(['schlager', 'latin', 'organicVibes']);

export const brassWriterOn = (ctx: GeneratorContext): boolean => ctx.params.params?.[BRASS_WRITER_PARAM] === true;

/** The song's draws for its brass; `variant` is the brass tracks' "new pattern" count (0 for the song as made). */
export const brassSongRng = (ctx: GeneratorContext, variant: number): Rng => ctx.rng.fork(`brass-writer/song/v${variant}`);

/** The song's brass variant (one per song; a "new pattern" redraws it). */
export const brassVariantOf = (style: BrassStyle, songRng: Rng): BrassVariant => pickVariant(style, songRng.fork('variant'));

/** The song's two brass lanes, stabs first; undefined when it has none. Throws on a song with one without the other. */
export function brassLanesOf(selection: SelectionResult): { stabs: string; long: string } | undefined {
  const lanes = selection.instruments.filter((i) => i.family === 'popBrass');
  if (lanes.length === 0) return undefined;
  const stabs = lanes.filter((l) => brassRoleOf(l.lowLevel) === 'stabs');
  const long = lanes.filter((l) => brassRoleOf(l.lowLevel) === 'long');
  if (stabs.length !== 1 || long.length !== 1) {
    throw new Error(`brass writer: a song's brass is one Staccato and one Legato track; it has ${lanes.map((l) => `${l.lane} (${l.lowLevel})`).join(', ')}`);
  }
  return { stabs: stabs[0]!.lane, long: long[0]!.lane };
}

/** The brass lanes' sections: the style's chance per section type, drawn once per type for the song. The other lanes
 *  are left as the selection had them. Brass that plays in no section leaves the song (it has no brass). */
export function brassSections(ctx: GeneratorContext, selection: SelectionResult): SelectionResult {
  const lanes = brassLanesOf(selection);
  if (!lanes) return selection;
  const style = brassStyleFor(ctx.params.genre);
  const rng = brassSongRng(ctx, 0).fork('sections');
  const present = new Set(selection.segments.map((s) => segmentType(s.segmentName) as SegmentType));
  const chances = style.sections(rng.fork('chances'), present);
  const playing = new Map<string, boolean>();
  const plays = (type: string) => {
    if (!playing.has(type)) playing.set(type, rng.fork(type).next() < (chances[type as SegmentType] ?? 0));
    return playing.get(type)!;
  };
  const brass = [lanes.stabs, lanes.long];
  const segments = selection.segments.map((s) => {
    const others = s.activeLanes.filter((l) => !brass.includes(l));
    return { ...s, activeLanes: plays(segmentType(s.segmentName)) ? [...others, ...brass] : others };
  });
  const anywhere = segments.some((s) => s.activeLanes.includes(lanes.stabs));
  return { ...selection, instruments: anywhere ? selection.instruments : selection.instruments.filter((i) => !brass.includes(i.lane)), segments };
}

/** The Latin drums' accents in the song's first chorus (or its first section, in a song without a chorus). */
function songAccents(selection: SelectionResult, patterns: PatternResult): number[] {
  const drumLane = selection.instruments.find((i) => i.family === 'drums')?.lane;
  if (!drumLane) throw new Error('brass writer: Latin brass needs the drums, and the song has none');
  const groove = patterns.segments.find((s) => segmentType(s.segmentName) === 'chorus' && s.lanes[drumLane]) ?? patterns.segments.find((s) => s.lanes[drumLane]);
  if (!groove) throw new Error('brass writer: Latin brass needs the drums, which play in no section');
  return latinAccentsOf(groove.lanes[drumLane]!.bars);
}

/** The brass lanes' bars in every section they play in, from the written lead melody (`vocals`), the chords and (Latin)
 *  the drums' accents. `variants`: the lanes' "new pattern" counts. */
export function applyBrassWriter(
  ctx: GeneratorContext,
  structure: SongStructure,
  selection: SelectionResult,
  patterns: PatternResult,
  vocals: VocalResult | undefined,
  variants: ReadonlyMap<string, number>,
): PatternResult {
  if (!brassWriterOn(ctx)) return patterns;
  const lanes = brassLanesOf(selection);
  if (!lanes) return patterns;
  const variant = Math.max(variants.get(lanes.stabs) ?? 0, variants.get(lanes.long) ?? 0);
  const style = brassStyleFor(ctx.params.genre);
  const songRng = brassSongRng(ctx, variant);
  const chosen = brassVariantOf(style, songRng);
  const lowLevel = selection.instruments.find((i) => i.lane === lanes.stabs)!.lowLevel;
  const solo = isSoloBrass(lowLevel);
  const lead = new Map((vocals?.segments ?? []).map((s) => [s.segmentName, s.bars]));
  // Latin: the drums' accents of the song's main groove, its first chorus (an intro's drums may be kick only).
  const accents = style.genre === 'latin' ? songAccents(selection, patterns) : undefined;
  return {
    segments: patterns.segments.map((seg, i) => {
      const active = selection.segments[i]!.activeLanes;
      if (!active.includes(lanes.stabs)) return seg;
      const section = structure[i];
      if (!section || section.name !== seg.segmentName) throw new Error(`brass writer: no structure for section "${seg.segmentName}"`);
      const next = structure[i + 1];
      const out = writeBrassSection({
        style,
        variant: chosen,
        bars: section.bars.length,
        chords: section.bars.map((b) => b.chords),
        ...(lead.has(seg.segmentName) ? { lead: lead.get(seg.segmentName)! } : {}),
        sectionType: segmentType(seg.segmentName) as SegmentType,
        solo,
        ...(accents ? { accents } : {}),
        nextIsChorus: next !== undefined && segmentType(next.name) === 'chorus',
        rng: songRng.fork(`section/${seg.segmentName}`),
        songRng,
      });
      return { ...seg, lanes: { ...seg.lanes, [lanes.stabs]: { bars: out.stabs }, [lanes.long]: { bars: out.long } } };
    }),
  };
}
