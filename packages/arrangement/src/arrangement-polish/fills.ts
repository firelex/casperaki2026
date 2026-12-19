// Drum fills — legacy-derived `_getFill` rules + a small ASCII-grid bank.
//
// Per docs/53aa-step16-arrangement-polish-import.md. Each drums-active
// segment receives a `FillBlock` keyed by drum lane — the schema's
// `FillBlockSchema` shape mirrors the legacy `FillGeneratorClass` output:
//
//   { reset: false, patterns: { patternFourthBar: { lane: '<grid>' }, ... } }
//
// The brain port stops at lowering the *placement* (which fill slot ends
// up in the FillBlock) and the *grid contents* (which clap/snare/tom variant
// was picked); the engine adapter is unchanged and currently leaves the
// FillBlock unconsumed (deferred to a later engine-bridge PR; see docs/53k
// engine-bridge inventory).

import { drumStepsPerBar, type Segment, type SongStructure, type FillBlock } from '@casperaki/song-schema';

import { recipeLessons, withLessons, type GeneratorContext } from '../context.js';
import type { Rng } from '@casperaki/music-theory';
import type { SelectionResult } from '../selection/types.js';
import {
  loadArrangementRules,
  loadFillBank,
  type FillAdd,
  type FillBank,
  type FillCategory,
  type FillInnerRule,
  type FillSegmentRule,
  type FillStyleBranch,
  type FillVariant,
} from './data.js';
import { segmentType } from './segment-type.js';
import { figureFill, fillFamily, SongFills, type FillFamily, type FillSize } from './fill-vocabulary.js';
import { hasEdmBuilds } from './edm-builds.js';

/** The generator param giving named sections their own fills (owner 2026-12-02 on Casper Pop: "the fill mid-chorus is
 *  a tad too boring", and the clap roll in the rap verse): section name -> fill slot -> a figure of the fill vocabulary
 *  and its length in beats, or null for no fill there. Drawn from their own stream: the other fills stay as they were. */
export const SECTION_FILLS_PARAM = 'sectionFills';
/** `take` draws another fill of the same figure (another rhythm, other sounds); `over` lays the figure over the drawn
 *  fill's end (owner 2026-12-02: "perhaps a hint of a stutter there ... so it's not so predictable") instead of
 *  replacing it. */
type SectionFill =
  | { readonly figure: string; readonly beats: number; readonly take?: number; readonly over?: boolean }
  /** New fill (owner 2026-12-13): another fill of this size from the song's own figures; each take a new one. */
  | { readonly size: FillSize; readonly take: number }
  /** A fill given as is, lane -> one bar of the 32nd-note grid in the song's metre (owner 2026-12-02: one chorus's fill
   *  in every chorus). */
  | { readonly grids: Readonly<Record<string, string>> }
  | null;

function sectionFillsOf(ctx: GeneratorContext, section: string): Partial<Record<FillSlot, SectionFill>> | undefined {
  const raw = ctx.params.params?.[SECTION_FILLS_PARAM];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`params.${SECTION_FILLS_PARAM} must map section names to their fills`);
  const own = (raw as Record<string, unknown>)[section];
  if (own === undefined) return undefined;
  if (typeof own !== 'object' || own === null) throw new Error(`params.${SECTION_FILLS_PARAM}.${section} must map fill slots to fills`);
  for (const [slot, fill] of Object.entries(own)) {
    if (!(FILL_SLOTS as readonly string[]).includes(slot)) throw new Error(`params.${SECTION_FILLS_PARAM}.${section}: no fill slot "${slot}" (${FILL_SLOTS.join(', ')})`);
    if (fill === null) continue;
    const size = (fill as { size?: unknown }).size;
    if (size !== undefined) {
      if (size !== 'small' && size !== 'medium' && size !== 'big') throw new Error(`params.${SECTION_FILLS_PARAM}.${section}.${slot}.size: small, medium or big expected`);
      if (!Number.isInteger((fill as { take?: unknown }).take) || ((fill as { take: number }).take < 1)) throw new Error(`params.${SECTION_FILLS_PARAM}.${section}.${slot}.take: a whole number from 1 expected`);
      continue;
    }
    const grids = (fill as { grids?: unknown }).grids;
    if (grids !== undefined) {
      const cells = drumStepsPerBar(ctx.timeSignature, 'legacy');
      const cell = /^[-x0]+$/u;
      if (typeof grids !== 'object' || grids === null || !Object.values(grids).every((g) => typeof g === 'string' && g.length === cells && cell.test(g))) {
        throw new Error(`params.${SECTION_FILLS_PARAM}.${section}.${slot}.grids: lane -> ${cells} cells of x, 0 or - expected (one ${ctx.timeSignature} bar)`);
      }
      continue;
    }
    if (typeof fill !== 'object' || typeof (fill as { figure?: unknown }).figure !== 'string' || typeof (fill as { beats?: unknown }).beats !== 'number') {
      throw new Error(`params.${SECTION_FILLS_PARAM}.${section}.${slot}: { figure, beats }, { grids } or null expected`);
    }
  }
  return own as Partial<Record<FillSlot, SectionFill>>;
}

// Legacy `[ 'edm','brightPop','schlager' ].includes(parameters.style)` — these
// genres use the clap-based EDM fill GRID branch; everything else uses `default`.
const EDM_FILL_STYLE_GENRES: ReadonlySet<string> = new Set(['edm', 'brightPop', 'schlager']);

// docs/62 A1 — legacy `_getFill`'s second gate `[latin,organicVibes,rock]`
// selects the RICH placement branch (intro end-fills, chorus mediumFill|bigFill
// middle + bigFill end, break/bridge by-next end-fills). All other fill-enabled
// genres (edm/brightPop/schlager) use the leaner `default` branch. This is the
// PLACEMENT gate — orthogonal to EDM_FILL_STYLE_GENRES (the grid-bank branch).
const RICH_FILL_GENRES: ReadonlySet<string> = new Set(['latin', 'organicVibes', 'rock']);

// One bar of the legacy 32nd-note grid: 4 beats × 8 slots.
const SLOTS_PER_BAR = 32;
const SLOTS_PER_BEAT = 8;

// docs/58i — activation is now keyed by lane display name; the drums lane is
// always the essential `Drums` lane.
const DRUMS_DISPLAY_NAME = 'Drums';
const FILL_SLOTS = [
  'patternFourthBar',
  'patternTwelfthBar',
  'patternMiddleOfSegment',
  'patternEndOfSegment',
] as const;
type FillSlot = (typeof FILL_SLOTS)[number];

const FILL_CATEGORIES: readonly FillCategory[] = ['smallFill', 'mediumFill', 'bigFill'];

function isFillCategory(value: string): value is FillCategory {
  return (FILL_CATEGORIES as readonly string[]).includes(value);
}

export interface ArrangementFills {
  /** segment name → display-name → FillBlock */
  readonly bySegment: Readonly<Record<string, Readonly<Record<string, FillBlock>>>>;
}

/**
 * Build drum fills per segment. Pure: never mutates `structure` or
 * `selection`. The returned map only includes segments that actually
 * produced a non-empty fill block — callers should not emit empty entries
 * downstream.
 */
export function generateFills(
  ctx: GeneratorContext,
  structure: SongStructure,
  selection: SelectionResult,
  /** The sections a snare roll ends (EDM builds: no end fill over a roll). */
  rolled: ReadonlySet<string> = new Set(),
): ArrangementFills {
  const rules = loadArrangementRules();
  const bank = loadFillBank();
  const rng = ctx.rng.fork('fills');

  if (!rules.fillStylesByGenre.includes(ctx.params.genre)) {
    return { bySegment: {} };
  }

  const activityByName = new Map(
    selection.segments.map((s) => [s.segmentName, new Set(s.activeLanes)]),
  );

  const styleBranch: FillStyleBranch = EDM_FILL_STYLE_GENRES.has(ctx.params.genre)
    ? 'edm'
    : 'default';
  // The fills themselves come from the fill vocabulary (fill-vocabulary.ts), from their own stream so the placement
  // draws stay as they were.
  // EDM's club fills come with its club rules (songs made before them keep the electronic set).
  const family = ctx.recipe?.partsPlan === 'club' || ctx.recipe?.partsPlan === 'clubExtended' ? 'club' : fillFamily(ctx.params.genre);
  // EDM builds (owner 2026-12-05): a fill ends every section no roll ends, fills carry accents and ghost notes, and the
  // 4th- and 12th-bar fills go only where the engine plays them (sections of 16 bars or more).
  const builds = hasEdmBuilds(ctx);
  const songFills = new SongFills(ctx.timeSignature, ctx.rng.fork('fills/vocabulary'), family, withLessons(ctx), builds);
  /** End fills so far by section type: a type's second end fill is bigger than its first. */
  const endFills = new Map<string, number>();
  const lessons = recipeLessons(ctx);
  // The first section of each type's fills, for the lessons' repeated fills.
  const firstOfType = new Map<string, FillBlock>();
  const isRich = RICH_FILL_GENRES.has(ctx.params.genre);

  const bySegment: Record<string, Record<string, FillBlock>> = {};

  for (let i = 0; i < structure.length; i++) {
    const segment = structure[i]!;
    const active = activityByName.get(segment.name);
    if (!active || !active.has(DRUMS_DISPLAY_NAME)) continue;

    const type = segmentType(segment.name);
    const rule = rules.fills[type];
    if (!rule) continue;

    const nextSegment: Segment | undefined = structure[i + 1];
    const nextType = nextSegment ? segmentType(nextSegment.name) : undefined;

    const legacyDrawn = buildFillBlockForSegment(rng, segment, rule, bank, nextType, styleBranch, type, ctx.params.genre, isRich, songFills, builds);
    const drawn = builds && nextSegment && !rolled.has(segment.name) ? withEndFill(legacyDrawn, songFills, nextType === 'chorus' || (endFills.get(type) ?? 0) > 0 ? 'big' : 'medium') : legacyDrawn;
    if (drawn !== legacyDrawn) endFills.set(type, (endFills.get(type) ?? 0) + 1);
    const nudged = lessons ? withLessonFills(drawn, lessons, type, firstOfType.get(type), (what) => ctx.rng.fork(`fills/lessons/${what}/${segment.name}`)) : drawn;
    if (nudged && !firstOfType.has(type)) firstOfType.set(type, nudged);
    const block = withSectionFills(
      nudged,
      sectionFillsOf(ctx, segment.name),
      (slot, take) => ctx.rng.fork(`fills/section/${segment.name}/${slot}/${take}`),
      family,
      segment.bars.length,
      songFills,
    );
    if (block) bySegment[segment.name] = { [DRUMS_DISPLAY_NAME]: block };
  }

  return { bySegment };
}

/** EDM builds: the section ends with a fill of `size` from the song's vocabulary (unless it has one already). */
function withEndFill(block: FillBlock | undefined, songFills: SongFills, size: FillSize): FillBlock | undefined {
  const patterns = (block?.patterns ?? {}) as Record<string, Record<string, string>>;
  if (patterns['patternEndOfSegment']) return block;
  return { reset: block?.reset ?? false, patterns: { ...patterns, patternEndOfSegment: songFills.next(size) } };
}

/** The recipe's lessons on a section's drawn fills, each a coin from its own stream: fills left out of lighter sections
 *  (all but the one ending the section), a fill repeating the same slot's fill of the type's first section. */
function withLessonFills(
  block: FillBlock | undefined,
  lessons: NonNullable<ReturnType<typeof recipeLessons>>,
  type: string,
  first: FillBlock | undefined,
  rngFor: (what: string) => Rng,
): FillBlock | undefined {
  if (!block) return block;
  const patterns: Record<string, Record<string, string>> = { ...(block.patterns as Record<string, Record<string, string>>) };
  const lighter = lessons.lighterFills;
  if (lighter?.sectionTypes.includes(type)) {
    const coin = rngFor('lighter');
    for (const slot of FILL_SLOTS) if (slot !== 'patternEndOfSegment' && patterns[slot] && coin.next() < lighter.share) delete patterns[slot];
  }
  const repeat = lessons.repeatFills;
  if (repeat?.sectionTypes.includes(type) && first && first !== block) {
    const coin = rngFor('repeat');
    const earlier = first.patterns as Record<string, Record<string, string>>;
    for (const slot of FILL_SLOTS) if (patterns[slot] && earlier[slot] && coin.next() < repeat.share) patterns[slot] = { ...earlier[slot] };
  }
  return Object.keys(patterns).length > 0 ? { ...block, patterns } : undefined;
}

/** `figure` over `drawn`: the figure's cells where it plays (its window), the drawn fill's elsewhere. */
function overlaid(drawn: Readonly<Record<string, string>> | undefined, figure: Readonly<Record<string, string>>, slot: FillSlot): Record<string, string> {
  if (!drawn) throw new Error(`params.${SECTION_FILLS_PARAM}: "over" needs a drawn fill in ${slot}, and the section has none there`);
  const out: Record<string, string> = { ...drawn };
  for (const [lane, grid] of Object.entries(figure)) {
    const base = out[lane] ?? '-'.repeat(grid.length);
    out[lane] = [...grid].map((c, i) => (c === '-' ? base[i] ?? '-' : c)).join('');
  }
  return out;
}

/** A section's own fills (SECTION_FILLS_PARAM) in place of the drawn ones. */
function withSectionFills(
  block: FillBlock | undefined,
  own: Partial<Record<FillSlot, SectionFill>> | undefined,
  rngFor: (slot: FillSlot, take: number) => Rng,
  family: FillFamily,
  barCount: number,
  songFills: SongFills,
): FillBlock | undefined {
  if (!own) return block;
  const patterns: Record<string, Record<string, string>> = { ...(block?.patterns as Record<string, Record<string, string>> | undefined) };
  for (const slot of FILL_SLOTS) {
    if (!(slot in own)) continue;
    const fill = own[slot]!;
    if (fill === null) {
      delete patterns[slot];
      continue;
    }
    if (!slotApplies(slot, barCount)) throw new Error(`params.${SECTION_FILLS_PARAM}: a ${barCount}-bar section has no ${slot}`);
    if ('grids' in fill) {
      patterns[slot] = { ...fill.grids };
      continue;
    }
    if ('size' in fill) {
      patterns[slot] = new SongFills(songFills.timeSignature, rngFor(slot, fill.take), family, false, songFills.accented, songFills.weights).next(fill.size);
      continue;
    }
    const made = figureFill(songFills.timeSignature, rngFor(slot, fill.take ?? 1), family, fill.figure, fill.beats);
    patterns[slot] = fill.over ? overlaid(patterns[slot], made, slot) : made;
  }
  return Object.keys(patterns).length > 0 ? { reset: block?.reset ?? false, patterns } : undefined;
}

function buildFillBlockForSegment(
  rng: Rng,
  segment: Segment,
  rule: FillSegmentRule,
  bank: FillBank,
  nextType: string | undefined,
  styleBranch: FillStyleBranch,
  type: string,
  genre: string,
  isRich: boolean,
  songFills: SongFills,
  builds: boolean,
): FillBlock | undefined {
  const barCount = segment.bars.length;

  // docs/62 A1 — intro uses the legacy coin logic (drums.js:88-95): rock ALWAYS
  // gets an end-fill; latin/organicVibes get one on a 50% coin; edm/brightPop
  // none. The coin must be drawn for latin/organicVibes even when it lands false.
  if (type === 'intro') {
    return buildIntroFillBlock(rng, rule, bank, genre, styleBranch, songFills);
  }

  // RICH (latin/organicVibes/rock) vs default (edm/brightPop/schlager) branch.
  const inner = isRich ? rule.rich : rule.default;
  if (!inner) return undefined;

  const slotCategories: Partial<Record<FillSlot, FillCategory>> = {};
  for (const slot of FILL_SLOTS) {
    const category = resolveCategoryForSlot(slot, inner, nextType, rng);
    if (!category) continue;
    if (!slotApplies(slot, barCount)) continue;
    // The engine plays a 4th- or 12th-bar fill only in a section of 16 bars or more (Resolver.h applyDrumFill).
    if (builds && (slot === 'patternFourthBar' || slot === 'patternTwelfthBar') && barCount < 16) continue;
    slotCategories[slot] = category;
  }

  if (Object.keys(slotCategories).length === 0) return undefined;

  const patterns: Record<string, Record<string, string>> = {};
  for (const slot of FILL_SLOTS) {
    const cat = slotCategories[slot];
    if (!cat) continue;
    const grids = renderFill(rng, bank, cat, styleBranch, songFills);
    if (grids && Object.keys(grids).length > 0) patterns[slot] = grids;
  }

  return { reset: false, patterns };
}

// ---------------------------------------------------------------------------
// Legacy fill composition — port of FillGeneratorClass._add{Small,Medium,Big}Fill.
// ---------------------------------------------------------------------------

/** Weighted variant pick (legacy `selectRandomly` over a repeated array). */
function pickVariant(rng: Rng, pool: readonly FillVariant[]): FillVariant {
  let total = 0;
  for (const v of pool) total += v.weight ?? 1;
  let roll = rng.int(0, total - 1);
  for (const v of pool) {
    roll -= v.weight ?? 1;
    if (roll < 0) return v;
  }
  return pool[pool.length - 1]!;
}

/** Small fills a song leaves out, so not every phrase ends with one (owner 2026-12-02: the fills were repetitive). */
const SMALL_FILL_SKIP_SHARE = 0.3;
const FILL_SIZES: Readonly<Record<FillCategory, FillSize>> = { smallFill: 'small', mediumFill: 'medium', bigFill: 'big' };

/** One fill of `category` from the song's fill vocabulary, or none (a skipped small fill). The legacy bank draw still
 *  happens, so the placement stream stays as it was. */
function renderFill(
  rng: Rng,
  bank: FillBank,
  category: FillCategory,
  styleBranch: FillStyleBranch,
  songFills: SongFills,
): Record<string, string> | undefined {
  legacyFill(rng, bank, category, styleBranch);
  if (category === 'smallFill' && songFills.coin(SMALL_FILL_SKIP_SHARE)) return undefined;
  return songFills.next(FILL_SIZES[category]);
}

/** The legacy fill bank's fill of `category`/`styleBranch` (FillGeneratorClass), lane → grid. */
function legacyFill(
  rng: Rng,
  bank: FillBank,
  category: FillCategory,
  styleBranch: FillStyleBranch,
): Record<string, string> {
  const variant = pickVariant(rng, bank.categories[category][styleBranch]);
  const lanes: Record<string, string> = {};
  composeVariant(rng, bank, variant, styleBranch, lanes);
  // Legacy `_cleanUpDrumPattern` drops lanes that ended up all-rest.
  for (const lane of Object.keys(lanes)) {
    if (!/[x0]/u.test(lanes[lane]!)) delete lanes[lane];
  }
  return lanes;
}

function composeVariant(
  rng: Rng,
  bank: FillBank,
  variant: FillVariant,
  styleBranch: FillStyleBranch,
  lanes: Record<string, string>,
): void {
  // `expandMiddleFill` first lays down a freshly-picked mediumFill (:275).
  if (variant.composeFrom) {
    const inner = pickVariant(rng, bank.categories[variant.composeFrom][styleBranch]);
    composeVariant(rng, bank, inner, styleBranch, lanes);
  }
  for (const step of variant.steps) {
    if ('add' in step) {
      applyAdd(rng, step.add, lanes);
    } else {
      const k = rng.int(0, step.choice.count - 1);
      const adds = step.choice.cases[String(k)];
      if (adds) for (const add of adds) applyAdd(rng, add, lanes);
    }
  }
}

/** Port of legacy `_addHits`: overlay one chosen grid at slot (4+beat)*8. */
function applyAdd(rng: Rng, add: FillAdd, lanes: Record<string, string>): void {
  const lane = add.lanes[rng.int(0, add.lanes.length - 1)]!;
  const grid = add.grids[rng.int(0, add.grids.length - 1)]!.replace(/\s+/gu, '');
  const slot = (4 + add.beat) * SLOTS_PER_BEAT;
  const base = lanes[lane] ?? '-'.repeat(SLOTS_PER_BAR);
  // Legacy substring splice — a grid that runs past slot 32 grows the lane
  // string exactly as `_addHits` does (e.g. the EDM clap beat:-1 cases).
  lanes[lane] = base.slice(0, slot) + grid + base.slice(slot + grid.length);
}

/** docs/62 A1 — intro fill (legacy drums.js:88-95). rock ⇒ always end-fill;
 *  latin/organicVibes ⇒ end-fill on a 50% coin (coin drawn regardless);
 *  edm/brightPop ⇒ none. The end-fill category is picked from rule.rich's
 *  patternEndOfSegment pool (['smallFill','mediumFill']). */
function buildIntroFillBlock(
  rng: Rng,
  rule: FillSegmentRule,
  bank: FillBank,
  genre: string,
  styleBranch: FillStyleBranch,
  songFills: SongFills,
): FillBlock | undefined {
  let place = false;
  if (genre === 'rock') {
    place = true; // legacy short-circuits `rock || (...)` — no coin for rock.
  } else if (genre === 'latin' || genre === 'organicVibes') {
    place = rng.pick([false, true]); // coin consumes a draw even when false.
  }
  if (!place) return undefined;

  const category = resolvePoolOrConst(rule.rich?.patternEndOfSegment, rng);
  if (!category) return undefined;
  const grids = renderFill(rng, bank, category, styleBranch, songFills);
  if (!grids || Object.keys(grids).length === 0) return undefined;
  return { reset: false, patterns: { patternEndOfSegment: grids } };
}

/** A fill slot value is a constant category string (0 RNG draws) or a pool to
 *  `selectRandomly` from (1 draw — including a length-1 pool, matching legacy
 *  `selectRandomly(['bigFill'])`). */
function resolvePoolOrConst(value: unknown, rng: Rng): FillCategory | undefined {
  if (typeof value === 'string') return isFillCategory(value) ? value : undefined;
  if (Array.isArray(value) && value.length > 0) {
    const choice = value[rng.int(0, value.length - 1)];
    return typeof choice === 'string' && isFillCategory(choice) ? choice : undefined;
  }
  return undefined;
}

function resolveCategoryForSlot(
  slot: FillSlot,
  inner: FillInnerRule,
  nextType: string | undefined,
  rng: Rng,
): FillCategory | undefined {
  // 1. Explicit per-slot value (constant string or pool array). `null` = no fill.
  const direct = (inner as Record<string, unknown>)[slot];
  if (direct === null) return undefined;
  if (direct !== undefined) return resolvePoolOrConst(direct, rng);

  // 2. patternEndOfSegment dispatch by next segment-type (constant or pool).
  if (slot === 'patternEndOfSegment' && inner.patternEndOfSegmentByNext) {
    const value =
      (nextType && inner.patternEndOfSegmentByNext[nextType]) ??
      inner.patternEndOfSegmentByNext['default'];
    return resolvePoolOrConst(value, rng);
  }
  return undefined;
}

function slotApplies(slot: FillSlot, barCount: number): boolean {
  // Place the fill only if the segment is long enough to host it.
  // Bar indices match the legacy 0-indexed grid placement (4th bar = index 3).
  switch (slot) {
    case 'patternFourthBar':
      return barCount >= 4;
    case 'patternTwelfthBar':
      return barCount >= 12;
    case 'patternMiddleOfSegment':
      return barCount >= 2;
    case 'patternEndOfSegment':
      return barCount >= 1;
  }
}
