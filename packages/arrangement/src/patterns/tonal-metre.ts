// Accompaniment patterns in three-four and six-eight (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md):
// banks written by us (no legacy or reference bank has them), one file a style under data/patterns/<bank>/metre-3-4/
// and metre-6-8/, beside the common-time banks (which are never edited and never drawn in these metres).
//
// Every file is in the shape the pattern lab writes for its family (chord-tones.ts, and the bass lab's chord-relative
// lines): keys, piano, pad, strings, brass, synths and chord tones (plucks, harp) play chord-tone patterns; guitar plays
// picks or strums; bass plays [beat, length, semitones from the chord root] lines. A file names its metre, and so does
// every chord-tone and guitar pattern in it (`timeSignature`).
//
//   three-four: a low note on 1 and the chord on 2 and 3 (oom-pah-pah), a broken-chord waltz, held chords.
//   six-eight: a low note on each dotted quarter (root and fifth), rolling eighths, held chords.
//
// Which styles a lane plays is its family's table below (<FAMILY>_METRE_STYLES), by base genre (a recipe plays its
// base genre's); a genre without an entry throws. A lane draws one style for the song (no draw when its genre has one),
// then a pattern for each section type by its energy (emitAuthoredPatterns).

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { Rng } from '@casperaki/music-theory';
import { beatsPerBar, StoredTimeSignatureSchema, TIME_SIGNATURES, type Genre, type Segment, type TimeSignature } from '@casperaki/song-schema';

import type { GeneratorContext } from '../context.js';
import { BassPatternSchema, type BassPattern } from './bass-bank.js';
import {
  ChordTonePatternSchema,
  emitAuthoredPatterns,
  energyCoverageProblem,
  GuitarPickPatternSchema,
  guitarStyleFingerPicked,
  guitarStyleStrummed,
  shortNoteStyle,
  GuitarStrumPatternSchema,
  patternMetre,
  type AuthoredPatterns,
} from './chord-tones.js';
import type { FamilyPattern, InstrumentFamily } from './types.js';

const [COMMON, THREE_FOUR, SIX_EIGHT] = TIME_SIGNATURES;

/** The metres with their own accompaniment banks (common time has the legacy banks). */
export type TonalMetre = typeof THREE_FOUR | typeof SIX_EIGHT;

export function tonalMetre(ts: TimeSignature): TonalMetre {
  if (ts === THREE_FOUR || ts === SIX_EIGHT) return ts;
  throw new Error(`accompaniment metre banks: ${ts} has no metre bank (${COMMON} parts come from the common-time banks)`);
}

/** The banks (folders under data/patterns/) and the styles (files) each has in each metre. */
export const METRE_BANK_STYLES = {
  keys: { [THREE_FOUR]: ['oompah', 'held'], [SIX_EIGHT]: ['root-fifth', 'held'] },
  piano: { [THREE_FOUR]: ['broken', 'oompah'], [SIX_EIGHT]: ['rolling', 'root-fifth'] },
  pad: { [THREE_FOUR]: ['held', 'pulse'], [SIX_EIGHT]: ['held', 'pulse'] },
  strings: { [THREE_FOUR]: ['held', 'oompah', 'broken'], [SIX_EIGHT]: ['held', 'root-fifth', 'rolling'] },
  brass: { [THREE_FOUR]: ['oompah', 'held'], [SIX_EIGHT]: ['root-fifth', 'held'] },
  synths: { [THREE_FOUR]: ['oompah', 'broken', 'held', 'lead'], [SIX_EIGHT]: ['root-fifth', 'rolling', 'held', 'lead'] },
  'chord-tones': { [THREE_FOUR]: ['broken', 'oompah'], [SIX_EIGHT]: ['rolling', 'root-fifth'] },
  guitar: { [THREE_FOUR]: ['picks-oompah', 'picks-broken', 'strums'], [SIX_EIGHT]: ['picks-root-fifth', 'picks-rolling', 'strums'] },
  bass: { [THREE_FOUR]: ['oompah', 'walk', 'held'], [SIX_EIGHT]: ['root-fifth', 'rolling', 'held'] },
} as const satisfies Record<string, { readonly [THREE_FOUR]: readonly string[]; readonly [SIX_EIGHT]: readonly string[] }>;
export type MetreBank = keyof typeof METRE_BANK_STYLES;
export const METRE_BANKS = Object.keys(METRE_BANK_STYLES) as MetreBank[];

/** A style of a bank: "<bank>/<file>" (a file under data/patterns/<bank>/metre-3-4/ or metre-6-8/). */
export type MetreStyle = `${MetreBank}/${string}`;

type MetreTable = Readonly<Record<Genre, { readonly [THREE_FOUR]: readonly MetreStyle[]; readonly [SIX_EIGHT]: readonly MetreStyle[] }>>;

/** Keys lanes: comping chords (keys) and piano figures with a left hand (piano). */
export const KEYS_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['piano/broken', 'keys/held'], [SIX_EIGHT]: ['piano/rolling', 'keys/held'] },
  brightPop: { [THREE_FOUR]: ['keys/oompah', 'piano/broken'], [SIX_EIGHT]: ['keys/root-fifth', 'piano/rolling'] },
  edm: { [THREE_FOUR]: ['keys/oompah', 'keys/held'], [SIX_EIGHT]: ['keys/root-fifth', 'keys/held'] },
  latin: { [THREE_FOUR]: ['keys/oompah', 'piano/oompah'], [SIX_EIGHT]: ['keys/root-fifth', 'piano/root-fifth'] },
  organicVibes: { [THREE_FOUR]: ['piano/broken', 'keys/held'], [SIX_EIGHT]: ['piano/rolling', 'keys/held'] },
  rock: { [THREE_FOUR]: ['keys/oompah', 'keys/held'], [SIX_EIGHT]: ['keys/root-fifth', 'keys/held'] },
  schlager: { [THREE_FOUR]: ['piano/oompah', 'keys/oompah'], [SIX_EIGHT]: ['piano/root-fifth', 'keys/root-fifth'] },
  urban: { [THREE_FOUR]: ['keys/held', 'piano/broken'], [SIX_EIGHT]: ['keys/held', 'piano/rolling'] },
  children: { [THREE_FOUR]: ['piano/oompah', 'piano/broken'], [SIX_EIGHT]: ['piano/root-fifth', 'piano/rolling'] },
};

export const PAD_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['pad/held'], [SIX_EIGHT]: ['pad/held'] },
  brightPop: { [THREE_FOUR]: ['pad/held', 'pad/pulse'], [SIX_EIGHT]: ['pad/held', 'pad/pulse'] },
  edm: { [THREE_FOUR]: ['pad/pulse', 'pad/held'], [SIX_EIGHT]: ['pad/pulse', 'pad/held'] },
  latin: { [THREE_FOUR]: ['pad/held'], [SIX_EIGHT]: ['pad/held'] },
  organicVibes: { [THREE_FOUR]: ['pad/held'], [SIX_EIGHT]: ['pad/held'] },
  rock: { [THREE_FOUR]: ['pad/held'], [SIX_EIGHT]: ['pad/held'] },
  schlager: { [THREE_FOUR]: ['pad/held', 'pad/pulse'], [SIX_EIGHT]: ['pad/held', 'pad/pulse'] },
  urban: { [THREE_FOUR]: ['pad/held', 'pad/pulse'], [SIX_EIGHT]: ['pad/held', 'pad/pulse'] },
  children: { [THREE_FOUR]: ['pad/held'], [SIX_EIGHT]: ['pad/held'] },
};

export const STRINGS_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['strings/held', 'strings/broken'], [SIX_EIGHT]: ['strings/held', 'strings/rolling'] },
  brightPop: { [THREE_FOUR]: ['strings/oompah', 'strings/held'], [SIX_EIGHT]: ['strings/root-fifth', 'strings/held'] },
  edm: { [THREE_FOUR]: ['strings/held'], [SIX_EIGHT]: ['strings/held'] },
  latin: { [THREE_FOUR]: ['strings/oompah', 'strings/held'], [SIX_EIGHT]: ['strings/root-fifth', 'strings/held'] },
  organicVibes: { [THREE_FOUR]: ['strings/held', 'strings/broken'], [SIX_EIGHT]: ['strings/held', 'strings/rolling'] },
  rock: { [THREE_FOUR]: ['strings/held'], [SIX_EIGHT]: ['strings/held'] },
  schlager: { [THREE_FOUR]: ['strings/oompah', 'strings/held'], [SIX_EIGHT]: ['strings/root-fifth', 'strings/held'] },
  urban: { [THREE_FOUR]: ['strings/held'], [SIX_EIGHT]: ['strings/held'] },
  children: { [THREE_FOUR]: ['strings/oompah', 'strings/broken', 'strings/held'], [SIX_EIGHT]: ['strings/root-fifth', 'strings/rolling', 'strings/held'] },
};

/** The Orchestral track of a song of any genre but the children's (a sound a user added; a children's song's answers
 *  the singer, answering-lines.ts): strings and harp-like chord tones. The `children` row is never drawn (a children's
 *  song's Orchestral track throws in generateOrchestralPattern before it); it is here because every table has every
 *  base genre. */
export const ORCHESTRAL_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['strings/held', 'chord-tones/broken'], [SIX_EIGHT]: ['strings/held', 'chord-tones/rolling'] },
  brightPop: { [THREE_FOUR]: ['chord-tones/broken', 'strings/oompah', 'strings/held'], [SIX_EIGHT]: ['chord-tones/rolling', 'strings/root-fifth', 'strings/held'] },
  edm: { [THREE_FOUR]: ['chord-tones/broken', 'strings/held'], [SIX_EIGHT]: ['chord-tones/rolling', 'strings/held'] },
  latin: { [THREE_FOUR]: ['chord-tones/oompah', 'strings/held'], [SIX_EIGHT]: ['chord-tones/root-fifth', 'strings/held'] },
  organicVibes: { [THREE_FOUR]: ['chord-tones/broken', 'strings/held'], [SIX_EIGHT]: ['chord-tones/rolling', 'strings/held'] },
  rock: { [THREE_FOUR]: ['strings/held'], [SIX_EIGHT]: ['strings/held'] },
  schlager: { [THREE_FOUR]: ['chord-tones/oompah', 'strings/held'], [SIX_EIGHT]: ['chord-tones/root-fifth', 'strings/held'] },
  urban: { [THREE_FOUR]: ['strings/held'], [SIX_EIGHT]: ['strings/held'] },
  children: { [THREE_FOUR]: ['chord-tones/broken', 'chord-tones/oompah'], [SIX_EIGHT]: ['chord-tones/rolling', 'chord-tones/root-fifth'] },
};

export const BRASS_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['brass/held'], [SIX_EIGHT]: ['brass/held'] },
  brightPop: { [THREE_FOUR]: ['brass/oompah', 'brass/held'], [SIX_EIGHT]: ['brass/root-fifth', 'brass/held'] },
  edm: { [THREE_FOUR]: ['brass/held'], [SIX_EIGHT]: ['brass/held'] },
  latin: { [THREE_FOUR]: ['brass/oompah'], [SIX_EIGHT]: ['brass/root-fifth'] },
  organicVibes: { [THREE_FOUR]: ['brass/held', 'brass/oompah'], [SIX_EIGHT]: ['brass/held', 'brass/root-fifth'] },
  rock: { [THREE_FOUR]: ['brass/held'], [SIX_EIGHT]: ['brass/held'] },
  schlager: { [THREE_FOUR]: ['brass/oompah'], [SIX_EIGHT]: ['brass/root-fifth'] },
  urban: { [THREE_FOUR]: ['brass/held', 'brass/oompah'], [SIX_EIGHT]: ['brass/held', 'brass/root-fifth'] },
  children: { [THREE_FOUR]: ['brass/oompah'], [SIX_EIGHT]: ['brass/root-fifth'] },
};

export const SYNTHS_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['synths/held', 'synths/broken'], [SIX_EIGHT]: ['synths/held', 'synths/rolling'] },
  brightPop: { [THREE_FOUR]: ['synths/oompah', 'synths/broken'], [SIX_EIGHT]: ['synths/root-fifth', 'synths/rolling'] },
  edm: { [THREE_FOUR]: ['synths/broken', 'synths/oompah'], [SIX_EIGHT]: ['synths/rolling', 'synths/root-fifth'] },
  latin: { [THREE_FOUR]: ['synths/oompah'], [SIX_EIGHT]: ['synths/root-fifth'] },
  organicVibes: { [THREE_FOUR]: ['synths/held', 'synths/broken'], [SIX_EIGHT]: ['synths/held', 'synths/rolling'] },
  rock: { [THREE_FOUR]: ['synths/held', 'synths/oompah'], [SIX_EIGHT]: ['synths/held', 'synths/root-fifth'] },
  schlager: { [THREE_FOUR]: ['synths/oompah', 'synths/held'], [SIX_EIGHT]: ['synths/root-fifth', 'synths/held'] },
  urban: { [THREE_FOUR]: ['synths/held', 'synths/broken'], [SIX_EIGHT]: ['synths/held', 'synths/rolling'] },
  children: { [THREE_FOUR]: ['synths/broken'], [SIX_EIGHT]: ['synths/rolling'] },
};

/** Plucked synth lanes: plucked chord tones. */
export const PLUCKED_SYNTHS_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['chord-tones/broken'], [SIX_EIGHT]: ['chord-tones/rolling'] },
  brightPop: { [THREE_FOUR]: ['chord-tones/broken', 'chord-tones/oompah'], [SIX_EIGHT]: ['chord-tones/rolling', 'chord-tones/root-fifth'] },
  edm: { [THREE_FOUR]: ['chord-tones/broken', 'chord-tones/oompah'], [SIX_EIGHT]: ['chord-tones/rolling', 'chord-tones/root-fifth'] },
  latin: { [THREE_FOUR]: ['chord-tones/oompah'], [SIX_EIGHT]: ['chord-tones/root-fifth'] },
  organicVibes: { [THREE_FOUR]: ['chord-tones/broken'], [SIX_EIGHT]: ['chord-tones/rolling'] },
  rock: { [THREE_FOUR]: ['chord-tones/broken'], [SIX_EIGHT]: ['chord-tones/rolling'] },
  schlager: { [THREE_FOUR]: ['chord-tones/oompah', 'chord-tones/broken'], [SIX_EIGHT]: ['chord-tones/root-fifth', 'chord-tones/rolling'] },
  urban: { [THREE_FOUR]: ['chord-tones/broken'], [SIX_EIGHT]: ['chord-tones/rolling'] },
  children: { [THREE_FOUR]: ['chord-tones/broken'], [SIX_EIGHT]: ['chord-tones/rolling'] },
};

export const GUITAR_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['guitar/picks-broken', 'guitar/strums'], [SIX_EIGHT]: ['guitar/picks-rolling', 'guitar/strums'] },
  brightPop: { [THREE_FOUR]: ['guitar/strums', 'guitar/picks-oompah'], [SIX_EIGHT]: ['guitar/strums', 'guitar/picks-root-fifth'] },
  edm: { [THREE_FOUR]: ['guitar/picks-broken'], [SIX_EIGHT]: ['guitar/picks-rolling'] },
  latin: { [THREE_FOUR]: ['guitar/picks-oompah', 'guitar/strums'], [SIX_EIGHT]: ['guitar/picks-root-fifth', 'guitar/strums'] },
  organicVibes: { [THREE_FOUR]: ['guitar/picks-broken', 'guitar/picks-oompah', 'guitar/strums'], [SIX_EIGHT]: ['guitar/picks-rolling', 'guitar/picks-root-fifth', 'guitar/strums'] },
  rock: { [THREE_FOUR]: ['guitar/strums'], [SIX_EIGHT]: ['guitar/strums'] },
  schlager: { [THREE_FOUR]: ['guitar/picks-oompah', 'guitar/strums'], [SIX_EIGHT]: ['guitar/picks-root-fifth', 'guitar/strums'] },
  urban: { [THREE_FOUR]: ['guitar/picks-broken'], [SIX_EIGHT]: ['guitar/picks-rolling'] },
  children: { [THREE_FOUR]: ['guitar/picks-oompah', 'guitar/strums'], [SIX_EIGHT]: ['guitar/picks-root-fifth', 'guitar/strums'] },
};

export const BASS_METRE_STYLES: MetreTable = {
  ballad: { [THREE_FOUR]: ['bass/held', 'bass/oompah'], [SIX_EIGHT]: ['bass/held', 'bass/root-fifth'] },
  brightPop: { [THREE_FOUR]: ['bass/oompah', 'bass/walk'], [SIX_EIGHT]: ['bass/root-fifth', 'bass/rolling'] },
  edm: { [THREE_FOUR]: ['bass/oompah', 'bass/held'], [SIX_EIGHT]: ['bass/root-fifth', 'bass/held'] },
  latin: { [THREE_FOUR]: ['bass/oompah', 'bass/walk'], [SIX_EIGHT]: ['bass/root-fifth', 'bass/rolling'] },
  organicVibes: { [THREE_FOUR]: ['bass/held', 'bass/walk'], [SIX_EIGHT]: ['bass/held', 'bass/rolling'] },
  rock: { [THREE_FOUR]: ['bass/oompah', 'bass/walk'], [SIX_EIGHT]: ['bass/root-fifth', 'bass/rolling'] },
  schlager: { [THREE_FOUR]: ['bass/oompah'], [SIX_EIGHT]: ['bass/root-fifth'] },
  urban: { [THREE_FOUR]: ['bass/held', 'bass/oompah'], [SIX_EIGHT]: ['bass/held', 'bass/root-fifth'] },
  children: { [THREE_FOUR]: ['bass/oompah'], [SIX_EIGHT]: ['bass/root-fifth'] },
};

/** A pitched lane family (every one but the drums) and its table. */
export type MetreLaneFamily = Exclude<InstrumentFamily, 'drums'>;
export const METRE_STYLES_BY_FAMILY: Readonly<Record<MetreLaneFamily, MetreTable>> = {
  bass: BASS_METRE_STYLES,
  keys: KEYS_METRE_STYLES,
  pad: PAD_METRE_STYLES,
  guitar: GUITAR_METRE_STYLES,
  synths: SYNTHS_METRE_STYLES,
  pluckedSynths: PLUCKED_SYNTHS_METRE_STYLES,
  popStrings: STRINGS_METRE_STYLES,
  popBrass: BRASS_METRE_STYLES,
  orchestral: ORCHESTRAL_METRE_STYLES,
};

/** The banks each family's lanes play from. */
export const METRE_BANKS_BY_FAMILY: Readonly<Record<MetreLaneFamily, readonly MetreBank[]>> = {
  bass: ['bass'],
  keys: ['keys', 'piano'],
  pad: ['pad'],
  guitar: ['guitar'],
  synths: ['synths'],
  pluckedSynths: ['chord-tones'],
  popStrings: ['strings'],
  popBrass: ['brass'],
  orchestral: ['strings', 'chord-tones'],
};

/** The styles a `family` lane of a `genre` (base genre) song plays in `ts`; a genre without an entry throws. */
export function metreStylesFor(family: MetreLaneFamily, genre: string, ts: TimeSignature): readonly MetreStyle[] {
  const metre = tonalMetre(ts);
  const table = METRE_STYLES_BY_FAMILY[family];
  if (table === undefined) throw new Error(`no ${metre} accompaniment table for the ${family} family`);
  if (!Object.prototype.hasOwnProperty.call(table, genre)) {
    throw new Error(`no ${metre} ${family} styles for genre "${genre}" (its table has ${Object.keys(table).join(', ')})`);
  }
  const styles = table[genre as Genre][metre];
  if (styles.length === 0) throw new Error(`no ${metre} ${family} styles for genre "${genre}"`);
  for (const style of styles) {
    if (!(METRE_BANKS_BY_FAMILY[family] as readonly string[]).includes(style.slice(0, style.indexOf('/')))) {
      throw new Error(`${family} lanes cannot play "${style}" (they play the ${METRE_BANKS_BY_FAMILY[family].join(' and ')} banks)`);
    }
  }
  return styles;
}

// ---- the bank files ----

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(HERE, '..', '..', 'data', 'patterns');

const FileBase = { timeSignature: StoredTimeSignatureSchema, name: z.string().min(1), rationale: z.string().min(1) };
const MetreBankFileSchema = z.discriminatedUnion('kind', [
  z.object({ ...FileBase, kind: z.literal('chordTones'), patterns: z.array(ChordTonePatternSchema).min(1) }).strict(),
  z.object({ ...FileBase, kind: z.literal('guitarPicks'), patterns: z.array(GuitarPickPatternSchema).min(1) }).strict(),
  z.object({ ...FileBase, kind: z.literal('guitarStrums'), patterns: z.array(GuitarStrumPatternSchema).min(1) }).strict(),
  z.object({ ...FileBase, kind: z.literal('bassPatterns'), patterns: z.array(BassPatternSchema).min(1) }).strict(),
]);

/** One style file of a metre bank. */
export type MetreBankFile =
  | { readonly style: MetreStyle; readonly timeSignature: TonalMetre; readonly name: string; readonly rationale: string; readonly kind: 'bassPatterns'; readonly patterns: readonly BassPattern[] }
  | ({ readonly style: MetreStyle; readonly timeSignature: TonalMetre; readonly name: string; readonly rationale: string } & AuthoredPatterns);

/** The longest pattern of a metre bank, in bars. */
const MAX_BARS = 4;

/** A bass line's bars in `ts`: up to the bar of its last note's start. */
export function metreBassBars(ts: TimeSignature, pattern: BassPattern): number {
  return Math.floor(Math.max(...pattern.map(([at]) => at)) / beatsPerBar(ts)) + 1;
}

const cache = new Map<string, MetreBankFile>();

/** A style's file in `ts`, validated: the metre it names (the file's and every pattern's) is `ts`, every note inside
 *  its pattern's bars, the bank's kind (bass lines in bass, guitar picks or strums in guitar, chord tones elsewhere),
 *  and a pattern for quiet and for full sections. */
export function metreBankFile(ts: TimeSignature, style: string): MetreBankFile {
  const metre = tonalMetre(ts);
  const slash = style.indexOf('/');
  const bank = style.slice(0, slash) as MetreBank;
  const name = style.slice(slash + 1);
  const styles = METRE_BANK_STYLES[bank]?.[metre] as readonly string[] | undefined;
  if (slash < 0 || styles === undefined || !styles.includes(name)) {
    throw new Error(`accompaniment metre banks: no ${metre} style "${style}" (banks ${METRE_BANKS.join(', ')}; styles "<bank>/<file>")`);
  }
  const file = `${bank}/metre-${metre.replace('/', '-')}/${name}.json`;
  const hit = cache.get(file);
  if (hit) return hit;
  const parsed = MetreBankFileSchema.safeParse(JSON.parse(readFileSync(resolve(DATA_DIR, file), 'utf8')));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`metre bank ${file} is malformed: ${issue?.path.join('.')}: ${issue?.message}`);
  }
  const data = parsed.data;
  if (data.timeSignature !== metre) throw new Error(`metre bank ${file} says it is in ${data.timeSignature}`);
  const wantKind = bank === 'bass' ? ['bassPatterns'] : bank === 'guitar' ? ['guitarPicks', 'guitarStrums'] : ['chordTones'];
  if (!wantKind.includes(data.kind)) throw new Error(`metre bank ${file} holds ${data.kind}; the ${bank} bank holds ${wantKind.join(' or ')}`);
  if (data.kind === 'bassPatterns') {
    data.patterns.forEach((p, i) => {
      if (metreBassBars(metre, p) > MAX_BARS) throw new Error(`metre bank ${file}: pattern ${i} is longer than ${MAX_BARS} bars`);
    });
  } else {
    data.patterns.forEach((p, i) => {
      if (p.timeSignature === undefined || patternMetre(p) !== metre) throw new Error(`metre bank ${file}: pattern ${i} must say timeSignature "${metre}"`);
      if (p.bars > MAX_BARS) throw new Error(`metre bank ${file}: pattern ${i} is longer than ${MAX_BARS} bars`);
    });
    const problem = energyCoverageProblem(data.patterns);
    if (problem) throw new Error(`metre bank ${file}: ${problem}`);
  }
  const out = { ...data, style: `${bank}/${name}` as MetreStyle, timeSignature: metre } as MetreBankFile;
  cache.set(file, out);
  return out;
}

/** Every style file of every bank in `ts`. */
export function metreBankFiles(ts: TimeSignature): MetreBankFile[] {
  const metre = tonalMetre(ts);
  return METRE_BANKS.flatMap((bank) => (METRE_BANK_STYLES[bank][metre] as readonly string[]).map((name) => metreBankFile(metre, `${bank}/${name}`)));
}

/** One style for a `family` lane of the song (no draw when its genre has one). */
export function selectMetreStyle(rng: Rng, family: MetreLaneFamily, genre: string, ts: TimeSignature): MetreBankFile {
  const styles = metreStylesFor(family, genre, ts);
  return metreBankFile(ts, styles.length === 1 ? styles[0]! : rng.pick(styles));
}

/** What a lane's sound asks of its styles (patterns/index.ts knows the lane's sound): a sound the catalogue marks as
 *  fading in slowly takes no style of short notes; a monophonic lead (`leadSynthsAnalog`, forced to a single-note style
 *  in common time too) plays the single-note lead style. */
export interface MetreLane {
  readonly slowAttack: boolean;
  readonly monoLead: boolean;
}

/** The single-note style a monophonic lead synth plays in three-four and six-eight, whatever the genre (common time
 *  forces such a lead to its monophonic rhythmic style the same way). */
export const MONO_LEAD_METRE_STYLE: MetreStyle = 'synths/lead';

/** The children's keys move in every kind and metre (owner 2026-12-19 on a wind-down song: "the notes in all the
 *  instruments are very long, so there's overall no movement in the accompaniment"; 2026-12-20: "Just plain chords is
 *  probably never a great arrangement"; common time: keys.ts): only styles whose every pattern starts a note on every
 *  beat's worth of the bar (3 starts a bar in three-four and six-eight), never a chord held through the bar. */
const CHILDREN = 'children';


/** Whether every bar of every pattern of the style starts at least a bar's beats of notes (a chord counts once). */
export function movingStyle(ts: TimeSignature, style: Exclude<MetreBankFile, { kind: 'bassPatterns' }>): boolean {
  if (style.kind !== 'chordTones') return false;
  const per = beatsPerBar(ts);
  return style.patterns.every((p) => Array.from({ length: p.bars }, (_, b) => new Set(p.notes.filter(([at]) => at >= b * per && at < (b + 1) * per).map(([at]) => at)).size).every((n) => n >= per));
}

/**
 * A pitched lane's section in three-four or six-eight (not the bass: bass.ts): a style of its family's table (the mono
 * lead's own for a monophonic lead) drawn from the lane's `patterns/<family>` stream, its pattern for the section type
 * (by energy) looped over the section, every note on the chord of its pulse. The owner's sound rules of the common-time
 * path apply: a slowly fading-in sound gets no short-note style, a recipe whose guitar only strums gets only strummed
 * styles, a recipe whose guitar is finger-picked only finger-picked styles of the bank (guitarStyleFingerPicked), the children's keys only moving styles (movingStyle); when none of the genre's styles is left, it throws. The common-time styles are never drawn here.
 */
export function generateMetreTonalPattern(ctx: GeneratorContext, segment: Segment, family: Exclude<MetreLaneFamily, 'bass'>, lane: MetreLane): FamilyPattern {
  const ts = ctx.timeSignature;
  if (lane.monoLead && family !== 'synths') throw new Error(`a monophonic lead is a synths lane, not ${family}`);
  if (family === 'orchestral' && ctx.params.genre === 'children') throw new Error("a children's song's Orchestral track answers the singer (answering-lines.ts), it never plays the metre banks");
  const rng = ctx.rng.fork(`patterns/${family}`);
  const files = (lane.monoLead ? [MONO_LEAD_METRE_STYLE] : metreStylesFor(family, ctx.params.genre, ts)).map((s) => metreBankFile(ts, s));
  const choice = ctx.recipe?.guitarPatterns;
  const moving = family === 'keys' && ctx.params.genre === CHILDREN;
  const strummedOnly = family === 'guitar' && choice !== undefined && 'strummed' in choice;
  // A recipe whose guitar is finger-picked (the children's listening and wind-down kinds) plays the metre bank's
  // finger-picked styles, whichever its genre's table lists.
  const pickedOnly = family === 'guitar' && choice !== undefined && 'fingerPicked' in choice;
  const candidates = pickedOnly ? (METRE_BANK_STYLES.guitar[tonalMetre(ts)] as readonly string[]).map((name) => metreBankFile(ts, `guitar/${name}`)) : files;
  const fit = candidates.filter((f): f is Exclude<MetreBankFile, { kind: 'bassPatterns' }> => {
    if (f.kind === 'bassPatterns') throw new Error(`the ${family} lane drew the bass style "${f.style}"`);
    return (!strummedOnly || guitarStyleStrummed(f)) && (!pickedOnly || guitarStyleFingerPicked(f)) && (!lane.slowAttack || !shortNoteStyle(f)) && (!moving || movingStyle(ts, f));
  });
  if (fit.length === 0) {
    const why = [strummedOnly ? "the recipe's guitar only strums" : '', pickedOnly ? "the recipe's guitar is finger-picked" : '', lane.slowAttack ? 'the sound fades in slowly (no short notes)' : '', moving ? "the children's keys move (a note start every beat)" : ''].filter((w) => w !== '').join(' and ');
    throw new Error(`no ${ts} ${family} style of genre "${ctx.params.genre}" suits this lane: ${why} (its styles: ${candidates.map((f) => f.style).join(', ')})`);
  }
  const style = fit.length === 1 ? fit[0]! : rng.pick(fit);
  return emitAuthoredPatterns(rng, segment, style, ts);
}

/** The lane facts of a family generator called on its own (outside generatePatterns, which passes each lane's sound):
 *  no sound is known there, so no slow-attack rule, and not a monophonic lead unless its lowLevel says so. */
export const DIRECT_LANE: MetreLane = { slowAttack: false, monoLead: false };
