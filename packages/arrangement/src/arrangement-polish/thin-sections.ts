// Thin sections (owner's idea, 2026-11-24; docs/superpowers/specs/2026-11-24-thin-sections-design.md): after the
// patterns are written and clashes resolved, a section whose harmony or rhythm is thin gets a partner track of the
// same kind as its thin part (Pad 2, Synths 2, …), with a sound the song does not use yet and its own pattern; then
// clashes and thinness are checked again.
//
// Measured per section, over every part except drums, bass, vocals and the loop (measured from the notes themselves):
//   - Harmony: on each beat, the notes sounding (pitch classes; a chord, strum or guitar pattern counts its chord's
//     notes; a chord-relative note, whose pitch the engine resolves, counts as one). Thin when the median beat has
//     fewer than minVoices.
//   - Rhythm: a gap bar holds a stretch of gapBeats or more beats in which no part starts a note (the bar's start and
//     end are boundaries). Thin when more than maxGapBarShare of the bars are gap bars.
// An event sounds for its duration; one without a duration (strums, guitar patterns) rings until its part's next
// onset in the bar.
//
// The loop (addThinPartners): the first thin section (song order; harmony before rhythm; intros, outros and breaks are
// sparse on purpose and never paired) whose section type and kind were not tried yet gets a partner for its thin
// part: a new lane of the part's family (Pad 2, …), a sound the song does not use yet, playing in every section of
// that type. THIN_RULES.variants pattern options are written for it on
// their own named streams (thin/<lane>#<k>), each through the clash pass; the one that helps the thin section most is
// kept, none if none helps. Then everything is measured again, up to THIN_RULES.maxAddedTracks added tracks.
//
// A song records the partners it got in its generator params (thinPartners; none recorded as none). Regenerating it
// (track edits, a new section, a new melody) replays them instead of measuring again, so a song keeps its partner
// tracks whatever its sections become, and tuning THIN_RULES never rewrites a saved song.
//
// Deterministic: measuring draws nothing; a partner's sound forks thin/<lane>/sound, its patterns thin/<lane>#<k>.

import { brassWriterOn } from './brass-writer/index.js';
import { chordNotes, parseBarBeat, parseChord } from '@casperaki/music-theory';
import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema';
import { z } from 'zod';

import type { ValidatedCatalogEntry } from '../catalog/validated-catalog.js';
import type { GeneratorContext } from '../context.js';
import type { FamilyPattern, PatternResult } from '../patterns/types.js';
import { LANE_BASE_NAMES } from '../selection/index.js';
import { InstrumentFamilySchema, type InstrumentFamily, type SelectionResult } from '../selection/types.js';
import { isSustained } from './clashes.js';
import { segmentType } from './segment-type.js';

/** The thresholds, in one place to tune by ear. */
export const THIN_RULES = {
  /** A section whose median beat has fewer sounding notes than this is harmony-thin. */
  minVoices: 3,
  /** A stretch this many beats long without any onset makes a gap bar. */
  gapBeats: 2,
  /** More than this share of gap bars makes a section rhythm-thin. */
  maxGapBarShare: 0.25,
  /** Fewer moving parts (not held) above bass and drums than this is too little motion. */
  minMovingParts: 2,
  /** Notes quieter than this velocity (of 127) count for nothing. */
  silentVelocity: 10,
  /** Pattern options written for a partner track; the one that fills best is kept. */
  variants: 4,
  /** Partner tracks added to one song at most. */
  maxAddedTracks: 2,
} as const;

export type ThinKind = 'harmony' | 'rhythm' | 'motion';
const KINDS = ['harmony', 'rhythm', 'motion'] as const;
/** Genres whose sections hold their sound on purpose: never paired for motion. */
const MOTION_EXEMPT = new Set(['ballad']);

export interface SectionThinness {
  readonly harmony: boolean;
  readonly rhythm: boolean;
  readonly motion: boolean;
  readonly medianVoices: number;
  readonly gapBars: number;
  readonly movingParts: number;
}

const CHORD_EVENTS = new Set(['chord', 'strum', 'virtualGuitarist', 'arpeggio', 'EDMArpeggiator']);

/** Lanes the measure covers: not drums, bass, vocals or the loop. */
export function isMeasured(lane: string): boolean {
  const family = lane.replace(/ \d+$/u, '');
  return family !== 'Drums' && family !== 'Bass' && family !== 'Loop' && !/vocal/iu.test(lane);
}

interface Sounding {
  readonly start: number;
  readonly end: number;
  /** Known pitch classes. */
  readonly pcs: readonly number[];
  /** Notes whose pitch the engine resolves (chord-relative). */
  readonly unknown: number;
}

/** False for a note too quiet to count (velocity below silentVelocity; a guitar event whose strings all are). */
function audible(e: unknown): boolean {
  const ev = e as { velocity?: number; velocities?: readonly number[] };
  if (Array.isArray(ev.velocities)) return ev.velocities.some((v) => v >= THIN_RULES.silentVelocity);
  return typeof ev.velocity !== 'number' || ev.velocity >= THIN_RULES.silentVelocity;
}

/** One bar (of the metre `ts`) of one lane as sounding spans (beats within the bar). */
function soundingIn(bar: FamilyPattern['bars'][number], ts: TimeSignature): Sounding[] {
  const barBeats = beatsPerBar(ts);
  const onsets = Object.entries(bar.notes)
    .map(([k, evs]) => ({ beat: parseBarBeat(k), evs: (evs ?? []).filter(audible) }))
    .filter(({ evs }) => evs.length > 0)
    .sort((a, b) => a.beat - b.beat);
  const out: Sounding[] = [];
  onsets.forEach(({ beat, evs }, i) => {
    const next = onsets[i + 1]?.beat ?? barBeats;
    for (const e of evs) {
      const ev = e as { type?: string; duration?: number; note?: number; chord?: string; strings?: readonly number[]; velocities?: readonly number[] };
      const end = typeof ev.duration === 'number' ? Math.min(barBeats, beat + ev.duration) : next;
      if (ev.type === 'note' && typeof ev.note === 'number') {
        out.push({ start: beat, end, pcs: [ev.note % 12], unknown: 0 });
      } else if (ev.type === 'strum' && Array.isArray(ev.strings)) {
        // A guitar event on the listed strings: one note per audible string (the engine voices the pitches).
        const strings = ev.strings.filter((_, i) => (ev.velocities?.[i] ?? 127) >= THIN_RULES.silentVelocity).length;
        out.push({ start: beat, end, pcs: [], unknown: strings });
      } else if (ev.type !== undefined && CHORD_EVENTS.has(ev.type) && typeof ev.chord === 'string') {
        out.push({ start: beat, end, pcs: chordNotes(parseChord(ev.chord)).map((n) => n % 12), unknown: 0 });
      } else if (ev.type === 'noteRelative') {
        out.push({ start: beat, end, pcs: [], unknown: 1 });
      } else if (ev.type === 'fretNoise') {
        out.push({ start: beat, end, pcs: [], unknown: 0 });
      } else {
        throw new Error(`thin-sections: cannot measure event ${JSON.stringify(e)}`);
      }
    }
  });
  return out;
}

function measuredLanes(lanes: Readonly<Record<string, FamilyPattern>>): [string, FamilyPattern][] {
  return Object.entries(lanes).filter(([lane]) => isMeasured(lane));
}

function barCount(lanes: readonly [string, FamilyPattern][]): number {
  return Math.max(0, ...lanes.map(([, p]) => p.bars.length));
}

/** Gap bars of the given lanes: bars with a stretch of gapBeats or more without any onset. */
function gapBarsOf(lanes: readonly FamilyPattern[], bars: number, ts: TimeSignature): number {
  let gaps = 0;
  for (let b = 0; b < bars; b++) {
    const onsets = new Set<number>();
    for (const p of lanes) {
      for (const [k, evs] of Object.entries(p.bars[b]?.notes ?? {})) if ((evs ?? []).some(audible)) onsets.add(parseBarBeat(k));
    }
    const points = [0, ...[...onsets].sort((x, y) => x - y), beatsPerBar(ts)];
    if (points.some((p, i) => i > 0 && p - points[i - 1]! >= THIN_RULES.gapBeats)) gaps++;
  }
  return gaps;
}

/** How thin a section (bars of the metre `ts`) is. */
export function measureSection(lanes: Readonly<Record<string, FamilyPattern>>, ts: TimeSignature): SectionThinness {
  const measured = measuredLanes(lanes);
  const bars = Math.max(1, barCount(measured));
  const voices: number[] = [];
  for (let b = 0; b < bars; b++) {
    const spans = measured.flatMap(([, p]) => (p.bars[b] ? soundingIn(p.bars[b]!, ts) : []));
    for (let beat = 0; beat < beatsPerBar(ts); beat++) {
      const pcs = new Set<number>();
      let unknown = 0;
      for (const s of spans) {
        if (s.start <= beat && beat < s.end) {
          s.pcs.forEach((pc) => pcs.add(pc));
          unknown += s.unknown;
        }
      }
      voices.push(pcs.size + unknown);
    }
  }
  voices.sort((a, b) => a - b);
  const medianVoices = voices[Math.floor(voices.length / 2)]!;
  const gapBars = gapBarsOf(measured.map(([, p]) => p), bars, ts);
  const movingParts = measured.filter(([, p]) => isMoving(p)).length;
  return {
    harmony: medianVoices < THIN_RULES.minVoices,
    rhythm: gapBars / bars > THIN_RULES.maxGapBarShare,
    motion: movingParts < THIN_RULES.minMovingParts,
    medianVoices,
    gapBars,
    movingParts,
  };
}

/** A part that moves: it plays something audible and does not just hold its notes. */
function isMoving(p: FamilyPattern): boolean {
  return !isSustained(p) && p.bars.some((bar) => Object.values(bar.notes).some((evs) => (evs ?? []).some(audible)));
}

/** Beats a lane sounds over the section. */
function soundingTime(p: FamilyPattern, ts: TimeSignature): number {
  return p.bars.reduce((t, bar) => t + soundingIn(bar, ts).reduce((u, s) => u + (s.end - s.start), 0), 0);
}

/** The part a thin section's partner track pairs with: for harmony the pad (else the part sounding longest), for
 *  rhythm the moving part with the most gap bars of its own. Undefined when there is none. */
export function partnerLane(lanes: Readonly<Record<string, FamilyPattern>>, kind: ThinKind, ts: TimeSignature): string | undefined {
  const measured = measuredLanes(lanes);
  const best = (cands: [string, FamilyPattern][], score: (p: FamilyPattern) => number) => {
    let pick: [string, number] | undefined;
    for (const [lane, p] of cands) {
      const s = score(p);
      if (s > 0 && (!pick || s > pick[1])) pick = [lane, s];
    }
    return pick?.[0];
  };
  if (kind === 'harmony') {
    const pads = measured.filter(([lane]) => lane.replace(/ \d+$/u, '') === 'Pad');
    return best(pads, (p) => soundingTime(p, ts)) ?? best(measured, (p) => soundingTime(p, ts));
  }
  if (kind === 'motion') {
    // The moving part (most onsets) gets a moving partner; with none moving, the harmony part.
    const onsets = (p: FamilyPattern) => p.bars.reduce((n, bar) => n + Object.values(bar.notes).filter((evs) => (evs ?? []).some(audible)).length, 0);
    return best(measured.filter(([, p]) => isMoving(p)), onsets) ?? partnerLane(lanes, 'harmony', ts);
  }
  const moving = measured.filter(([, p]) => !isSustained(p));
  return best(moving, (p) => gapBarsOf([p], p.bars.length, ts));
}

/** How much an option (a partner track, or a track switched on) helps a thin section, for the problem it was chosen
 *  for: (that problem cleared, other problems cleared, how much that problem improved, then the other gains), compared
 *  in that order. Gains: gap bars removed (rhythm), notes sounding gained (harmony), moving parts gained (motion). */
export function fillScore(before: SectionThinness, after: SectionThinness, target: ThinKind): readonly number[] {
  const gain: Record<ThinKind, number> = {
    rhythm: before.gapBars - after.gapBars,
    harmony: after.medianVoices - before.medianVoices,
    motion: after.movingParts - before.movingParts,
  };
  const cleared = (k: ThinKind) => (before[k] && !after[k] ? 1 : 0);
  const others = KINDS.filter((k) => k !== target);
  return [cleared(target), others.reduce((n, k) => n + cleared(k), 0), gain[target], ...others.map((k) => gain[k])];
}

/** Whether an option helps the problem it was chosen for (clears it or improves it). */
export function helps(score: readonly number[]): boolean {
  return score[0]! > 0 || score[2]! > 0;
}

export const RecordedThinPartnerSchema = z
  .object({
    lane: z.string().min(1),
    family: InstrumentFamilySchema,
    soundId: z.string().min(1),
    sectionType: z.string().min(1),
    kind: z.enum(KINDS),
    fork: z.string().min(1),
  })
  .strict();
export type AddedPartner = z.infer<typeof RecordedThinPartnerSchema>;

/** The generator params key holding a song's partner tracks. */
export const THIN_PARTNERS_PARAM = 'thinPartners';

/** The partner tracks a song recorded, or undefined for a song generated before they were recorded. */
export function recordedThinPartners(params: Readonly<Record<string, unknown>> | undefined): AddedPartner[] | undefined {
  const raw = params?.[THIN_PARTNERS_PARAM];
  return raw === undefined ? undefined : z.array(RecordedThinPartnerSchema).parse(raw);
}

export interface ThinPartnerInput {
  readonly ctx: GeneratorContext;
  readonly selection: SelectionResult;
  /** Writes and clash-resolves the whole song for a selection and its named lane streams. */
  readonly write: (selection: SelectionResult, laneForks: ReadonlyMap<string, string>) => PatternResult;
  /** The sounds a lane of the family may use in the song's genre. */
  readonly soundPool: (family: InstrumentFamily) => readonly ValidatedCatalogEntry[];
  /** Lane names a partner may not take (tracks the user added by edits). */
  readonly reservedNames: ReadonlySet<string>;
}

export interface ThinPartnerResult {
  readonly selection: SelectionResult;
  readonly laneForks: Map<string, string>;
  readonly patterns: PatternResult;
  readonly added: AddedPartner[];
}

const better = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
};
/** Section types that are sparse on purpose (they drop out): never paired. */
const SPARSE_ON_PURPOSE = new Set(['break']);
/** Section types measured after the main sections, which first borrow a partner track the song already has. */
const EDGES = new Set(['intro', 'outro']);

export function addThinPartners(input: ThinPartnerInput): ThinPartnerResult {
  const { ctx, write, soundPool, reservedNames } = input;
  let selection = input.selection;
  let laneForks = new Map<string, string>();
  let patterns = write(selection, laneForks);
  const added: AddedPartner[] = [];
  const tried = new Set<string>();

  const ownLanes = new Set(input.selection.instruments.map((i) => i.lane));
  /** Tracks this pass added (switching on the song's own tracks does not count). */
  const newLanes = () => new Set(added.map((a) => a.lane).filter((l) => !ownLanes.has(l))).size;
  const motionExempt = MOTION_EXEMPT.has(ctx.params.genre);

  for (;;) {
    const target = firstThin(patterns, tried, motionExempt, ctx.timeSignature);
    if (!target) break;
    tried.add(`${target.type}:${target.kind}`);
    // A genre recipe fixes this section type's parts (Casperaki Pop's lean verse): no partner, no track switched on.
    if (ctx.recipe?.sectionParts?.[target.type] || ctx.recipe?.partsPlan) continue;
    const lanes = patterns.segments[target.index]!.lanes;
    const before = measureSection(lanes, ctx.timeSignature);

    // Before adding a track, switch on one the song already has in this section type (no new sound, not counted
    // toward the limit): with too little motion, any track of the song that is off here; an intro or outro also
    // borrows a partner track added for the main sections.
    const switchable = new Set<string>();
    if (target.kind === 'motion') {
      // (not the brass writer's brass: it places itself, after this)
      for (const i of selection.instruments) if (isMeasured(i.lane) && i.family !== 'drums' && i.family !== 'bass' && !(i.family === 'popBrass' && brassWriterOn(ctx))) switchable.add(i.lane);
    }
    if (EDGES.has(target.type)) for (const a of added) if (!ownLanes.has(a.lane)) switchable.add(a.lane);
    const activeHere = new Set(selection.segments[target.index]!.activeLanes);
    let on: { score: readonly number[]; selection: SelectionResult; patterns: PatternResult; partner: AddedPartner } | undefined;
    for (const lane of switchable) {
      if (activeHere.has(lane)) continue;
      const inst = selection.instruments.find((i) => i.lane === lane)!;
      const candidate = activate(selection, lane, target.type);
      const written = write(candidate, laneForks);
      const score = fillScore(before, measureSection(written.segments[target.index]!.lanes, ctx.timeSignature), target.kind);
      const partner: AddedPartner = {
        lane,
        family: inst.family,
        soundId: inst.entry.id,
        sectionType: target.type,
        kind: target.kind,
        fork: laneForks.get(lane) ?? `lane/${lane}`,
      };
      if (!on || better(score, on.score)) on = { score, selection: candidate, patterns: written, partner };
    }
    if (on && helps(on.score)) {
      selection = on.selection;
      patterns = on.patterns;
      added.push(on.partner);
      continue;
    }
    if (newLanes() >= THIN_RULES.maxAddedTracks) continue;

    const partner = partnerLane(lanes, target.kind, ctx.timeSignature);
    if (!partner) continue;
    const partnerInst = selection.instruments.find((i) => i.lane === partner);
    if (!partnerInst) throw new Error(`thin-sections: lane "${partner}" plays in "${target.segmentName}" but is not in the selection`);
    const family = partnerInst.family;
    const used = new Set(selection.instruments.map((i) => i.entry.id));
    const unused = soundPool(family).filter((e) => !used.has(e.id));
    if (unused.length === 0) continue;
    // Sounds tagged with the song's genre first. Several families have none for some genres (urban keys): then the
    // family's any-genre pool, recorded as a fallback pick exactly as selection records its own.
    const genre = ctx.params.genre;
    const tagged = unused.filter((e) => e.mainStyle === genre || (e.addStyles as readonly string[]).includes(genre));
    const pickSource = tagged.length > 0 ? ('genre' as const) : ('fallback' as const);

    const taken = new Set([...selection.instruments.map((i) => i.lane), ...reservedNames]);
    const lane = freeName(family, taken);
    const entry = ctx.rng.fork(`thin/${lane}/sound`).pick(tagged.length > 0 ? tagged : unused);
    const candidate = withLane(
      selection,
      { lane, family, lowLevel: entry.lowLevel, entry, essential: false, perSegment: true, pickSource },
      target.type,
    );

    let best: { score: readonly number[]; forks: Map<string, string>; patterns: PatternResult; fork: string } | undefined;
    for (let k = 1; k <= THIN_RULES.variants; k++) {
      const fork = `thin/${lane}#${k}`;
      const forks = new Map(laneForks).set(lane, fork);
      const written = write(candidate, forks);
      const score = fillScore(before, measureSection(written.segments[target.index]!.lanes, ctx.timeSignature), target.kind);
      if (!best || better(score, best.score)) best = { score, forks, patterns: written, fork };
    }
    if (!best || !helps(best.score)) continue;

    selection = candidate;
    laneForks = best.forks;
    patterns = best.patterns;
    added.push({ lane, family, soundId: entry.id, sectionType: target.type, kind: target.kind, fork: best.fork });
  }
  return { selection, laneForks, patterns, added };
}

/** Adds the recorded partner tracks to the selection as they were chosen (same sound, sections of the same type,
 *  same pattern stream), without measuring. */
export function replayThinPartners(
  input: Omit<ThinPartnerInput, 'soundPool' | 'reservedNames'> & {
    recorded: readonly AddedPartner[];
    /** The catalog sound a recorded partner uses (undefined: not a sound of that family for the genre). */
    soundFor: (family: InstrumentFamily, soundId: string) => ValidatedCatalogEntry | undefined;
  },
): ThinPartnerResult {
  const { ctx, write, recorded, soundFor } = input;
  const genre = ctx.params.genre;
  let selection = input.selection;
  const laneForks = new Map<string, string>();
  for (const p of recorded) {
    // The brass writer places a marked song's brass itself (brass-writer/): brass a song switched on before it was moved
    // onto the writer is not replayed.
    if (p.family === 'popBrass' && brassWriterOn(ctx)) continue;
    // A track the song has of its own, switched on in this section type.
    const own = input.selection.instruments.find((i) => i.lane === p.lane);
    if (own) {
      if (own.entry.id !== p.soundId) throw new Error(`thin-sections: recorded "${p.lane}" plays ${p.soundId}, the song's track plays ${own.entry.id}`);
      selection = activate(selection, p.lane, p.sectionType);
      continue;
    }
    // A later entry for a partner already replayed is a section type that borrowed it.
    if (laneForks.has(p.lane)) {
      if (laneForks.get(p.lane) !== p.fork) throw new Error(`thin-sections: recorded partner "${p.lane}" has two pattern streams`);
      selection = activate(selection, p.lane, p.sectionType);
      continue;
    }
    if (selection.instruments.some((i) => i.lane === p.lane)) throw new Error(`thin-sections: recorded partner "${p.lane}" is already a track of the song`);
    const entry = soundFor(p.family, p.soundId);
    if (!entry) throw new Error(`thin-sections: recorded partner "${p.lane}": sound ${p.soundId} is not a ${p.family} sound for ${genre}`);
    const tagged = entry.mainStyle === genre || (entry.addStyles as readonly string[]).includes(genre);
    selection = withLane(selection, { lane: p.lane, family: p.family, lowLevel: entry.lowLevel, entry, essential: false, perSegment: true, pickSource: tagged ? 'genre' : 'fallback' }, p.sectionType);
    laneForks.set(p.lane, p.fork);
  }
  return { selection, laneForks, patterns: write(selection, laneForks), added: [...recorded] };
}

/** The lane switched on in every section of the type as well. */
function activate(selection: SelectionResult, lane: string, sectionType: string): SelectionResult {
  return {
    ...selection,
    segments: selection.segments.map((seg) =>
      segmentType(seg.segmentName) === sectionType && !seg.activeLanes.includes(lane) ? { ...seg, activeLanes: [...seg.activeLanes, lane] } : seg,
    ),
  };
}

function withLane(selection: SelectionResult, lane: SelectionResult['instruments'][number], sectionType: string): SelectionResult {
  return {
    ...selection,
    instruments: [...selection.instruments, lane],
    segments: selection.segments.map((seg) =>
      segmentType(seg.segmentName) === sectionType ? { ...seg, activeLanes: [...seg.activeLanes, lane.lane] } : seg,
    ),
  };
}

/** The first thin section whose type and kind were not tried yet: the main sections in song order, then intros and
 *  outros; harmony, then rhythm, then motion (not for ballads). Breaks are never paired. */
function firstThin(
  patterns: PatternResult,
  tried: ReadonlySet<string>,
  motionExempt: boolean,
  ts: TimeSignature,
): { index: number; segmentName: string; type: string; kind: ThinKind } | undefined {
  for (const edges of [false, true]) {
    for (let index = 0; index < patterns.segments.length; index++) {
      const seg = patterns.segments[index]!;
      const type = segmentType(seg.segmentName);
      if (SPARSE_ON_PURPOSE.has(type) || EDGES.has(type) !== edges) continue;
      const m = measureSection(seg.lanes, ts);
      for (const kind of KINDS) {
        if (kind === 'motion' && motionExempt) continue;
        if (m[kind] && !tried.has(`${type}:${kind}`)) return { index, segmentName: seg.segmentName, type, kind };
      }
    }
  }
  return undefined;
}

function freeName(family: InstrumentFamily, taken: ReadonlySet<string>): string {
  const base = LANE_BASE_NAMES[family];
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}
