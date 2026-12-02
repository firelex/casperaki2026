// Genres as users see them, and genre recipes (docs/superpowers/specs/2026-11-28-genre-recipes-design.md): a derived
// genre is one entry here, a base genre and only what differs. The generator runs it as its base (banks, catalogue
// tags, mix tables and the engine know only the base genres, GenreSchema); the song keeps the derived key, and three
// hooks read the recipe: the drum samples (drums/kit.ts), the drum styles per section type (patterns/drums.ts) and the
// tracks that always play (selection). Adding a genre like this is adding an entry.

import { z } from 'zod';

import { GENRE_TEMPO_RANGES, GenreSchema, registerDerivedGenre, type Genre, type GenreTempoRange } from './schemas/common.js';
import type { MixOverrides } from './schemas/mix-overrides.js';
import { isSongSectionType, type SongSectionType } from './section-types.js';

/** Lanes a recipe can make play in every section (selection/index.ts maps them to its lane specs). */
export const ALWAYS_PLAYING_LANES = ['electricGuitarClean', 'synthsPlucked'] as const;
export type AlwaysPlayingLane = (typeof ALWAYS_PLAYING_LANES)[number];

/** Which Virtual Guitarist patterns a recipe's guitar plays. */
export type GuitarPatternChoice =
  | { readonly families: readonly string[] }
  | {
      readonly strummed: true;
      /** At least this share of the strums short (choppy, not ringing). */
      readonly minShortShare?: number;
      /** Pattern families left out ("Country" → "…-Country-03"). */
      readonly notFamilies?: readonly string[];
    };

export interface GenreRecipe {
  /** What users see. */
  readonly label: string;
  /** One line for the genre tiles. */
  readonly blurb: string;
  /** The genre it is generated as. */
  readonly base: Genre;
  /** Drum sounds of these catalogue families come from one sample library (the catalogue's `library` field). */
  readonly drumLibrary?: { readonly library: string; readonly families: readonly string[] };
  /** Drum styles (drums bank-index.json style names) per section type, instead of the base genre's. */
  readonly drumStyles: Readonly<Record<string, readonly string[]>>;
  /** Lanes that play in every section. */
  readonly alwaysPlays: readonly AlwaysPlayingLane[];
  /** The guitar's patterns: Virtual Guitarist pattern families of these names ("Funk" → "…-Funk-03"), or strummed
   *  patterns only (recorded strums, no single-string picking; arrangement virtual-guitarist-bank.ts). */
  readonly guitarPatterns?: GuitarPatternChoice;
  /** The hi-hats of these section types from this drum style (laid over the section's own kick, snare and the rest);
   *  other sections keep their own. */
  readonly hiHats?: { readonly style: string; readonly sectionTypes: readonly string[] };
  /** These section types play their drums' kick, snare and the rest (not the hi-hats) in half time when the song is
   *  faster than aboveBpm: each pattern bar stretched over two. */
  readonly drumHalfTime?: { readonly sectionTypes: readonly string[]; readonly aboveBpm: number };
  /** Section types whose parts are fixed: these tracks (drums, bass, or lanes the recipe always plays) and, with
   *  plusOne, one more of the song's other tracks (drawn once per song; never another always-playing lane). */
  readonly sectionParts?: Readonly<Record<string, { readonly keep: readonly ('drums' | 'bass' | AlwaysPlayingLane)[]; readonly plusOne: boolean }>>;
  /** Section types that play more tracks than another (chorus: 'verse'): their own rotating draw, topped up with the
   *  song's other tracks when it comes out no bigger. */
  readonly busierThan?: Readonly<Record<string, string>>;
  /** The track mastering matches the song to instead of Atemlos: the name of its data file (the brain's
   *  mastering references directory, `<name>.json`, made by casperaki_master_reference). */
  readonly masteringReference?: string;
  /** The mix a new song of the genre starts with (its Pro-mode mix: lane trims by track name, kept only for the
   *  tracks the song has; bus plugin settings). */
  readonly mix?: MixOverrides;
  /** How much more reverb and delay (dB) the sung vocals get per section type than the standard vocal sends (the
   *  wetter chorus), instead of the base genre's; missing types get 0. */
  readonly vocalSendLiftDb?: VocalSendLifts;
  /** Room for vocal effects: every second lyric line (of two bars) ends `restBeats` beats early, so the voice rests at
   *  the end of every 4 bars, and those lines have at most `shortLineMaxSyllables` syllables. Applies to lyrics written
   *  first (the recut) and to the lyric writer's brief. */
  readonly vocalSpace?: { readonly restBeats: number; readonly shortLineMaxSyllables: number };
  /** The last bar of every section before a chorus stops: no kick and no bass (the riser before the chorus plays on). */
  readonly chorusStop?: boolean;
  /** The bass of these section types holds each note from one kick to the next (an 808 line, the hip-hop bass). */
  readonly bass808?: { readonly sectionTypes: readonly string[] };
  /** The song's last chorus gets one more part than the other choruses (a lead synth layer). */
  readonly lastChorusLayer?: boolean;
}

/** dB added to a sung vocal's reverb and delay sends. */
export interface VocalSendLift {
  readonly reverb: number;
  readonly delay: number;
}
export type VocalSendLifts = Readonly<Partial<Record<SongSectionType, VocalSendLift>>>;

export const GENRE_RECIPES = {
  // Owner 2026-11-28: "like bright pop but only with Dr. Luke drums and an electric guitar on every track and hip-hop
  // drum patterns in the verse. Otherwise like brightPop."
  casperakiPop: {
    label: 'Casperaki Pop',
    blurb: 'Bright pop with hard-hitting drums, funky guitar and hip-hop verses',
    base: 'brightPop',
    drumLibrary: { library: 'drLuke', families: ['kickDrums', 'snareDrums', 'clapsSnaps'] },
    // Owner 2026-12-02: drums measured from two reference songs (docs/69-casperaki-pop-drums.md): the trap flavour
    // ("Would You") in the verses, now and then the pop flavour; the pop flavour ("Need For Speed") in the other full
    // sections. Intros, outros and breaks keep Bright Pop's drums. This replaces the hip-hop verse styles, the verse
    // hip-hop hats and the half-time verses of 2026-11-28 (the trap flavour is half time already, and its hats are its own).
    drumStyles: {
      verse: ['casperaki-pop-verse'],
      preChorus: ['casperaki-pop-section'],
      chorus: ['casperaki-pop-section'],
      bridge: ['casperaki-pop-bridge'],
    },
    // Owner 2026-12-02, "build this all into the casperaki pop style", from the two reference songs' arrangements
    // (docs/69, "Arrangement and production"): the voice rests at the end of every 4 bars ("Would You"), leaving room
    // for vocal effects; a stop bar before every chorus and a stripped-back bridge with no hats ("Need For Speed"); a
    // bigger last chorus; an 808 bass held from kick to kick in the trap verses.
    vocalSpace: { restBeats: 4, shortLineMaxSyllables: 7 },
    chorusStop: true,
    bass808: { sectionTypes: ['verse'] },
    lastChorusLayer: true,
    // Owner 2026-11-28: "make sure the casperaki pop always gets guitar and a bouncy synth" (the plucked synth).
    alwaysPlays: ['electricGuitarClean', 'synthsPlucked'],
    // Owner 2026-11-28: "make sure the guitar is syncopated", then "I wasn't able to get proper strummed guitars": the
    // Funk and R&B families were a strum a bar and single-string picking, so strummed patterns only (both banks).
    // Then "short, choppy guitars, the latest song sounds almost like a rock pattern": 70% or more short strums, and
    // not the Country patterns (written for 160 bpm).
    guitarPatterns: { strummed: true, minShortShare: 0.7, notFamilies: ['Country'] },
    // Owner 2026-11-28: Dr. Luke drums "hit much harder". Of four A/B masters (standard or harder drums, Atemlos or "Your
    // Love Is My Drug" as the mastering reference) he chose harder drums mastered towards "Your Love Is My Drug"
    // ("let's go for harder ylimd for Casperaki pop"). The mix: the drums +4 dB, the pad and synths -2 dB, keys -1 dB, the
    // kick bus's Thunder 0.41 -> 0.65 and its output 0.53 -> 0.62, the drum bus's Pyewacket input 0.83 -> 1.0 and its
    // output 0.5 -> 0.6 (slots of casperaki_engine/config/mix-config.json's rack chains).
    // Owner 2026-11-28: "more instrument variety between verse and chorus" -> lean verse (drums, bass, the guitar and
    // one more part), and a chorus with more parts than the verse, rotating as the patterns do ("as long as we have
    // more in the chorus than in the verse").
    sectionParts: { verse: { keep: ['drums', 'bass', 'electricGuitarClean'], plusOne: true }, bridge: { keep: ['drums', 'bass'], plusOne: true } },
    busierThan: { chorus: 'verse' },
    masteringReference: 'your-love-is-my-drug',
    mix: {
      lanes: { Drums: { volumeDb: 4 }, Pad: { volumeDb: -2 }, Synths: { volumeDb: -2 }, PluckedSynths: { volumeDb: -2 }, Keys: { volumeDb: -1 } },
      buses: { kicks: { '1': [0.65, 1], '3': [0.62] }, drums: { '1': [1, 0.499824703, 0.455113977], '3': [0.6] } },
    },
  },
} as const satisfies Record<string, GenreRecipe>;

export type RecipeGenre = keyof typeof GENRE_RECIPES;

for (const [genre, recipe] of Object.entries(GENRE_RECIPES) as [RecipeGenre, GenreRecipe][]) registerDerivedGenre(genre, recipe.base);

/** Every genre a song can have: the base genres, then the recipes. */
export const SongGenreSchema = z.enum([...GenreSchema.options, ...(Object.keys(GENRE_RECIPES) as RecipeGenre[])] as [Genre | RecipeGenre, ...(Genre | RecipeGenre)[]]);
export type SongGenre = z.infer<typeof SongGenreSchema>;

/** The recipe of a derived genre, or undefined for a base genre. Throws for an unknown genre. */
export function genreRecipe(genre: string): GenreRecipe | undefined {
  if (Object.prototype.hasOwnProperty.call(GENRE_RECIPES, genre)) return GENRE_RECIPES[genre as RecipeGenre];
  if (GenreSchema.safeParse(genre).success) return undefined;
  throw new Error(`unknown genre "${genre}" (genres: ${SongGenreSchema.options.join(', ')})`);
}

/** The base genre a genre is generated as (itself for a base genre). Throws for an unknown genre. */
export function baseGenre(genre: string): Genre {
  return genreRecipe(genre)?.base ?? (genre as Genre);
}

// The wetter chorus (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md) is turned off by the owner
// (2026-11-29): no genre lifts any section type, so every sung take plays on the plain wet lane. The lift machinery
// stays (a recipe's vocalSendLiftDb still works); a type a genre does not list gets 0.
const BASE_VOCAL_SEND_LIFTS: Readonly<Record<Genre, VocalSendLifts>> = {
  ballad: {},
  brightPop: {},
  edm: {},
  latin: {},
  organicVibes: {},
  rock: {},
  schlager: {},
  urban: {},
};

const NO_LIFT: VocalSendLift = { reverb: 0, delay: 0 };

/** The lift (dB) of the sung vocals' reverb and delay sends in a section of type `sectionType`: the recipe's, else its
 *  base genre's; 0 for a type the genre does not lift. Throws for an unknown genre or section type. */
export function vocalSendLiftDb(genre: string, sectionType: string): VocalSendLift {
  if (!isSongSectionType(sectionType)) throw new Error(`vocalSendLiftDb: unknown section type "${sectionType}"`);
  const lifts = genreRecipe(genre)?.vocalSendLiftDb ?? BASE_VOCAL_SEND_LIFTS[baseGenre(genre)];
  return lifts[sectionType] ?? NO_LIFT;
}

const BASE_LABELS: Readonly<Record<Genre, string>> = {
  ballad: 'Ballad',
  brightPop: 'Bright pop',
  // Owner 2026-11-28: "let's rename EDM globally to Dance" (the key stays edm: catalogue tags, banks, saved songs).
  edm: 'Dance',
  latin: 'Latin',
  organicVibes: 'Organic',
  rock: 'Rock',
  schlager: 'Schlager',
  urban: 'Urban',
};

const BASE_BLURBS: Readonly<Record<Genre, string>> = {
  ballad: 'Slow, warm, piano and strings',
  brightPop: 'Upbeat radio pop',
  edm: 'Club drops and synth leads',
  latin: 'Syncopated grooves and guitars',
  organicVibes: 'Acoustic, relaxed, natural',
  rock: 'Guitars, live drums, energy',
  schlager: 'Sing-along four-to-the-floor',
  urban: 'Hip-hop and R&B beats',
};

const recipeField = (k: 'label' | 'blurb'): Record<RecipeGenre, string> =>
  Object.fromEntries((Object.entries(GENRE_RECIPES) as [RecipeGenre, GenreRecipe][]).map(([g, r]) => [g, r[k]])) as Record<RecipeGenre, string>;

/** What users see for each genre. */
export const GENRE_LABELS: Readonly<Record<SongGenre, string>> = { ...BASE_LABELS, ...recipeField('label') };
/** One-line description for the genre tiles. */
export const GENRE_BLURBS: Readonly<Record<SongGenre, string>> = { ...BASE_BLURBS, ...recipeField('blurb') };

/** The label of a genre; throws for one this build does not know (so it shows up, not as a raw id). */
export function genreLabel(genre: string): string {
  const label = (GENRE_LABELS as Record<string, string>)[genre];
  if (label === undefined) throw new Error(`unknown genre "${genre}" (genres: ${SongGenreSchema.options.join(', ')})`);
  return label;
}

/** The tempo range of a genre (a recipe's is its base genre's). */
export function genreTempoRange(genre: string): GenreTempoRange {
  return GENRE_TEMPO_RANGES[baseGenre(genre)];
}
