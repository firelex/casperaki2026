// Step 6 — pattern generator orchestration (docs/58i lane dispatch).
//
// Takes the structure (with chords) plus the selection result and returns
// per-segment patterns keyed by LANE display name. For each segment we walk
// its `activeLanes`, look the lane up in the roster, and dispatch to the
// generator for the lane's catalog-family classifier. A family may appear on
// more than one lane (e.g. rock's two electric guitars) — each lane gets its
// own pattern, forked by lane name so duplicate-family lanes diverge.
//
// Determinism: each lane forks `ctx.rng.fork('lane/<laneName>')` before the
// family generator forks its own `patterns/<family>` stream, so reordering or
// adding a lane never shifts another lane's draws.

import { brassWriterOn } from '../arrangement-polish/brass-writer/index.js';
import { parseChord } from '@casperaki/music-theory';
import type { GeneratorContext } from '../context.js';
import { FOUR_FOUR, type Segment, type SongStructure, type TimeSignature } from '@casperaki/song-schema';
import { type InstrumentFamily, type SelectionResult } from '../selection/types.js';
import { authoredStylesForSong } from './authored-bank.js';
import { emitAuthoredPatterns, familyTakesKind, guitarStyleStrummed, isSlowAttack, patternMetre, shortNoteStyle } from './chord-tones.js';
import { generateBassPattern } from './bass.js';
import { generateDrumPattern } from './drums.js';
import { generateGuitarPattern } from './guitar.js';
import { virtualGuitaristBankHasPatterns } from './virtual-guitarist-bank.js';
import { generateKeysPattern } from './keys.js';
import { generateAnsweringLine, sectionSungSpans } from './answering-lines.js';
import type { VocalResult } from '../vocals/types.js';
import { generateBrassPattern, generateOrchestralPattern, generateStringsPattern } from './orchestral.js';
import { generatePadPattern } from './pad.js';
import { generateMetreTonalPattern } from './tonal-metre.js';
import { lanePreviewFromParams, type LanePreview } from './proposals.js';
import { generatePluckedSynthsPattern, generateSynthsPattern } from './synths.js';
import type { FamilyPattern, PatternResult, SegmentPatterns } from './types.js';

export {
  generateBassPattern,
  generateBrassPattern,
  generateDrumPattern,
  generateGuitarPattern,
  generateKeysPattern,
  generateOrchestralPattern,
  generatePadPattern,
  generatePluckedSynthsPattern,
  generateStringsPattern,
  generateSynthsPattern,
};

// Family classifier → its pattern generator. Each generator still takes
// `(ctx, segment, activity)` and self-gates on the family string, so we pass
// a single-element `[family]` activity to drive it for the dispatched lane.
type FamilyGenerator = (
  ctx: GeneratorContext,
  segment: Segment,
  activity: readonly InstrumentFamily[],
) => FamilyPattern | undefined;

const GENERATOR_BY_FAMILY: Readonly<Record<InstrumentFamily, FamilyGenerator>> = {
  drums: generateDrumPattern,
  // Bass is generated in its own pass (with the drum pattern and the song's chord roots).
  bass: () => {
    throw new Error('generatePatterns: bass is generated in pass 2, not through the family table');
  },
  keys: generateKeysPattern,
  pad: generatePadPattern,
  guitar: generateGuitarPattern,
  synths: generateSynthsPattern,
  pluckedSynths: generatePluckedSynthsPattern,
  popStrings: generateStringsPattern,
  popBrass: generateBrassPattern,
  orchestral: generateOrchestralPattern,
};

export function generatePatterns(
  ctx: GeneratorContext,
  structure: SongStructure,
  selection: SelectionResult,
  /** Per-lane pattern variation (sequencer "new pattern"): lane → variation
   *  number. Variation n > 0 forks `lane/<name>#v<n>` instead of `lane/<name>`,
   *  so only that lane's draws change. */
  laneVariants: ReadonlyMap<string, number> = new Map(),
  /** Named pattern streams (thin-section partner tracks): lane → fork name used instead of `lane/<name>`; a
   *  variation n > 0 of such a lane forks `<name>#v<n>`. */
  laneForks: ReadonlyMap<string, string> = new Map(),
  /** The song's vocals: a children's song's Orchestral track answers them (answering-lines.ts). */
  vocals?: VocalResult,
): PatternResult {
  // Every chord root the song uses: the bass decides its octave on them.
  const songChordRoots = new Set(structure.flatMap((seg) => seg.bars.flatMap((bar) => bar.chords.map((c) => parseChord(c).root))));
  const laneFork = (laneName: string): string => {
    const base = laneForks.get(laneName) ?? `lane/${laneName}`;
    const v = laneVariants.get(laneName);
    return v ? `${base}#v${v}` : base;
  };
  if (structure.length !== selection.segments.length) {
    throw new Error(
      `generatePatterns: structure has ${structure.length} segments, selection has ${selection.segments.length}`,
    );
  }

  const lanePreview = lanePreviewFromParams(ctx.params.params);
  // Lane name → its roster family classifier.
  const familyByLane = new Map<string, InstrumentFamily>(
    selection.instruments.map((s) => [s.lane, s.family]),
  );
  // Lane name → its lowLevel token (docs/62 A6 — the synths generator forces
  // `leadSynthsAnalog` to a fixed style, so it needs the lane's lowLevel which
  // the uniform `(ctx, segment, activity)` generator signature otherwise drops).
  const lowLevelByLane = new Map<string, string>(
    selection.instruments.map((s) => [s.lane, s.lowLevel]),
  );
  // Lanes whose sound fades in slowly (catalogue info "slow attack <s> s", measured on the library's samples): a style of
  // short notes is never heard on them (owner 2026-12-03: an intro of pumping pad stabs on Omnisphere "Agape Sheen"
  // came out silent).
  const slowAttackLanes = new Set(selection.instruments.filter((s) => isSlowAttack(s.entry.info)).map((s) => s.lane));

  // A children's song's Orchestral track answers the singer: where everyone sings, by section.
  const answers = ctx.params.genre === 'children' && selection.instruments.some((s) => s.family === 'orchestral') ? sungSpansFor(structure, vocals, ctx.timeSignature) : undefined;

  const segments: SegmentPatterns[] = structure.map((segment, i) => {
    const activity = selection.segments[i]!;
    if (activity.segmentName !== segment.name) {
      throw new Error(
        `generatePatterns: selection/structure misaligned at index ${i}: "${activity.segmentName}" vs "${segment.name}"`,
      );
    }
    const lanes: Record<string, FamilyPattern> = {};
    // Pass 1 — every non-bass lane. Each lane forks `lane/<name>`, so the
    // generation ORDER never shifts another lane's draws (determinism
    // contract); we generate drums here so bass can read it in pass 2.
    // to-do #2: HipHopBass (urban) derives its line from the drum pattern.
    let drumPattern: FamilyPattern | undefined;
    for (const laneName of activity.activeLanes) {
      const family = familyByLane.get(laneName);
      if (!family || family === 'bass') continue;
      // The brass writer writes a marked song's brass later, from the vocal (arrangement-polish/brass-writer): until then
      // it has no pattern, so the steps before (clashes, thin sections) neither measure nor pick it.
      if (family === 'popBrass' && brassWriterOn(ctx)) continue;
      const laneCtx: GeneratorContext = { ...ctx, rng: ctx.rng.fork(laneFork(laneName)) };
      // Pattern lab: a previewed or approved Casperaki-written style.
      // A children's song's Orchestral track answers the singer (no pattern-lab style; a preview of one still plays).
      const answering = family === 'orchestral' && answers !== undefined && lanePreview?.family !== 'orchestral';
      const authored = answering ? undefined : authoredPattern(laneCtx, segment, family, lanePreview, slowAttackLanes.has(laneName));
      // The synths generator needs the lane's lowLevel to force leadSynthsAnalog
      // (docs/62 A6); every other family uses the uniform 3-arg signature.
      const pattern = authored
        ? authored
        : answering
          ? generateAnsweringLine(laneCtx, segment, answers.get(segment.name)!)
        // Three-four and six-eight: the metre banks, with the lane's sound facts (slow attack, monophonic lead).
        : laneCtx.timeSignature !== FOUR_FOUR && family !== 'drums'
          ? generateMetreTonalPattern(laneCtx, segment, family, { slowAttack: slowAttackLanes.has(laneName), monoLead: family === 'synths' && lowLevelByLane.get(laneName) === 'leadSynthsAnalog' })
        : family === 'synths'
          ? generateSynthsPattern(laneCtx, segment, [family], lowLevelByLane.get(laneName))
          : GENERATOR_BY_FAMILY[family](laneCtx, segment, [family]);
      if (pattern) {
        lanes[laneName] = pattern;
        if (family === 'drums' && !drumPattern) drumPattern = pattern;
      }
    }
    // Pass 2 — bass lane(s), passed the segment's drum pattern (used only by
    // the urban/HipHop generator; ignored by every other genre).
    for (const laneName of activity.activeLanes) {
      if (familyByLane.get(laneName) !== 'bass') continue;
      const laneCtx: GeneratorContext = { ...ctx, rng: ctx.rng.fork(laneFork(laneName)) };
      const pattern = generateBassPattern(laneCtx, segment, ['bass'], drumPattern, songChordRoots);
      if (pattern) lanes[laneName] = pattern;
    }
    return { segmentName: segment.name, lanes };
  });

  return { segments };
}

/** Where the song's vocals sing, by section (answering-lines.ts); a children's song without its vocals is an error. */
function sungSpansFor(structure: SongStructure, vocals: VocalResult | undefined, ts: TimeSignature): Map<string, [number, number][]> {
  if (!vocals) throw new Error("generatePatterns: a children's song's Orchestral track answers the singer, but no vocals were passed");
  return sectionSungSpans(structure, vocals, ts);
}

/**
 * Pattern lab styles for a lane, or undefined to use the family's own
 * generator. A preview of this family always plays the proposal. Otherwise,
 * with n approved styles for the family and genre (authored-bank.ts), the lane
 * takes one of them n times in n + 1 (guitar: half the time, or always where
 * the legacy Virtual Guitarist bank has nothing for the genre and tempo), drawn
 * once per song lane; with none, nothing is drawn, so songs without approved
 * styles are unchanged.
 */
function authoredPattern(
  laneCtx: GeneratorContext,
  segment: Segment,
  family: InstrumentFamily,
  preview: LanePreview | undefined,
  slowAttack = false,
): FamilyPattern | undefined {
  if (family === 'drums') return undefined;
  const rng = laneCtx.rng.fork('patterns/authored');
  if (preview && preview.family === family) return emitAuthoredPatterns(rng, segment, preview.patterns, laneCtx.timeSignature);
  // A recipe whose guitar only strums (Casperaki Pop, owner 2026-11-28: "no finger-picking") takes only the lab styles
  // that strum throughout.
  const choice = laneCtx.recipe?.guitarPatterns;
  // A recipe whose guitar is finger-picked plays its named styles' picked patterns (guitar.ts, tonal-metre.ts): no lab draw.
  if (family === 'guitar' && choice !== undefined && 'fingerPicked' in choice) return undefined;
  const strummedOnly = family === 'guitar' && choice !== undefined && 'strummed' in choice;
  const styles = authoredStylesForSong(family, laneCtx)
    .filter((s) => familyTakesKind(family, s.patterns.kind))
    // Only styles in the song's metre (the approved styles are common time: a three-four or six-eight song plays its
    // family's metre banks, tonal-metre.ts).
    .filter((s) => s.patterns.patterns.every((p) => patternMetre(p) === laneCtx.timeSignature))
    .filter((s) => !strummedOnly || guitarStyleStrummed(s.patterns))
    // A slowly fading-in sound takes only styles that hold their notes (a beat or longer, typically).
    .filter((s) => !slowAttack || !shortNoteStyle(s.patterns));
  if (styles.length === 0) return undefined;
  // Guitar: the lab styles and the legacy Virtual Guitarist bank share the lane half and half; where the
  // legacy bank has nothing for this genre and tempo, the lab styles always play.
  const share =
    family === 'guitar'
      ? virtualGuitaristBankHasPatterns(laneCtx.params.genre, laneCtx.params.bpm) ? 0.5 : 1
      : styles.length / (styles.length + 1);
  if (rng.next() >= share) return undefined;
  return emitAuthoredPatterns(rng, segment, rng.pick(styles).patterns, laneCtx.timeSignature);
}
