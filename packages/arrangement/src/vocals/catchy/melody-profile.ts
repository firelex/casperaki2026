// A genre's melody profile (docs/superpowers/specs/2026-12-08-melody-rules-distilled-design.md): the numbers its real
// songs sing, measured by one script (scripts/melody-profile/build-profile.ts, from profile-build.ts) into
// data/vocals/profiles/<genre>.json, and read here by one code path. A genre with a profile gets its key rules (register
// and lift, jumps, line endings, line form, rhythm, chord notes on the strong beats) and its cells; the rules' weights are
// drawn per melody. No genre is named in code: a fresh song of a genre with a profile carries PROFILE_PARAM.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { baseGenre, StoredTimeSignatureSchema } from '@casperaki/song-schema';
import type { Rng } from '@casperaki/music-theory';
import { z } from 'zod';

import type { GeneratorContext } from '../../context.js';
import { hasPhrasing } from './params.js';

/** The mark of a song made with its genre's melody profile. */
export const PROFILE_PARAM = 'melodyProfile';
/** The marks Schlager songs carried before the profile (2026-12-08): they read the profile too (their melodies are
 *  stored, so they regenerate as made; a melody redone follows the profile). */
const EARLIER_MARKS = ['schlagerFeel', 'schlagerVariety'] as const;

const Stat = z.object({ mean: z.number(), sd: z.number().positive() }).strict();
const Share = z.number().min(0).max(1);
const Contours = z.object({ flat: Share, zigzag: Share, arch: Share, valley: Share, ascending: Share, descending: Share, level: Share }).strict();
const ROLES = ['root', 'third', 'fifth', 'seventh', 'ninth', 'fourth', 'sixth', 'chromatic'] as const;
export type EndingRole = (typeof ROLES)[number];
export const ENDING_ROLES: readonly EndingRole[] = ROLES;
export const CHORD_FUNCTIONS = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'bVII', 'vii', 'other'] as const;
export type ChordFunction = (typeof CHORD_FUNCTIONS)[number];
const RoleCounts = z.record(z.enum(ROLES), z.number().int().positive());
const Endings = z.object({ last: z.record(z.enum(CHORD_FUNCTIONS), RoleCounts), other: z.record(z.enum(CHORD_FUNCTIONS), RoleCounts) }).strict();
const LineRepeat = z.object({ from: z.number().int().nonnegative(), whole: z.boolean() }).strict();
/** A section type's measures; `forms`: the schema of its line forms (groups of four lines in common time). */
const typeProfileWith = <F extends z.ZodTypeAny>(forms: F) =>
  z
  .object({
    /** Each of the bank's sections of the type: its widest leap, motif reuse and contour mix (a section draws one). */
    targets: z.array(z.object({ largestLeap: z.number().nonnegative(), motif: Share, contours: Contours }).strict()).min(1),
    jumps: z
      .object({
        jumps: Stat,
        huge: Share,
        acrossBig: Share,
        places: z.object({ start: Share, mid: Share, end: Share }).strict(),
        afters: z.object({ stepBack: Share, leapBack: Share, same: Share, onward: Share, none: Share }).strict(),
      })
      .strict(),
    /** Groups of four lines: per line, the earlier line it repeats (null: a new line). */
    forms,
    /** Each section's notes per line, from 5 to 10. */
    lineLengths: z.array(z.number().int().min(5).max(10)).min(1),
    /** Line endings: per chord function under the ending note, how often each note of it (a section's last line apart). */
    endings: Endings,
  })
  .strict();
const TypeProfile = typeProfileWith(z.array(z.array(LineRepeat.nullable()).length(4)).min(1));
const Cell = z.object({ intervals: z.array(z.number().int()).length(3), durations: z.array(z.number().positive()).length(4), songs: z.number().int().min(2) }).strict();

export const MelodyProfileSchema = z
  .object({
    $description: z.string(),
    genre: z.string().min(1),
    /** The precedent banks the profile is measured from, merged (profileBank: a section in two banks counts once, the
     *  first bank's copy); their sections are also shapes melodies are built on. */
    banks: z.array(z.string().min(1)).min(1),
    /** The melody style that is the genre's own (its own hooks); null: the standard Catchy hook, no style. */
    style: z.string().min(1).nullable(),
    sixteenths: z.boolean(),
    /** How far the chorus sits above the verse: the share of the real songs in each group of lifts. */
    lifts: z.object({ levelOrLower: Share, up: Share, high: Share }).strict(),
    rhythm: z
      .object({
        pickups: Share,
        midHolds: Share,
        /** The notes of the bank's common bar rhythms ("<sixteenth in bar>:<length in sixteenths>"). */
        commonCellNotes: z.array(z.string()),
        /** Bar rhythms the bank sings at least 3 times, with how often (a song draws two or three). */
        songCellPool: z.array(z.tuple([z.string(), z.number().int().positive()])).min(2),
      })
      .strict(),
    pitch: z.object({ strongChordTone: Stat, step: Stat, third: Stat }).strict(),
    /** Per section type; a bank that sings no pre-chorus or bridge (the nursery songs) has none of it. */
    types: z.object({ verse: TypeProfile, preChorus: TypeProfile.optional(), chorus: TypeProfile, bridge: TypeProfile.optional() }).strict(),
    /** Pitch-and-rhythm cells of four notes several of the real songs share. */
    cells: z.object({ library: z.array(Cell).min(1), libraryShare: Stat }).strict(),
  })
  .strict();
export type MelodyProfile = z.infer<typeof MelodyProfileSchema>;
export type TypeProfileData = z.infer<typeof TypeProfile>;

/** A three-four or six-eight section type's measures: its line forms are groups of up to four lines (as many as an
 *  8-bar sample holds), at least two; `jumps` null where its sections sing no jump (Say Something's three-four bridge),
 *  so no jump measures (the profile's `notes` say which). */
const MetreTypeProfile = typeProfileWith(z.array(z.array(LineRepeat.nullable()).min(2).max(4)).min(1)).extend({ jumps: TypeProfile.shape.jumps.nullable() });

/** A melody profile of three-four or six-eight songs (metre-profile.ts): the common-time profile's measures taken on the
 *  metre's bars and the plan's line (`line.bars`); `genre` names the profile (e.g. "children-6-8"). */
export const MetreMelodyProfileSchema = MelodyProfileSchema.extend({
  timeSignature: StoredTimeSignatureSchema,
  /** The sung phrases measured (profile-build.ts lineLengthsOf): beats from one phrase end to the next (mean and spread,
   *  the median, and its whole bars), and `bars`, the line every line measure is taken on (the plan's: lineBeats). */
  line: z.object({ beats: Stat, medianBeats: z.number().positive(), measuredBars: z.number().int().min(1), bars: z.number().int().min(1) }).strict(),
  /** What the measures could not take as the common-time profiles do: the line against the measured phrases, types
   *  without jumps. */
  notes: z.array(z.string().min(1)).min(1),
  types: z.object({ verse: MetreTypeProfile, preChorus: MetreTypeProfile.optional(), chorus: MetreTypeProfile, bridge: MetreTypeProfile.optional() }).strict(),
  /** A metre's few songs may share no four-note cell (children-3-4: five songs, none): the library may be empty. */
  cells: z.object({ library: z.array(Cell), libraryShare: Stat }).strict(),
}).strict();
export type MetreMelodyProfile = z.infer<typeof MetreMelodyProfileSchema>;

export type MetreTypeProfileData = z.infer<typeof MetreTypeProfile>;
/** A common-time genre profile or a three-four / six-eight metre profile: what the melody rules read. */
export type AnyMelodyProfile = MelodyProfile | MetreMelodyProfile;
export type AnyTypeProfileData = TypeProfileData | MetreTypeProfileData;

export const isMetreProfile = (profile: AnyMelodyProfile): profile is MetreMelodyProfile => 'timeSignature' in profile;

/** The section type whose measures a three-four or six-eight section takes: none of the metre banks transcribes a
 *  pre-chorus (2026-12-19: nursery tunes, carols, waltzes and six-eight ballads sing verses, choruses and the odd
 *  bridge), so a pre-chorus there is measured on the verses, always (not only when a profile lacks one). The other
 *  types are their own. */
export const METRE_TYPE_MEASURES = { verse: 'verse', preChorus: 'verse', chorus: 'chorus', bridge: 'bridge' } as const;

/** The section type a profile measures for `type` (METRE_TYPE_MEASURES for a metre profile, the type itself in common time). */
export const measuredType = (profile: AnyMelodyProfile, type: 'verse' | 'preChorus' | 'chorus' | 'bridge'): 'verse' | 'preChorus' | 'chorus' | 'bridge' =>
  isMetreProfile(profile) ? METRE_TYPE_MEASURES[type] : type;

/** The profile's measures of a section type; an error when its real songs sing none of the type (a children's song has
 *  no pre-chorus or bridge). */
export function typeProfile(profile: MelodyProfile, type: 'verse' | 'preChorus' | 'chorus' | 'bridge'): TypeProfileData;
export function typeProfile(profile: AnyMelodyProfile, type: 'verse' | 'preChorus' | 'chorus' | 'bridge'): AnyTypeProfileData;
export function typeProfile(profile: AnyMelodyProfile, type: 'verse' | 'preChorus' | 'chorus' | 'bridge'): AnyTypeProfileData {
  const measured = measuredType(profile, type);
  const own = profile.types[measured];
  if (!own) throw new Error(`melody profile: the ${profile.genre} songs it is measured from (${profile.banks.join(', ')}) sing no ${measured}, so a ${profile.genre} song has no ${type} melody`);
  return own;
}

export const PROFILES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'data', 'vocals', 'profiles');
const cache = new Map<string, MelodyProfile | null>();

/** The profile of a genre (a derived genre reads its base genre's), or undefined when it has none. */
export function loadProfile(genre: string): MelodyProfile | undefined {
  const base = baseGenre(genre);
  if (!cache.has(base)) {
    const file = resolve(PROFILES_DIR, `${base}.json`);
    if (!existsSync(file)) cache.set(base, null);
    else {
      const parsed = MelodyProfileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (!parsed.success) throw new Error(`${file} is not a melody profile: ${parsed.error.message}`);
      cache.set(base, parsed.data);
    }
  }
  return cache.get(base) ?? undefined;
}

/** The profile a song's melodies follow: its genre's, when the song carries the mark (or an earlier Schlager mark). */
export function profileOf(ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): MelodyProfile | undefined {
  if (!hasPhrasing(ctx)) return undefined;
  const p = ctx.params.params;
  if (p?.[PROFILE_PARAM] !== true && !EARLIER_MARKS.some((m) => p?.[m] === true)) return undefined;
  const profile = loadProfile(ctx.params.genre);
  if (!profile) throw new Error(`the song is marked to follow its genre's melody profile, but ${ctx.params.genre} has none (${PROFILES_DIR})`);
  return profile;
}

/** Whether the song sings in its genre's own melody style (the profile's; a style the user picked keeps its own tunes). */
export const inOwnStyle = (profile: AnyMelodyProfile, style: string | undefined): boolean => (style ?? null) === profile.style;

// ---- rule weights, drawn per melody ----

/** The key rules (and the cells) whose weights each melody draws (owner 2026-12-08: "We can also weight rules/cut rules
 *  differently each time a melody is generated to create a variety"). */
export const RULES = ['register', 'jumps', 'endings', 'form', 'rhythm', 'strongBeats', 'cells'] as const;
export type Rule = (typeof RULES)[number];
export type RuleWeights = Readonly<Record<Rule, number>>;
export const RuleWeightsSchema = z.object(Object.fromEntries(RULES.map((r) => [r, z.number().min(0)])) as Record<Rule, z.ZodNumber>).strict();
/** A rule sits out of a melody this often; otherwise its weight lies between WEIGHT.min and WEIGHT.max. */
export const SIT_OUT = 0.1;
export const WEIGHT = { min: 0.6, max: 1.4 } as const;

export function drawRuleWeights(rng: Rng): RuleWeights {
  return Object.fromEntries(RULES.map((r) => [r, rng.next() < SIT_OUT ? 0 : WEIGHT.min + (WEIGHT.max - WEIGHT.min) * rng.next()])) as Record<Rule, number>;
}
