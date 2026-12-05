// The chord progressions labelled by genre, section type and strategy (data/progressions.json). A catchy song draws one
// per sung section type and its sung sections keep them; Dance draws one loop for the whole song. The choice is recorded
// in the song's generator params, so it regenerates the same after the bank grows.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { GeneratorContext } from '../context.js';
import { SUNG_TYPES, type SungType } from '../vocals/catchy/habits.js';
import { isCatchy, melodyStyleOf } from '../vocals/catchy/params.js';
import { songStrategy, STRATEGIES } from '../vocals/catchy/strategy.js';
import { loadMelodyStyles } from '../vocals/catchy/styles.js';

/** `bars`: the numerals of each bar (one, two or four, separated by spaces), read in the major key: a minor song plays
 *  its relative major's. `loop`: may run through a whole Dance song. */
const ProgressionSchema = z
  .object({
    id: z.string().min(1),
    bars: z.array(z.string().min(1)).min(4).max(8),
    sections: z.array(z.enum(SUNG_TYPES)).min(1),
    genres: z.array(z.string().min(1)).min(1),
    strategies: z.array(z.enum(STRATEGIES)).min(1),
    loop: z.literal(true).optional(),
  })
  .strict();
export type Progression = z.infer<typeof ProgressionSchema>;

const FILE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'progressions.json');
let cached: readonly Progression[] | undefined;

export function loadProgressions(): readonly Progression[] {
  return (cached ??= z.array(ProgressionSchema).parse(JSON.parse(readFileSync(FILE, 'utf8'))));
}

/** The generator param recording a song's progressions. */
export const PROGRESSIONS_PARAM = 'progressions';

const BarsSchema = z.array(z.string().min(1)).min(1);
const SongProgressionsSchema = z.union([
  z.object({ loop: BarsSchema }).strict(),
  z.object({ verse: BarsSchema, preChorus: BarsSchema, chorus: BarsSchema, bridge: BarsSchema }).strict(),
]);
export type SongProgressions = { readonly loop: readonly string[] } | Readonly<Record<SungType, readonly string[]>>;

/** The genre a song's progressions are labelled with: Casperaki Pop has its own, other derived genres their base's. */
const label = (ctx: GeneratorContext): string => (ctx.recipeGenre === 'casperakiPop' ? ctx.recipeGenre : ctx.params.genre);

/** The song's progressions, recorded or drawn; undefined for a song made without them or on its recipe's own loop. */
export function songProgressions(ctx: GeneratorContext): SongProgressions | undefined {
  if (!isCatchy(ctx)) return undefined;
  const recorded = ctx.params.params?.[PROGRESSIONS_PARAM];
  if (recorded !== undefined) return SongProgressionsSchema.parse(recorded);
  const ownLoop = ctx.recipe?.chordLoop ?? ctx.recipe?.chordLoopChoices;
  if (ownLoop && !ctx.recipe?.chordLoopFromBank) return undefined;

  const rng = ctx.rng.fork('chords/progressions');
  const strategy = songStrategy(ctx);
  // A melody style's songs are in minor as often as its own are, whatever the strategy a progression is labelled with.
  const style = melodyStyleOf(ctx);
  const minor = style && rng.fork('minor').next() < loadMelodyStyles()[style].minorShare;
  const suits = (p: Progression) => (style ? /^[b#]?[iv]/u.test(p.bars[0]!) === minor : p.strategies.includes(strategy));
  const draw = (what: string, fits: (p: Progression) => boolean): readonly string[] => {
    const from = loadProgressions().filter((p) => p.genres.includes(label(ctx)) && suits(p) && fits(p));
    if (from.length === 0) throw new Error(`generateChords: no ${style ? `${minor ? 'minor' : 'major'} ${style}` : strategy} progression for a ${label(ctx)} ${what}`);
    return rng.pick(from).bars;
  };
  if (ctx.recipe?.chordLoopFromBank) return { loop: draw('loop', (p) => p.loop === true) };
  return Object.fromEntries(SUNG_TYPES.map((type) => [type, draw(type, (p) => p.sections.includes(type))])) as Record<SungType, readonly string[]>;
}
