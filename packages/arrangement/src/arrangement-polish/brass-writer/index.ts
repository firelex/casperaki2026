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
import { beatsPerBar, type AutomationPoint, type SignalProcessorBlock, type SongStructure, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../../context.js';
import type { PatternResult } from '../../patterns/types.js';
import { BRASS_LONG_LANE, BRASS_STABS_LANE, brassRoleOf, isSoloBrass } from '../../selection/brass-pair.js';
import type { SelectionResult } from '../../selection/types.js';
import type { VocalResult } from '../../vocals/types.js';
import { segmentType, type SegmentType } from '../segment-type.js';
import type { ArrangementSignalProcessors } from '../signal-processors.js';
import { accentsIn } from './latin-accents.js';
import { brassStyleFor, pickVariant, type BrassStyle, type BrassVariant } from './styles.js';
import { copyBrassSection, writeBrassSection, type SectionBrass } from './write.js';

export const BRASS_WRITER_PARAM = 'brassWriter';
/** The genres whose fresh songs get the brass writer. */
export const BRASS_WRITER_GENRES: ReadonlySet<string> = new Set(['schlager', 'latin', 'organicVibes']);

export const brassWriterOn = (ctx: GeneratorContext): boolean => ctx.params.params?.[BRASS_WRITER_PARAM] === true;

/** The song's draws for a brass pair (the roster's "PopBrass", or a pair a user added); `variant` is the pair's "new
 *  pattern" count (0 for the brass as made). */
export const brassSongRng = (ctx: GeneratorContext, variant: number, stabsLane = BRASS_STABS_LANE): Rng =>
  ctx.rng.fork(stabsLane === BRASS_STABS_LANE ? `brass-writer/song/v${variant}` : `brass-writer/song/${stabsLane}/v${variant}`);

/** The long lane that goes with a stabs lane: "PopBrass" → "PopBrass Long", "PopBrass 2" → "PopBrass Long 2". */
export function longLaneOf(stabsLane: string): string {
  const m = /^PopBrass(?: (\d+))?$/u.exec(stabsLane);
  if (!m) throw new Error(`brass writer: "${stabsLane}" is not a brass stabs track`);
  return m[1] ? `${BRASS_LONG_LANE} ${m[1]}` : BRASS_LONG_LANE;
}

/** The stabs lane that goes with a long lane (the inverse of longLaneOf). */
export function stabsLaneOf(longLane: string): string {
  const m = /^PopBrass Long(?: (\d+))?$/u.exec(longLane);
  if (!m) throw new Error(`brass writer: "${longLane}" is not a long brass track`);
  return m[1] ? `${BRASS_STABS_LANE} ${m[1]}` : BRASS_STABS_LANE;
}

/** The other track of a brass pair. */
export const brassPartnerOf = (lane: string): string => (/^PopBrass Long( \d+)?$/u.test(lane) ? stabsLaneOf(lane) : longLaneOf(lane));

/** The song's brass variant (one per song; a "new pattern" redraws it). */
export const brassVariantOf = (style: BrassStyle, songRng: Rng): BrassVariant => pickVariant(style, songRng.fork('variant'));

export interface BrassPair {
  readonly stabs: string;
  readonly long: string;
}

/** The song's brass pairs (each a Staccato stabs track and its Legato long track). Throws on a brass track without its
 *  partner, or on the wrong recording on either. */
export function brassPairsOf(selection: SelectionResult): BrassPair[] {
  const lanes = selection.instruments.filter((i) => i.family === 'popBrass');
  const byName = new Map(lanes.map((l) => [l.lane, l]));
  const pairs: BrassPair[] = [];
  for (const l of lanes) {
    if (/^PopBrass Long( \d+)?$/u.test(l.lane)) continue;
    const long = byName.get(longLaneOf(l.lane));
    if (!long) throw new Error(`brass writer: brass track "${l.lane}" has no "${longLaneOf(l.lane)}"`);
    if (brassRoleOf(l.lowLevel) !== 'stabs' || brassRoleOf(long.lowLevel) !== 'long') {
      throw new Error(`brass writer: "${l.lane}" must play a Staccato sound and "${long.lane}" a Legato one (they play ${l.lowLevel}, ${long.lowLevel})`);
    }
    pairs.push({ stabs: l.lane, long: long.lane });
  }
  const paired = new Set(pairs.flatMap((p) => [p.stabs, p.long]));
  const lone = lanes.filter((l) => !paired.has(l.lane));
  if (lone.length > 0) throw new Error(`brass writer: brass track "${lone[0]!.lane}" has no partner`);
  return pairs;
}

/** The roster's brass pair ("PopBrass" and "PopBrass Long"), if the song has one. */
function rosterPairOf(selection: SelectionResult): BrassPair | undefined {
  return brassPairsOf(selection).find((p) => p.stabs === BRASS_STABS_LANE);
}

/** The brass lanes' sections: the style's chance per section type, drawn once per type for the song. The other lanes
 *  are left as the selection had them. Brass that plays in no section leaves the song (it has no brass). */
export function brassSections(ctx: GeneratorContext, selection: SelectionResult): SelectionResult {
  const lanes = rosterPairOf(selection);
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

/** The Latin drums' accents of the song's main accented groove: its first chorus's, or where the chorus groove has
 *  no accent drum (kick, hats and ride only), the first section's in song order whose groove has. Throws when no
 *  section's drums have an accent. */
function songAccents(selection: SelectionResult, patterns: PatternResult, ts: TimeSignature): number[] {
  const drumLane = selection.instruments.find((i) => i.family === 'drums')?.lane;
  if (!drumLane) throw new Error('brass writer: Latin brass needs the drums, and the song has none');
  const order = [...patterns.segments.filter((s) => segmentType(s.segmentName) === 'chorus'), ...patterns.segments.filter((s) => segmentType(s.segmentName) !== 'chorus')];
  for (const seg of order) {
    const drums = seg.lanes[drumLane];
    const accents = drums ? accentsIn(drums.bars, ts) : [];
    if (accents.length > 0) return accents;
  }
  throw new Error('brass writer: Latin brass needs drum accents (snare, rim, clap or snap), and no section of the song has any');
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
  const pairs = brassPairsOf(selection);
  if (pairs.length === 0) return patterns;
  const style = brassStyleFor(ctx.params.genre);
  // Latin: the drums' accents of the song's main groove, its first chorus (an intro's drums may be kick only).
  const accents = style.genre === 'latin' ? songAccents(selection, patterns, ctx.timeSignature) : undefined;
  const lead = new Map((vocals?.segments ?? []).map((s) => [s.segmentName, s.bars]));
  let segments = patterns.segments;
  for (const pair of pairs) {
    const variant = Math.max(variants.get(pair.stabs) ?? 0, variants.get(pair.long) ?? 0);
    const songRng = brassSongRng(ctx, variant, pair.stabs);
    const chosen = brassVariantOf(style, songRng);
    const solo = isSoloBrass(selection.instruments.find((i) => i.lane === pair.stabs)!.lowLevel);
    const drumLane = selection.instruments.find((i) => i.family === 'drums')?.lane;
    // each section type's brass is written once, in its first section with brass, and copied to the others
    const firstOfType = new Map<string, { brass: SectionBrass; bars: number }>();
    segments = segments.map((seg, i) => {
      if (!selection.segments[i]!.activeLanes.includes(pair.stabs)) return seg;
      const section = structure[i];
      if (!section || section.name !== seg.segmentName) throw new Error(`brass writer: no structure for section "${seg.segmentName}"`);
      const type = segmentType(seg.segmentName);
      const own = lead.get(seg.segmentName);
      const first = firstOfType.get(type);
      if (first) {
        const copy = copyBrassSection(first.brass, first.bars, section.bars.length, section.bars.map((b) => b.chords), ctx.timeSignature, own);
        return { ...seg, lanes: { ...seg.lanes, [pair.stabs]: { bars: copy.stabs }, [pair.long]: { bars: copy.long } } };
      }
      const next = structure[i + 1];
      const out = writeBrassSection({
        style,
        variant: chosen,
        bars: section.bars.length,
        chords: section.bars.map((b) => b.chords),
        timeSignature: ctx.timeSignature,
        ...(lead.has(seg.segmentName) ? { lead: lead.get(seg.segmentName)! } : {}),
        sectionType: segmentType(seg.segmentName) as SegmentType,
        solo,
        ...(accents ? { accents } : {}),
        ...(drumLane && seg.lanes[drumLane] ? { drums: seg.lanes[drumLane]!.bars } : {}),
        nextIsChorus: next !== undefined && segmentType(next.name) === 'chorus',
        rng: songRng.fork(`section/${seg.segmentName}`),
        songRng,
      });
      firstOfType.set(type, { brass: out, bars: section.bars.length });
      return { ...seg, lanes: { ...seg.lanes, [pair.stabs]: { bars: out.stabs }, [pair.long]: { bars: out.long } } };
    });
  }
  return { segments };
}

/** The brass's level by section type (dB from its chorus level; owner 2026-12-10, "If I was boss": the chorus wanted it
 *  louder, the verse quieter): the thinner sections, where the same brass stands out more, sit lower. */
export const BRASS_LEVEL_DB: Readonly<Record<SegmentType, number>> = { chorus: 0, intro: 0, outro: 0, verse: -2, preChorus: -2, bridge: -2, break: -2 };

/** The signal processors with a marked song's brass at its section's level (BRASS_LEVEL_DB) on both tracks of every
 *  pair, in every section the brass plays: the engine holds a track's last level until its next point, so a chorus
 *  needs its 0 dB as much as a verse its -2. A track's own volume automation there moves by the level. Unchanged for
 *  unmarked songs. */
export function applyBrassLevels(ctx: GeneratorContext, structure: SongStructure, selection: SelectionResult, processors: ArrangementSignalProcessors): ArrangementSignalProcessors {
  if (!brassWriterOn(ctx)) return processors;
  const brass = new Set(selection.instruments.filter((i) => i.family === 'popBrass').map((i) => i.lane));
  if (brass.size === 0) return processors;
  const activeBySegment = new Map(selection.segments.map((s) => [s.segmentName, s.activeLanes]));
  const bySegment: Record<string, Record<string, SignalProcessorBlock>> = {};
  for (const [name, blocks] of Object.entries(processors.bySegment)) bySegment[name] = { ...blocks };
  for (const segment of structure) {
    const active = activeBySegment.get(segment.name);
    if (!active) throw new Error(`brass writer: no selection for section "${segment.name}"`);
    const type = segmentType(segment.name) as SegmentType;
    const db = BRASS_LEVEL_DB[type];
    if (db === undefined) throw new Error(`brass writer: no brass level for section type "${type}"`);
    const beats = segment.bars.length * beatsPerBar(ctx.timeSignature);
    for (const lane of active) {
      if (!brass.has(lane)) continue;
      const target = (bySegment[segment.name] ??= {});
      const own = (target[lane] as { volume?: AutomationPoint[] } | undefined)?.volume;
      const volume = own
        ? own.map((p) => ({ ...p, value: p.value + db }))
        : [0, beats].map((at) => ({ pointIn32ndNotes: at * 8, pointInSeconds: (at * 60) / ctx.params.bpm, value: db }));
      target[lane] = { ...(target[lane] ?? {}), volume } as SignalProcessorBlock;
    }
  }
  return { bySegment };
}
