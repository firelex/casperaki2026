// Drum patterns in three-four and six-eight (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md): banks
// written by us (no legacy or reference bank has them), in the shape of the common-time drum bank (a list of
// blueprints, lane → beat positions, a beat a quarter note), one file a feel under data/patterns/drums/metre-3-4/ and
// metre-6-8/. Positions lie inside 3-beat bars (six-eight's eighths at 0, 0.5, 1, 1.5, 2, 2.5); a blueprint is one bar
// or two.
//
//   three-four: kick on 1, snare (or hats) on 2 and 3 (oom-pah-pah) and variants.
//   six-eight: kick on eighth 1, snare on eighth 4, hats on the eighths; plus a rolling ballad feel.
//
// Which feels a genre uses is DRUM_METRE_STYLES, by base genre (a recipe draws its base genre's, unless it has its own in
// DRUM_METRE_RECIPE_STYLES: the children's kinds). The common-time styles
// (bank-index.json, the legacy and authored generators) are four-beat grooves and are never drawn in these metres.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { Rng } from '@casperaki/music-theory';
import { beatsPerBar, TIME_SIGNATURES, type Genre, type TimeSignature } from '@casperaki/song-schema';

import { describeDrumBank, type DrumBankSelection, type DrumBlueprint } from './drums-bank.js';

const [COMMON, THREE_FOUR, SIX_EIGHT] = TIME_SIGNATURES;

/** The metres with their own drum banks (common time has the legacy bank). */
export type DrumMetre = typeof THREE_FOUR | typeof SIX_EIGHT;

const THREE_FOUR_FEELS = ['soft', 'steady', 'driving', 'children', 'children-shaker', 'children-lullaby'] as const;
const SIX_EIGHT_FEELS = ['soft', 'steady', 'driving', 'children', 'rolling', 'children-shaker', 'children-lullaby'] as const;
type ThreeFourFeel = (typeof THREE_FOUR_FEELS)[number];
type SixEightFeel = (typeof SIX_EIGHT_FEELS)[number];
export type DrumMetreFeel = ThreeFourFeel | SixEightFeel;

/** The feels of each metre's bank (a file each). */
export const DRUM_METRE_FEELS: { readonly [THREE_FOUR]: readonly ThreeFourFeel[]; readonly [SIX_EIGHT]: readonly SixEightFeel[] } = {
  [THREE_FOUR]: THREE_FOUR_FEELS,
  [SIX_EIGHT]: SIX_EIGHT_FEELS,
};

/** The feels each base genre draws from in three-four and in six-eight. */
export const DRUM_METRE_STYLES: Readonly<Record<Genre, { readonly [THREE_FOUR]: readonly ThreeFourFeel[]; readonly [SIX_EIGHT]: readonly SixEightFeel[] }>> = {
  ballad: { [THREE_FOUR]: ['soft', 'steady'], [SIX_EIGHT]: ['soft', 'rolling'] },
  brightPop: { [THREE_FOUR]: ['steady', 'driving'], [SIX_EIGHT]: ['steady', 'driving'] },
  edm: { [THREE_FOUR]: ['driving'], [SIX_EIGHT]: ['driving'] },
  latin: { [THREE_FOUR]: ['steady', 'driving'], [SIX_EIGHT]: ['steady', 'driving'] },
  organicVibes: { [THREE_FOUR]: ['soft', 'steady'], [SIX_EIGHT]: ['soft', 'steady', 'rolling'] },
  rock: { [THREE_FOUR]: ['steady', 'driving'], [SIX_EIGHT]: ['steady', 'driving', 'rolling'] },
  schlager: { [THREE_FOUR]: ['steady'], [SIX_EIGHT]: ['steady', 'driving'] },
  urban: { [THREE_FOUR]: ['steady', 'driving'], [SIX_EIGHT]: ['steady', 'driving'] },
  children: { [THREE_FOUR]: ['children'], [SIX_EIGHT]: ['children'] },
};

/** The children's kinds play their common-time drums' intent in three-four and six-eight too (docs/superpowers/specs/
 *  2026-12-18-children-genre-design.md): the action kind the children's kit (kick, a soft snare or clap, shaker), the
 *  listening kind a shaker and a clap only, the wind-down kind a soft shaker and a heartbeat kick only (owner
 *  2026-12-19). A recipe without an entry plays its base genre's feels. */
export const DRUM_METRE_RECIPE_STYLES: Readonly<Record<string, { readonly [THREE_FOUR]: readonly ThreeFourFeel[]; readonly [SIX_EIGHT]: readonly SixEightFeel[] }>> = {
  childrenAction: { [THREE_FOUR]: ['children'], [SIX_EIGHT]: ['children'] },
  childrenListening: { [THREE_FOUR]: ['children-shaker'], [SIX_EIGHT]: ['children-shaker'] },
  childrenWindDown: { [THREE_FOUR]: ['children-lullaby'], [SIX_EIGHT]: ['children-lullaby'] },
};

/** Whether the recipe has metre drum feels of its own (DRUM_METRE_RECIPE_STYLES): they are its groove, which the
 *  section variety (arrangement-polish overrides.ts: masks, four on the floor, re-rolls) leaves alone. */
export const hasOwnDrumMetreFeels = (recipeGenre: string | undefined): boolean => recipeGenre !== undefined && Object.prototype.hasOwnProperty.call(DRUM_METRE_RECIPE_STYLES, recipeGenre);

/** The feels a song draws from in `ts`: its recipe's own (DRUM_METRE_RECIPE_STYLES), or its base genre's. */
export function songDrumMetreFeels(genre: string, recipeGenre: string | undefined, ts: TimeSignature): readonly DrumMetreFeel[] {
  return hasOwnDrumMetreFeels(recipeGenre) ? DRUM_METRE_RECIPE_STYLES[recipeGenre!]![drumMetre(ts)] : drumMetreFeels(genre, ts);
}

function drumMetre(ts: TimeSignature): DrumMetre {
  if (ts === THREE_FOUR || ts === SIX_EIGHT) return ts;
  throw new Error(`drum metre banks: ${ts} has no metre bank (${COMMON} drums come from the common-time bank)`);
}

/** The feels `genre` (a base genre) draws from in `ts`; a genre without an entry throws. */
export function drumMetreFeels(genre: string, ts: TimeSignature): readonly DrumMetreFeel[] {
  const metre = drumMetre(ts);
  if (!Object.prototype.hasOwnProperty.call(DRUM_METRE_STYLES, genre)) {
    throw new Error(`no ${metre} drum feels for genre "${genre}" (DRUM_METRE_STYLES has ${Object.keys(DRUM_METRE_STYLES).join(', ')})`);
  }
  const feels = DRUM_METRE_STYLES[genre as Genre][metre];
  if (feels.length === 0) throw new Error(`no ${metre} drum feels for genre "${genre}"`);
  return feels;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(HERE, '..', '..', 'data', 'patterns', 'drums');
const BankSchema = z.array(z.record(z.string().min(1), z.array(z.number().min(0)).min(1))).min(1);
/** Positions sit on the fine drum grid (48 steps a beat). */
const FINE_PER_BEAT = 48;
const MAX_BARS = 2;

/** A blueprint's bars in `ts`: up to its last hit's bar. */
export function metreBlueprintBars(ts: TimeSignature, blueprint: DrumBlueprint): number {
  const last = Math.max(...Object.values(blueprint).flat());
  return Math.floor(last / beatsPerBar(ts)) + 1;
}

const cache = new Map<string, readonly DrumBlueprint[]>();

/** The blueprints of one feel's bank in `ts` (validated: known lanes, hits on the fine grid, one bar or two). */
export function metreDrumBank(ts: TimeSignature, feel: DrumMetreFeel): readonly DrumBlueprint[] {
  const metre = drumMetre(ts);
  if (!(DRUM_METRE_FEELS[metre] as readonly string[]).includes(feel)) throw new Error(`drum metre banks: no ${metre} feel "${feel}" (${DRUM_METRE_FEELS[metre].join(', ')})`);
  const file = `metre-${metre.replace('/', '-')}/${feel}.json`;
  const hit = cache.get(file);
  if (hit) return hit;
  const parsed = BankSchema.safeParse(JSON.parse(readFileSync(resolve(DATA_DIR, file), 'utf8')));
  if (!parsed.success) throw new Error(`drum metre bank ${file} is malformed: ${parsed.error.issues[0]?.message}`);
  const lanes = describeDrumBank().lanes;
  parsed.data.forEach((bp, i) => {
    for (const [lane, positions] of Object.entries(bp)) {
      if (lanes[lane] === undefined) throw new Error(`drum metre bank ${file}: blueprint ${i} uses lane "${lane}", not a lane of bank-index.json`);
      for (const p of positions) if (Math.abs(p * FINE_PER_BEAT - Math.round(p * FINE_PER_BEAT)) > 1e-9) throw new Error(`drum metre bank ${file}: blueprint ${i} ${lane} hit ${p} is off the drum grid`);
    }
    if (metreBlueprintBars(metre, bp) > MAX_BARS) throw new Error(`drum metre bank ${file}: blueprint ${i} is longer than ${MAX_BARS} bars`);
  });
  const bank = parsed.data.map((bp) => Object.freeze({ ...bp }) as DrumBlueprint);
  cache.set(file, bank);
  return bank;
}

/** One blueprint for a `genre` (base genre) song in `ts`, of the recipe `recipeGenre` when it is one: a feel of the
 *  song (songDrumMetreFeels; no draw when it has one), then a blueprint of that feel's bank. */
export function selectMetreDrumBlueprint(rng: Rng, ts: TimeSignature, genre: string, recipeGenre: string | undefined): DrumBankSelection {
  const feels = songDrumMetreFeels(genre, recipeGenre, ts);
  const feel = feels.length === 1 ? feels[0]! : rng.pick(feels);
  const bank = metreDrumBank(ts, feel);
  const blueprintIndex = rng.int(0, bank.length - 1);
  const blueprint = bank[blueprintIndex]!;
  return {
    styleName: `metre-${drumMetre(ts).replace('/', '-')}/${feel}`,
    blueprintIndex,
    blueprint,
    blueprintBars: metreBlueprintBars(ts, blueprint),
    laneMidi: describeDrumBank().lanes,
  };
}

/** One blueprint of a pattern-lab preview in `ts` (its lanes the bank's, its hits inside its bars). */
export function selectMetrePreviewDrumBlueprint(rng: Rng, ts: TimeSignature, blueprints: readonly DrumBlueprint[]): DrumBankSelection {
  drumMetre(ts);
  if (blueprints.length === 0) throw new Error('drum preview has no blueprints');
  const lanes = describeDrumBank().lanes;
  const blueprintIndex = rng.int(0, blueprints.length - 1);
  const blueprint = blueprints[blueprintIndex]!;
  for (const lane of Object.keys(blueprint)) if (lanes[lane] === undefined) throw new Error(`drum preview uses unknown lane "${lane}"`);
  return { styleName: 'preview', blueprintIndex, blueprint, blueprintBars: metreBlueprintBars(ts, blueprint), laneMidi: lanes };
}
