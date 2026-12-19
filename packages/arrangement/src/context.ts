// Shared types every generator in @casperaki/arrangement consumes/produces.
//
// `GeneratorContext` is the value threaded down by the orchestrator: the
// seeded Rng plus the immutable parameters of the run. Individual
// generators (structure, chords, patterns, vocals) take `GeneratorContext`
// + their own input slice and return a slice of canonical Song.
//
// Determinism contract: every generator that needs randomness must
// `ctx.rng.fork(generatorName)` to get an independent stream — never call
// the parent rng directly. This way adding/removing a generator doesn't
// shift any other generator's output.

import { SIXTEENTHS_ALLOWED, SIXTEENTHS_PARAM, SECTION_PICKUPS_PARAM, STRESS_PUSHES_PARAM } from './vocals/recut.js';
import { JOINED_LEAPS_PARAM } from './vocals/catchy/profile-rules.js';
import { FOLLOW_MELODY_PARAM } from './arrangement-polish/follow-melody.js';
import { BRASS_WRITER_GENRES, BRASS_WRITER_PARAM } from './arrangement-polish/brass-writer/index.js';
import { EDM_BUILDS_PARAM } from './arrangement-polish/edm-builds.js';
import { MID_DROP_PARAM } from './arrangement-polish/transitions.js';
import { STRESS_LENGTHS_PARAM } from './vocals/stress-lengths.js';
import { createRng, type Rng } from '@casperaki/music-theory';
import { BASE_GENRE_RECIPES, BASE_RECIPE_PARAM, CHILDREN_KINDS, GENRE_VARIANTS, genreRecipe, generationRecipe, humSongOffered, FOUR_FOUR, parseTimeSignature, StoredTimeSignatureSchema, tempoRangeForGenre, timeSignatureOf, TIME_SIGNATURES, type GenreRecipe, type StoredTimeSignature, type TimeSignature } from '@casperaki/song-schema';

import { REAL_FORMS_MARK, STRUCTURE_PARAM } from './structure/genre-forms.js';
import { CATCHY_PARAM, melodyStyleOf, PHRASING_PARAM } from './vocals/catchy/params.js';
import { loadProfile, PROFILE_PARAM } from './vocals/catchy/melody-profile.js';

/** The generator param marking a song made with its recipe's lessons (GenreRecipe.lessons) and the fill vocabulary's
 *  figures learned from feedback (ghostPush): set on every fresh song; songs made before regenerate as they were made. */
export const RECIPE_LESSONS_PARAM = 'recipeLessons';

/** Whether this song is generated with its recipe's lessons. */
export const withLessons = (ctx: Pick<GeneratorContext, 'params'>): boolean => ctx.params.params?.[RECIPE_LESSONS_PARAM] === true;

/** The recipe's lessons, for a song made with them. */
export const recipeLessons = (ctx: Pick<GeneratorContext, 'params' | 'recipe'>) => (withLessons(ctx) ? ctx.recipe?.lessons : undefined);

export interface GenerateParams {
  /** Genre key. Generators validate against the canonical brain
   *  vocabulary (`GenreSchema` in @casperaki/song-schema:
   *  `ballad | brightPop | edm | latin | organicVibes | rock | schlager
   *  | urban`). Non-canonical strings (notably the Phase-3 placeholder
   *  `'pop'`) are rejected at the generator boundary — there is no
   *  compatibility alias. See docs/53o-…. */
  readonly genre: string;
  /** Tonic + mode, parseable by music-theory's parseKey ("C", "Am"). */
  readonly key: string;
  /** Beats per minute. */
  readonly bpm: number;
  /** PRNG seed — string or integer; canonicalised by createRng. */
  readonly seed: string | number;
  /** Optional generator-specific overrides; opaque blob, generators inspect their keys. */
  readonly params?: Readonly<Record<string, unknown>>;
  /** The song's metre when it is not common time (mirrors the song file's field: absent means common time; only generatorContext reads it). */
  readonly timeSignature?: StoredTimeSignature;
  /** A caller-chosen metre the genre's recipe does not list is refused unless this is set (empty songs, hums, tests,
   *  sweeps). Never stored. */
  readonly allowAnyMetre?: boolean;
}

/** What a caller chooses for a fresh song: GenerateParams, whose metre may also be common time (chosen: nothing is
 *  drawn over it, and, as always for common time, no timeSignature is stored). Absent means the genre's recipe draws. */
export type FreshChoice = Omit<GenerateParams, 'timeSignature'> & { readonly timeSignature?: TimeSignature };

export interface GeneratorContext {
  readonly rng: Rng;
  /** The params as generated: a derived genre's are its base genre's (`params.genre` is a base genre). */
  readonly params: GenerateParams;
  /** The song's genre recipe, when its genre is a derived one (docs/superpowers/specs/2026-11-28-genre-recipes-design.md). */
  readonly recipe?: GenreRecipe;
  /** The derived genre's own key ("casperakiPop"), when it is one: pattern-lab styles may be for it alone. */
  readonly recipeGenre?: string;
  /** The song's metre. */
  readonly timeSignature: TimeSignature;
}

/** The context a song's params are generated in: a derived genre runs as its base genre, with its recipe at hand. */
export function generatorContext(params: GenerateParams): GeneratorContext {
  const recipe = generationRecipe(params.genre, params.params);
  // The one place a missing metre reads as common time: it mirrors reading a song file.
  const timeSignature = timeSignatureOf(params);
  return recipe
    ? { params: { ...params, genre: recipe.base }, rng: createRng(params.seed), recipe, recipeGenre: params.genre, timeSignature }
    : { params, rng: createRng(params.seed), timeSignature };
}

/** The style a fresh song of `genre` gets: one of its GENRE_VARIANTS, drawn from its own stream of the seed (so the
 *  song's other choices are not shifted), or the genre itself when it has none. */
function styleVariant(genre: string, seed: GenerateParams['seed']): string {
  const variants = GENRE_VARIANTS[genre];
  if (!variants) return genre;
  const total = variants.reduce((n, v) => n + v.weight, 0);
  let at = createRng(`${String(seed)}:style-variant`).next() * total;
  for (const v of variants) {
    at -= v.weight;
    if (at < 0) return v.genre;
  }
  throw new Error(`style variant of ${genre}: weights do not add up`);
}

/** The metres a genre's fresh songs may be in: its recipe's `metres` list, else common time only. */
export function metresOfGenre(genre: string): readonly TimeSignature[] {
  return metresListed(genreRecipe(genre)?.metres);
}

/** The metres a `metres` list allows (common time only without one). */
function metresListed(metres: GenreRecipe['metres']): readonly TimeSignature[] {
  if (!metres) return [FOUR_FOUR];
  return TIME_SIGNATURES.filter((m) => (metres[m] ?? 0) > 0);
}

/** The metre kept in a song's stored generator params (`timeSignature`): a stored non-common metre, undefined when none is kept
 *  (common time); anything else throws. The one reader, so every regeneration from a stored song keeps its metre. */
export function storedMetreOf(block: Readonly<Record<string, unknown>>): StoredTimeSignature | undefined {
  return block['timeSignature'] === undefined ? undefined : StoredTimeSignatureSchema.parse(block['timeSignature']);
}

/** One metre drawn from a recipe's chances, from the seed's own stream (`${seed}:metre`: no other draw is shifted). */
export function drawMetre(genre: string, metres: NonNullable<GenreRecipe['metres']>, seed: GenerateParams['seed']): TimeSignature {
  for (const [m, chance] of Object.entries(metres)) {
    parseTimeSignature(m);
    if (typeof chance !== 'number' || !Number.isFinite(chance) || chance < 0) throw new Error(`${genre}: the chance of ${m} must be a finite number, 0 or more (got ${String(chance)})`);
  }
  if (!((metres[FOUR_FOUR] ?? 0) > 0)) throw new Error(`${genre}: its metres must give ${FOUR_FOUR} a chance`);
  const total = TIME_SIGNATURES.reduce((n, m) => n + (metres[m] ?? 0), 0);
  let at = createRng(`${String(seed)}:metre`).next() * total;
  for (const m of TIME_SIGNATURES) {
    at -= metres[m] ?? 0;
    if (at < 0) return m;
  }
  throw new Error(`${genre}: metre chances do not add up`);
}

/** The metre a fresh song of `genre` gets. Only for a genre whose recipe has `metres` (others draw nothing). */
export function drawTimeSignature(genre: string, seed: GenerateParams['seed']): TimeSignature {
  const metres = genreRecipe(genre)?.metres;
  if (!metres) throw new Error(`${genre} has no metres to draw from: it makes ${FOUR_FOUR} songs only`);
  return drawMetre(genre, metres, seed);
}

/** Marker for values that depend on the seeded RNG — purely documentary today. */
export type Seeded<T> = T;

/** A fresh song's params: a genre with its own base recipe (EDM's club rules) gets it, recorded in the params so the
 *  song regenerates the same way later (BASE_RECIPE_PARAM). Songs made before the recipe lack the mark and keep the
 *  rules they were made with. */
export function freshGenerateParams(chosen: FreshChoice): GenerateParams {
  // A hummed chorus makes no children's song (humSongOffered): its forms are mostly verses, its tempo the kind's own.
  if (chosen.params?.['userChorus'] !== undefined && !humSongOffered(chosen.genre)) throw new Error(`a hummed chorus (params.userChorus) cannot make a ${chosen.genre} song: children's songs take no hummed melody`);
  const genre = styleVariant(chosen.genre, chosen.seed);
  return freshParamsOfGenre({ ...chosen, genre, bpm: bpmInKindRange(genre, chosen) });
}

/** A children's kind has its own tempo range (wind-down is slower than the dialog's default of 100): a chosen bpm
 *  outside it moves to a whole bpm drawn inside it; one already inside is kept. Other genres keep the chosen bpm. */
function bpmInKindRange(genre: string, chosen: FreshChoice): GenerateParams['bpm'] {
  if (!(CHILDREN_KINDS as readonly string[]).includes(genre)) return chosen.bpm;
  const range = tempoRangeForGenre(genre);
  if (!range) throw new Error(`children's kind ${genre} has no tempo range`);
  if (chosen.bpm >= range.min && chosen.bpm <= range.max) return chosen.bpm;
  return range.min + Math.floor(createRng(`${String(chosen.seed)}:kind-tempo`).next() * (range.max - range.min + 1));
}

/** A fresh song's params for exactly `params.genre`, without drawing one of its style variants (freshGenerateParams). */
export function freshParamsOfGenre(chosen: FreshChoice): GenerateParams {
  return freshParamsWithMetres(chosen, genreRecipe(chosen.genre)?.metres);
}

/** A choice's params in the metre `metre`: common time stored as common time always is (without the key); another
 *  metre in the key's place, so a chosen three-four or six-eight keeps the bytes it had. */
function paramsInMetre(chosen: Omit<FreshChoice, 'allowAnyMetre'>, metre: TimeSignature): GenerateParams {
  const { timeSignature: _replaced, ...rest } = chosen;
  if (parseTimeSignature(metre) === FOUR_FOUR) return rest;
  return { ...chosen, timeSignature: StoredTimeSignatureSchema.parse(metre) };
}

/** freshParamsOfGenre for a genre whose recipe lists `listed` metres (a seam for tests; callers use freshParamsOfGenre). */
export function freshParamsWithMetres(chosen: FreshChoice, listed: GenreRecipe['metres']): GenerateParams {
  const { allowAnyMetre, ...asChosen } = chosen;
  const metres = metresListed(listed);
  let params: GenerateParams;
  if (asChosen.timeSignature !== undefined) {
    const asked = parseTimeSignature(asChosen.timeSignature);
    if (!allowAnyMetre && !metres.includes(asked)) throw new Error(`${asChosen.genre} makes ${metres.join(', ')} songs only`);
    params = paramsInMetre(asChosen, asked);
  } else if (listed) {
    params = paramsInMetre(asChosen, FOUR_FOUR);
    const drawn = drawMetre(params.genre, listed, params.seed);
    if (drawn !== FOUR_FOUR) return freshParamsWithMetres(paramsInMetre(params, drawn), listed);
  } else {
    params = paramsInMetre(asChosen, FOUR_FOUR);
  }
  // Every fresh song: genre-typical forms of a length that suits the genre, real songs' forms where the genre has them
  // (structure/genre-forms.ts).
  const withForms = { ...params, params: { ...(params.params ?? {}), [STRUCTURE_PARAM]: REAL_FORMS_MARK, [RECIPE_LESSONS_PARAM]: true, [CATCHY_PARAM]: true, [PHRASING_PARAM]: true, [SIXTEENTHS_PARAM]: SIXTEENTHS_ALLOWED, [FOLLOW_MELODY_PARAM]: true, [EDM_BUILDS_PARAM]: true, [MID_DROP_PARAM]: true, [STRESS_LENGTHS_PARAM]: true, [STRESS_PUSHES_PARAM]: true, [JOINED_LEAPS_PARAM]: true, [SECTION_PICKUPS_PARAM]: true } };
  // The genres with brass get it from the brass writer (arrangement-polish/brass-writer; owner 2026-12-09). Schlager's
  // earlier brass answers (brass-answers.ts) stay for the songs made with them.
  if (BRASS_WRITER_GENRES.has(params.genre)) Object.assign(withForms.params, { [BRASS_WRITER_PARAM]: true });
  // A genre with a melody profile (data/vocals/profiles): its melodies follow it, sixteenths as its real songs sing them.
  const profile = loadProfile(params.genre);
  if (profile) Object.assign(withForms.params, { [PROFILE_PARAM]: true, [SIXTEENTHS_PARAM]: profile.sixteenths });
  melodyStyleOf({ params: withForms, recipeGenre: params.genre }); // an unknown style, or one for Casperaki Techno, is refused
  if (!Object.prototype.hasOwnProperty.call(BASE_GENRE_RECIPES, params.genre)) return withForms;
  return { ...withForms, params: { ...withForms.params, [BASE_RECIPE_PARAM]: true } };
}
