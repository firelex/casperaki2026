// Per-segment transitions — legacy `transitions.js` rule port.
//
// The brain-port emits a `TransitionEntry` per legacy transition tag
// (e.g. `cymbalsCrashHit`, `fxReverse`, `percussionBreaksFills`). The
// schema's TransitionEntrySchema is `z.unknown()` today so the exact shape
// is flexible — we use:
//
//   arrangement[seg].transitions[`<tag>`] = {
//     type: <tag>,
//     placement: 'beginningOfSegment' | 'endOfSegment' | 'midSegment',
//     // edmSnareDrumRoll only — the generated snare-roll step grid + its
//     // length in bars, consumed by the engine-adapter TransitionPattern path:
//     pattern?: { snareDrum1: '<grid>', snareDrum2?: '<grid>' },
//     lengthInBars?: number,
//     // library-sound transitions — the chosen recording (or pack, for tonal /
//     // bpm-matched lanes): see ../transitions/sound.ts. Stored so the sound
//     // stays the same when the song is edited, and can be swapped by the user.
//     soundId?: string,
//   };
//
// Every section of a type gets that type's transitions (legacy
// transitions.js:237 sets `lockSegments = true`, and TransitionsClass.js:
// 604-631 copies each transition — the same sample — to every related
// section of the type), except an impact on a verse right after a verse
// (TransitionsClass.js:609-614).
//
// The legacy renderer / `TransitionsClass.getTransition` post-processes
// these tags into per-segment sample placements; that lowering is engine-
// bridge work (see docs/53k engine-bridge inventory). For the brain port
// we stop at recording the legacy tag + placement so future adapters can
// pick them up.

import { FOUR_FOUR, type SongStructure, type TimeSignature, type TransitionEntry } from '@casperaki/song-schema';

import { recipeLessons, type GeneratorContext } from '../context.js';
import type { Rng } from '@casperaki/music-theory';
import {
  loadArrangementRules,
  type TransitionSegmentRule,
} from './data.js';
import { buildEdmSnareRollPattern } from './edm-snare-roll.js';
import type { DrumOverrideDecision } from './overrides.js';
import { isTransitionAnchorSegment, segmentType } from './segment-type.js';
import { loadValidatedCatalog, type ValidatedCatalog } from '../catalog/validated-catalog.js';
import { finalChordRootForSegment, isSwappableTransition, pickSnareRollSounds, pickTransitionSound, TRANSITION_SOUND_LANES } from '../transitions/sound.js';

// docs/54n — `edmSnareDrumRoll` is a `TransitionPattern`: its snare-roll step
// grid is generated here (a per-song random decision) and carried on the
// transition entry for the engine-adapter to pair with two snare samples.
export const EDM_SNARE_DRUM_ROLL = 'edmSnareDrumRoll';
// Legacy caps the roll grid at the segment length OR 4 bars, whichever is
// smaller (TransitionsClass.js:316).
export const EDM_SNARE_ROLL_MAX_BARS = 4;

type TransitionPlacement = 'beginningOfSegment' | 'midSegment' | 'endOfSegment';

interface TransitionPick {
  readonly type: string;
  readonly placement: TransitionPlacement;
}

export interface ArrangementTransitions {
  /** segment name → tag → entry */
  readonly bySegment: Readonly<Record<string, Readonly<Record<string, TransitionEntry>>>>;
}

// docs/62 B2 — the legacy `transitions.js` gates the EDM-flavoured extras
// (percussionBreaks fills/buildups, edmSnareDrumRoll, fxDownlifter/fxTransition)
// on FOUR genres, not brightPop alone (c2 transitions.js:98/120/130/151/196/225).
// The chorus `cymbalsCrashHit` has a WIDER gate that also includes rock
// (c2 transitions.js:190). The rule-key names (`brightPopExtra*`) predate this
// fix and are kept for data stability; the flags below carry the real gates.
const EDM_TRANSITION_GENRES = new Set(['edm', 'latin', 'brightPop', 'schlager']);
const CHORUS_CRASH_GENRES = new Set(['edm', 'latin', 'brightPop', 'rock', 'schlager']);
// docs/62 B4a — fxNoiseRise is injected before every chorus for these genres
// (legacy transitions.js:257; c1 literal set {edm,latin,popTight,popLoose,rock,
// schlager} → rebuild tokens, popLoose→organicVibes).
const NOISE_RISE_GENRES = new Set([
  'edm', 'latin', 'brightPop', 'organicVibes', 'rock', 'schlager',
]);
// docs/62 B13 — EDM percussion fill/buildup tags (c2 rename of c1 fxEdmFills /
// fxEdmBuildups). Decided in code (the preChorus buildup/fill split is a coin,
// not a static byNext map).
const PERCUSSION_FILLS = 'percussionBreaksFills';
const PERCUSSION_BUILDUPS = 'percussionBreaksBuildups';
const FX_NOISE_RISE = 'fxNoiseRise';
const FX_REVERSE = 'fxReverse';
const CYMBALS_CRASH_HIT = 'cymbalsCrashHit';

export function generateTransitions(
  ctx: GeneratorContext,
  structure: SongStructure,
  /** docs/62 B13 — per-segment Drums override; gates the EDM fill/buildup. */
  drumDecisions: Record<string, DrumOverrideDecision> = {},
): ArrangementTransitions {
  const rules = loadArrangementRules();
  const rng = ctx.rng.fork('transitions');
  // Snare-roll grids are generated on a separate, per-segment-forked stream so
  // adding them never perturbs the transition-selection draws above.
  const rollRng = ctx.rng.fork('edmSnareDrumRoll');
  const genre = ctx.params.genre;
  const useEdmExtras = EDM_TRANSITION_GENRES.has(genre);
  const useChorusCrash = CHORUS_CRASH_GENRES.has(genre);
  // The percussion fills and build-ups are tempo-matched recordings in four-four: loops, which a three-four or six-eight song never plays
  // (its fills and build-ups are kit notes: fills.ts, edm-builds.ts).
  const tempoMatchedAudio = ctx.timeSignature === FOUR_FOUR;

  const bySegment: Record<string, Record<string, TransitionEntry>> = {};
  const catalog = loadValidatedCatalog();
  const sounds: SoundPicker = { catalog, genre, tempo: ctx.params.bpm, seed: String(ctx.params.seed) };

  for (let i = 0; i < structure.length; i++) {
    const segment = structure[i]!;
    if (!isTransitionAnchorSegment(segment.name)) continue;

    const type = segmentType(segment.name);
    const rule = rules.transitions[type];
    if (!rule) continue;

    const picks = pickTransitionsForSegment(rng, type, rule, {
      useEdmExtras,
      useChorusCrash,
      segName: segment.name,
      drumDecisions,
      tempoMatchedAudio,
    });
    if (picks.length === 0) continue;

    const block: Record<string, TransitionEntry> = {};
    for (const pick of picks) {
      const entry = materializeEntry(pick, segment, rollRng, sounds, ctx.timeSignature);
      if (entry) block[pick.type] = entry;
    }
    if (Object.keys(block).length === 0) continue;
    bySegment[segment.name] = { ...(bySegment[segment.name] ?? {}), ...block };

    // lockSegments (legacy transitions.js:237 → TransitionsClass.js:604-631):
    // the same transitions — same sound, same snare-roll grid — go on every
    // other section of this type, except an impact on a verse that directly
    // follows a verse (TransitionsClass.js:609-614).
    for (let j = 0; j < structure.length; j++) {
      const related = structure[j]!;
      if (related.name === segment.name || segmentType(related.name) !== type) continue;
      const prevType = j > 0 ? segmentType(structure[j - 1]!.name) : undefined;
      for (const [tag, entry] of Object.entries(block)) {
        if (type === 'verse' && prevType === 'verse' && (tag === 'fxLowImpact' || tag === 'fxHighImpact')) continue;
        (bySegment[related.name] ??= {})[tag] = structuredClone(entry);
      }
    }
  }

  // docs/62 B4 — cross-segment post-passes (legacy transitions.js:254-315).
  // Both are deterministic (zero RNG draws). Lowering reads bySegment per
  // segment name with no inheritance, so writing into non-anchor segments is
  // safe and matches the legacy per-segment injection.
  injectNoiseRiseBeforeChorus(structure, genre, bySegment);
  injectCrashAfterFxReverse(structure, bySegment, sounds);
  if (ctx.recipe?.drop) dropTransitions(structure, ctx.recipe.drop.sectionType, bySegment, sounds, ctx.rng.fork('transitions/drop'), ctx.params.params?.[MID_DROP_PARAM] === true, ctx.timeSignature);
  // A recipe lesson's building intro (EDM): the intro ends with an uplifter into the first verse.
  if (recipeLessons(ctx)?.introRiser) {
    for (const segment of structure.filter((x) => segmentType(x.name) === 'intro')) {
      const lifter = pickSound(sounds, FX_UPLIFTER, segment);
      if (!lifter) throw new Error(`transitions: no uplifter sound for the intro "${segment.name}"`);
      (bySegment[segment.name] ??= {})[FX_UPLIFTER] = { type: FX_UPLIFTER, placement: 'endOfSegment', soundId: lifter } as unknown as TransitionEntry;
    }
  }

  withRollSounds(bySegment, sounds);
  return { bySegment };
}

/** Every snare roll gets its two snares (owner 2026-12-06: the sounds are picked when the song is written and stored
 *  in it, so an edit never changes them). Hash picks: no draw of the generator's random stream. */
function withRollSounds(bySegment: Record<string, Record<string, TransitionEntry>>, sounds: SoundPicker): void {
  for (const [section, block] of Object.entries(bySegment)) {
    for (const [key, entry] of Object.entries(block)) {
      if (key.split('@')[0] !== EDM_SNARE_DRUM_ROLL) continue;
      const [soundId, soundId2] = pickSnareRollSounds(sounds.catalog, sounds.seed, `${section}:${key}`);
      block[key] = { ...(entry as object), soundId, soundId2 } as unknown as TransitionEntry;
    }
  }
}

/** Build the stored entry for a pick, generating the snare-roll grid for the
 *  `edmSnareDrumRoll` tag (its own per-segment fork). */
function materializeEntry(
  pick: TransitionPick,
  segment: { name: string; bars: ReadonlyArray<{ chords?: readonly string[] }> },
  rollRng: Rng,
  sounds: SoundPicker,
  ts: TimeSignature,
): TransitionEntry | undefined {
  const entry: Record<string, unknown> = { type: pick.type, placement: pick.placement };
  // A snare roll's snares are stored at the end of generateTransitions (withRollSounds).
  if (isSwappableTransition(pick.type) && pick.type !== EDM_SNARE_DRUM_ROLL) {
    const soundId = pickSound(sounds, pick.type, segment);
    // No recording fits (e.g. no tonal reverse in this key): the legacy
    // skipped the transition (TransitionsClass.js:373, 464 `continue`).
    if (!soundId) return undefined;
    entry['soundId'] = soundId;
  }
  if (pick.type === EDM_SNARE_DRUM_ROLL) {
    const cappedBars = Math.min(segment.bars.length, EDM_SNARE_ROLL_MAX_BARS);
    const roll = buildEdmSnareRollPattern(rollRng.fork(segment.name), cappedBars, ts);
    entry['pattern'] = roll.pattern;
    entry['lengthInBars'] = roll.lengthInBars;
  }
  return entry as unknown as TransitionEntry;
}

interface SegmentPickContext {
  readonly useEdmExtras: boolean;
  readonly useChorusCrash: boolean;
  readonly segName: string;
  readonly drumDecisions: Record<string, DrumOverrideDecision>;
  /** The song may play tempo-matched fills and build-ups (four-four only). */
  readonly tempoMatchedAudio: boolean;
}

function pickTransitionsForSegment(
  rng: Rng,
  type: string,
  rule: TransitionSegmentRule,
  c: SegmentPickContext,
): TransitionPick[] {
  switch (type) {
    case 'intro':
      return pickIntroBreak(rng, rule, c.useEdmExtras, false, c.tempoMatchedAudio);
    case 'break':
      return pickIntroBreak(rng, rule, c.useEdmExtras, true, c.tempoMatchedAudio);
    case 'verse':
    case 'preChorus':
      return pickBeginningEndPair(rng, rule, type, c);
    case 'chorus':
      return pickChorusTransitions(rng, rule, c.useEdmExtras, c.useChorusCrash, c.tempoMatchedAudio);
    case 'bridge':
      return pickBridgeTransitions(rng, rule, c.useEdmExtras, c.tempoMatchedAudio);
    case 'outro':
    default:
      return []; // legacy has no outro case; transitions come via post-passes.
  }
}

/** A transition that plays a tempo-matched recording (the percussion fills and build-ups): a four-four loop. Throws on a
 *  tag with no sound lane. */
function isTempoMatched(tag: string): boolean {
  const lane = TRANSITION_SOUND_LANES[tag];
  if (!lane) throw new Error(`transitions: "${tag}" has no sound lane (TRANSITION_SOUND_LANES), so whether it is tempo-matched is unknown`);
  return lane.bpmMatched === true;
}

/** Sample WITHOUT replacement, mirroring legacy `array.splice(idx,1)[0]`. */
function spliceFromPool(rng: Rng, pool: string[]): string | undefined {
  if (pool.length === 0) return undefined;
  return pool.splice(rng.int(0, pool.length - 1), 1)[0];
}

/** intro / break (legacy transitions.js:90-103). intro always emits; break
 *  emits on a 50% coin. One pick from `anyGenre` (+ brightPopExtra for EDM). */
function pickIntroBreak(
  rng: Rng,
  rule: TransitionSegmentRule,
  useEdmExtras: boolean,
  isBreak: boolean,
  tempoMatchedAudio: boolean,
): TransitionPick[] {
  if (isBreak && !rng.pick([false, true])) return [];
  const pool = [...(rule.anyGenre ?? [])];
  if (useEdmExtras) pool.push(...(rule.brightPopExtra ?? []).filter((tag) => tempoMatchedAudio || !isTempoMatched(tag)));
  if (pool.length === 0) return [];
  const choice = pool[rng.int(0, pool.length - 1)]!;
  return [{ type: choice, placement: 'beginningOfSegment' }];
}

/** verse / preChorus (legacy transitions.js:108-166). Draw order is faithful:
 *  snare coin → begin splice → 50% second begin splice → end splice → B13 fill. */
function pickBeginningEndPair(
  rng: Rng,
  rule: TransitionSegmentRule,
  type: string,
  c: SegmentPickContext,
): TransitionPick[] {
  const picks: TransitionPick[] = [];

  const beginPool = [...(rule.beginningAnyGenre ?? [])];
  if (c.useEdmExtras) beginPool.push(...(rule.beginningBrightPopExtra ?? []));

  const endPool = [...(rule.endAnyGenre ?? [])];
  // Snare coin is ALWAYS drawn (legacy `selectRandomly([false,true]) && genre…`
  // evaluates the coin first); edmSnareDrumRoll only joins the pool for EDM.
  const wantSnare = rng.pick([false, true]);
  if (wantSnare && c.useEdmExtras) endPool.push(...(rule.endBrightPopExtra ?? []));

  const b1 = spliceFromPool(rng, beginPool);
  if (b1) picks.push({ type: b1, placement: 'beginningOfSegment' });
  // 50% second beginning transition (legacy :138-145).
  if (rng.pick([false, true])) {
    const b2 = spliceFromPool(rng, beginPool);
    if (b2) picks.push({ type: b2, placement: 'beginningOfSegment' });
  }
  const e1 = spliceFromPool(rng, endPool);
  if (e1) picks.push({ type: e1, placement: 'endOfSegment' });

  // B13 — EDM fill/buildup, gated on the segment's Drums override NOT being
  // reduced to hiHatOnly/percussionOnly (legacy :149-162). preChorus 50%-picks
  // buildups else fills; verse always fills. Not in three-four or six-eight (tempoMatchedAudio).
  if (c.useEdmExtras && c.tempoMatchedAudio && !drumsReduced(c.drumDecisions[c.segName])) {
    if (type === 'preChorus' && rng.pick([false, true])) {
      picks.push({ type: PERCUSSION_BUILDUPS, placement: 'midSegment' });
    } else {
      picks.push({ type: PERCUSSION_FILLS, placement: 'midSegment' });
    }
  }

  return picks;
}

function drumsReduced(dec: DrumOverrideDecision | undefined): boolean {
  return (
    dec?.kind === 'mask' && (dec.maskType === 'hiHatOnly' || dec.maskType === 'percussionOnly')
  );
}

/** chorus (legacy transitions.js:174-203). begin splice → 50% second begin →
 *  guaranteed cymbalsCrashHit (wider gate, dedup) → guaranteed EDM fill. */
function pickChorusTransitions(
  rng: Rng,
  rule: TransitionSegmentRule,
  useEdmExtras: boolean,
  useChorusCrash: boolean,
  tempoMatchedAudio: boolean,
): TransitionPick[] {
  const picks: TransitionPick[] = [];
  const beginPool = [...(rule.beginningAnyGenre ?? [])];
  const b1 = spliceFromPool(rng, beginPool);
  if (b1) picks.push({ type: b1, placement: 'beginningOfSegment' });
  if (rng.pick([false, true])) {
    const b2 = spliceFromPool(rng, beginPool);
    if (b2) picks.push({ type: b2, placement: 'beginningOfSegment' });
  }
  if (useChorusCrash && !picks.find((p) => p.type === CYMBALS_CRASH_HIT)) {
    picks.push({ type: CYMBALS_CRASH_HIT, placement: 'beginningOfSegment' });
  }
  if (useEdmExtras && tempoMatchedAudio) {
    picks.push({ type: PERCUSSION_FILLS, placement: 'midSegment' });
  }
  return picks;
}

/** bridge (legacy transitions.js:207-229). begin splice → 50% snare roll (all
 *  genres) → 2/3 buildup (EDM). */
function pickBridgeTransitions(
  rng: Rng,
  rule: TransitionSegmentRule,
  useEdmExtras: boolean,
  tempoMatchedAudio: boolean,
): TransitionPick[] {
  const picks: TransitionPick[] = [];
  const beginPool = [...(rule.beginningAnyGenre ?? [])];
  const b1 = spliceFromPool(rng, beginPool);
  if (b1) picks.push({ type: b1, placement: 'beginningOfSegment' });
  // 50% snare roll — NO genre gate in legacy (:219).
  if (rng.pick([false, true])) {
    picks.push({ type: EDM_SNARE_DRUM_ROLL, placement: 'endOfSegment' });
  }
  // 2/3 buildup for EDM genres (:225 `selectRandomly([false,true,true])`).
  if (useEdmExtras && tempoMatchedAudio && rng.pick([false, true, true])) {
    picks.push({ type: PERCUSSION_BUILDUPS, placement: 'midSegment' });
  }
  return picks;
}

const FX_UPLIFTER = 'fxUplifter';
const FX_LOW_IMPACT = 'fxLowImpact';
/** The song's mark for transitions inside a long drop (dropTransitions). */
export const MID_DROP_PARAM = 'midDrop';
const MID_DROP_BARS = 16;

/** A recipe's drop (EDM, Bubblegum; owner 2026-12-02 "go ahead": the drop's effects were the bridge's, a filtered drum
 *  and a riser at its start): the drop keeps none of the bridge's transitions and starts with a crash and a low impact
 *  (the sub drop); the section before it ends with a noise riser, an uplifter and a snare roll. Deterministic sounds
 *  (pickSound); the roll from its own stream. */
function dropTransitions(
  structure: SongStructure,
  dropType: string,
  bySegment: Record<string, Record<string, TransitionEntry>>,
  sounds: SoundPicker,
  rng: Rng,
  mid: boolean,
  ts: TimeSignature,
): void {
  structure.forEach((segment, i) => {
    if (segmentType(segment.name) !== dropType) return;
    const hit: Record<string, TransitionEntry> = {};
    for (const tag of [CYMBALS_CRASH_HIT, FX_LOW_IMPACT]) {
      const soundId = pickSound(sounds, tag, segment);
      if (soundId) hit[tag] = { type: tag, placement: 'beginningOfSegment', soundId } as unknown as TransitionEntry;
    }
    // A drop of MID_DROP_BARS or more runs up into its middle as into a second drop (owner 2026-12-06: "we have a
    // 16-bar bridge we should have a transition in the middle"): a noise riser, an uplifter and a snare roll ending
    // there, a crash and a low impact on its first bar (atBar, read by the engine adapter).
    if (mid && segment.bars.length >= MID_DROP_BARS) {
      const atBar = Math.floor(segment.bars.length / 2) + 1;
      hit[FX_NOISE_RISE] = { type: FX_NOISE_RISE, placement: 'endOfSegment', atBar } as unknown as TransitionEntry;
      const lifter = pickSound(sounds, FX_UPLIFTER, segment);
      if (lifter) hit[FX_UPLIFTER] = { type: FX_UPLIFTER, placement: 'endOfSegment', soundId: lifter, atBar } as unknown as TransitionEntry;
      const roll = buildEdmSnareRollPattern(rng.fork(`${segment.name}@${atBar}`), Math.min(atBar - 1, EDM_SNARE_ROLL_MAX_BARS), ts);
      hit[EDM_SNARE_DRUM_ROLL] = { type: EDM_SNARE_DRUM_ROLL, placement: 'endOfSegment', pattern: roll.pattern, lengthInBars: roll.lengthInBars, atBar } as unknown as TransitionEntry;
      for (const tag of [CYMBALS_CRASH_HIT, FX_LOW_IMPACT]) {
        const soundId = (hit[tag] as { soundId?: string } | undefined)?.soundId;
        if (soundId) hit[`${tag}@${atBar}`] = { type: tag, placement: 'beginningOfSegment', soundId, atBar } as unknown as TransitionEntry;
      }
    }
    bySegment[segment.name] = hit;
    const before = structure[i - 1];
    if (!before) return;
    const runUp: Record<string, TransitionEntry> = { ...(bySegment[before.name] ?? {}) };
    runUp[FX_NOISE_RISE] = { type: FX_NOISE_RISE, placement: 'endOfSegment' } as unknown as TransitionEntry;
    const lifter = pickSound(sounds, FX_UPLIFTER, before);
    if (lifter) runUp[FX_UPLIFTER] = { type: FX_UPLIFTER, placement: 'endOfSegment', soundId: lifter } as unknown as TransitionEntry;
    const roll = buildEdmSnareRollPattern(rng.fork(before.name), Math.min(before.bars.length, EDM_SNARE_ROLL_MAX_BARS), ts);
    runUp[EDM_SNARE_DRUM_ROLL] = { type: EDM_SNARE_DRUM_ROLL, placement: 'endOfSegment', pattern: roll.pattern, lengthInBars: roll.lengthInBars } as unknown as TransitionEntry;
    bySegment[before.name] = runUp;
  });
}

/** docs/62 B4a — inject fxNoiseRise into every segment immediately before a
 *  chorus (eligible genres), unless it already carries one. Deterministic. */
function injectNoiseRiseBeforeChorus(
  structure: SongStructure,
  genre: string,
  bySegment: Record<string, Record<string, TransitionEntry>>,
): void {
  if (!NOISE_RISE_GENRES.has(genre)) return;
  for (let i = 0; i < structure.length; i++) {
    const next = structure[i + 1];
    if (!next || segmentType(next.name) !== 'chorus') continue;
    const name = structure[i]!.name;
    if (bySegment[name]?.[FX_NOISE_RISE]) continue;
    (bySegment[name] ??= {})[FX_NOISE_RISE] = {
      type: FX_NOISE_RISE,
      placement: 'endOfSegment',
    } as unknown as TransitionEntry;
  }
}

/** docs/62 B4b — inject cymbalsCrashHit into any segment whose PREVIOUS segment
 *  carried fxReverse, unless it already has a crash. Deterministic. */
function injectCrashAfterFxReverse(
  structure: SongStructure,
  bySegment: Record<string, Record<string, TransitionEntry>>,
  sounds: SoundPicker,
): void {
  let prevHadFxReverse = false;
  for (const segment of structure) {
    const name = segment.name;
    if (prevHadFxReverse && !bySegment[name]?.[CYMBALS_CRASH_HIT]) {
      // lockSegments = false here (legacy transitions.js:297): a crash of its
      // own for this section only.
      const soundId = pickSound(sounds, CYMBALS_CRASH_HIT, segment);
      if (soundId) {
        (bySegment[name] ??= {})[CYMBALS_CRASH_HIT] = {
          type: CYMBALS_CRASH_HIT,
          placement: 'beginningOfSegment',
          soundId,
        } as unknown as TransitionEntry;
      }
    }
    prevHadFxReverse = Boolean(bySegment[name]?.[FX_REVERSE]);
  }
}

interface SoundPicker {
  readonly catalog: ValidatedCatalog;
  readonly genre: string;
  readonly tempo: number;
  readonly seed: string;
}

/** The recording a transition plays in a section (deterministic; see ../transitions/sound.ts). */
function pickSound(sounds: SoundPicker, tag: string, segment: { name: string; bars: ReadonlyArray<{ chords?: readonly string[] }> }): string | undefined {
  const picked = pickTransitionSound(
    sounds.catalog,
    tag,
    { genre: sounds.genre, tempo: sounds.tempo, finalChordRoot: finalChordRootForSegment(segment.bars) },
    sounds.seed,
    segment.name,
  );
  return picked?.entry.id;
}
