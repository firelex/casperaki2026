// Written lyrics: lines of words (from the language model, written by the brain) checked against the melody and
// attached to the vocal notes, one syllable per note (docs/superpowers/specs/2026-11-24-written-lyrics-design.md).
//
// Pronunciations come from casperaki2's CMU-based dictionary (data/lyrics/pronunciations.json.gz, built by
// scripts/build-pronunciations.mjs): per word its ARPAbet phonemes per sung syllable, the vowel carrying its stress
// (1 primary, 2 secondary, 0 none). How the written word is split over those syllables for display is the owner's
// rule in word-split.ts (the dictionary's own written split, "cont-rol", is not used).
//
// Stress follows the old lyric writer exactly (stress.ts): every note has a grade ('+' for a stressed syllable, '-'
// for an unstressed one, '0' either), every syllable a rhythm mark, and no syllable may be sung against its note.
//
// Recorded in the generator block as `params.lyrics` (section name → lines); `writeVocals` attaches them in place of
// the phrase bank.

import { barAndBeat } from '@casperaki/song-schema/pickup';
import { readFileSync } from 'node:fs';
import nlp from 'compromise';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';

import { lyricLines, lyricSlots, rhymeScheme, type LyricLine, type LyricSlot } from './lyric-lines.js';
import { stressFits, UNSTRESSED_SMALL_WORDS, wordRhythm, type Stress } from './stress.js';
import { contractSplit, splitWord, type WordSplit } from './word-split.js';
import { sentenceCase, wordBondRarity, wordLinks } from './word-links.js';
import { consonantsBetween, joinRushCost, MAX_CONSONANTS } from './consonant-joins.js';
import { formatBarBeat } from '@casperaki/music-theory';
import { BarBeatSchema, beatsPerBar, FOUR_FOUR, gradeNoteIn, type TimeSignature } from '@casperaki/song-schema';

import type { VocalBar, VocalNoteEvent, VocalSegment } from './types.js';

export const WRITTEN_LYRICS_PARAM = 'lyrics';
/** Section name (as the generator names it) → its lyric lines, one per lyric line of its melody. */
export const WrittenLyricsSchema = z.record(z.string().min(1), z.array(z.string().min(1)).min(1));
export type WrittenLyrics = z.infer<typeof WrittenLyricsSchema>;

/** Where a section's lyric lines start (beats from the section start of each line's first note, but the first line's),
 *  once a lead note was moved in time (owner 2026-12-12): the lines keep their notes instead of being cut on the bar grid
 *  again, so an upbeat moved earlier stays in the line it opens. */
export const LYRIC_LINE_STARTS_PARAM = 'lyricLineStarts';
export const LyricLineStartsSchema = z.record(z.string().min(1), z.array(z.number().finite()));
export type LyricLineStarts = z.infer<typeof LyricLineStartsSchema>;

/** The recorded lyric line starts in generator params (empty when the key is absent). */
export function lyricLineStartsOf(params: Readonly<Record<string, unknown>> | undefined): LyricLineStarts {
  const raw = params?.[LYRIC_LINE_STARTS_PARAM];
  if (raw === undefined) return {};
  return LyricLineStartsSchema.parse(raw);
}

/** Notes drawn by hand that hold the syllable before them (owner 2026-12-13: drag on empty space in the piano roll draws
 *  a note): section name → their starts (beats from the section start). The words are fitted to the other notes; a
 *  word typed on one of them takes it off the list. */
export const HELD_NOTES_PARAM = 'heldNotes';
export const HeldNotesSchema = z.record(z.string().min(1), z.array(z.number().finite()));
export type HeldNotes = z.infer<typeof HeldNotesSchema>;

/** The held notes in generator params (empty when the key is absent). */
export function heldNotesOf(params: Readonly<Record<string, unknown>> | undefined): HeldNotes {
  const raw = params?.[HELD_NOTES_PARAM];
  if (raw === undefined) return {};
  return HeldNotesSchema.parse(raw);
}

/** The params' inner block without the recorded lyric line starts and held notes of the sections of these types: a
 *  new melody or rhythm cuts its lines afresh, and has no hand-drawn notes. */
export function withoutLineStarts(inner: Readonly<Record<string, unknown>>, types: ReadonlySet<string>, typeOf: (section: string) => string): Record<string, unknown> {
  const keep = <T>(of: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(of).filter(([section]) => !types.has(typeOf(section))));
  const starts = keep(lyricLineStartsOf(inner));
  const held = keep(heldNotesOf(inner));
  const { [LYRIC_LINE_STARTS_PARAM]: _old, [HELD_NOTES_PARAM]: _held, ...rest } = inner;
  return { ...rest, ...(Object.keys(starts).length > 0 ? { [LYRIC_LINE_STARTS_PARAM]: starts } : {}), ...(Object.keys(held).length > 0 ? { [HELD_NOTES_PARAM]: held } : {}) };
}

/** The written lyrics in generator params (empty when the key is absent). */
export function writtenLyricsOf(params: Readonly<Record<string, unknown>> | undefined): WrittenLyrics {
  const raw = params?.[WRITTEN_LYRICS_PARAM];
  if (raw === undefined) return {};
  return WrittenLyricsSchema.parse(raw);
}

// ---- pronunciations ---------------------------------------------------------------------------------------------

interface Pronunciation {
  /** The written word split over its sung syllables ("to", "night"; word-split.ts). */
  readonly syllables: readonly string[];
  /** ARPAbet per syllable, uppercase with stress digits (["T", "AH0"], ["N", "AY1", "T"]). */
  readonly phones: readonly (readonly string[])[];
  /** Stress per syllable: 1 primary, 2 secondary, 0 none. */
  readonly stress: readonly number[];
  /** The old lyric writer's rhythm per syllable ('+' stressed, '-' unstressed, '0' either; stress.ts wordRhythm). */
  readonly rhythm: readonly Stress[];
  /** The written split with where each part's vowel letters are (for sung contractions). */
  readonly split: WordSplit;
  /** The second word of a compound read in its line ("time" in "play time"): its stress is the compound's secondary
   *  one, so it leans neither way (pronounceLine). */
  readonly compoundTail?: true;
}

const DictSchema = z.object({ $schemaVersion: z.literal(1), $source: z.string(), words: z.record(z.string(), z.tuple([z.array(z.string()), z.array(z.string())])) }).strict();

let dict: Map<string, readonly [readonly string[], readonly string[], (readonly string[])?]> | undefined;

/** A word: its written parts, its sung syllables and, when sung-pronunciations.json chose them, the dictionary's own
 *  (whose stress the melody fits). */
function dictionary(): Map<string, readonly [readonly string[], readonly string[], (readonly string[])?]> {
  if (dict) return dict;
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'lyrics', 'pronunciations.json.gz');
  const parsed = DictSchema.parse(JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')));
  dict = new Map(Object.entries(parsed.words));
  // The sung pronunciations chosen over the dictionary's first one ("bass" the instrument, not the fish): the same
  // written parts, one per sung syllable.
  const sungPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'lyrics', 'sung-pronunciations.json');
  const sung = SungPronunciationsSchema.parse(JSON.parse(readFileSync(sungPath, 'utf8')));
  for (const [word, phones] of Object.entries(sung.words)) {
    const entry = dict.get(word);
    if (!entry) throw new Error(`sung-pronunciations.json: "${word}" is not in the dictionary`);
    if (entry[0].length !== phones.length) throw new Error(`sung-pronunciations.json: "${word}" has ${phones.length} sung syllables, the dictionary's written parts ${entry[0].length}`);
    if (phones.some((ph, i) => ph.split(' ').length !== entry[1][i]!.split(' ').length)) throw new Error(`sung-pronunciations.json: "${word}" must keep the dictionary's sounds per syllable, changing only vowels or consonants`);
    dict.set(word, [entry[0], phones, entry[1]]);
  }
  return dict;
}

const SungPronunciationsSchema = z
  .object({ $schemaVersion: z.literal(1), $source: z.string(), words: z.record(z.string(), z.array(z.string().min(1)).min(1)) })
  .strict();

/** Letters with dots between them ("a.m", "p.m.", "u.s.a"): an initialism, sung letter by letter. */
const INITIALISM = /^[a-z](?:\.[a-z])+\.?$/u;

/** An initialism's key ("a.m."), its entry added to the dictionary from the letters' own entries ("a." EY1, "m."
 *  EH1 M): "two a.m." is sung "ay-em", never the word "am" (owner, 2026-11-27). Undefined when it is no initialism
 *  or a letter has no entry. */
function initialismKey(word: string): string | undefined {
  const w = word.toLowerCase().replace(/\.$/u, '');
  if (!INITIALISM.test(w)) return undefined;
  const letters = w.split('.');
  const key = `${letters.join('.')}.`;
  const d = dictionary();
  if (d.has(key)) return key;
  const sounds = letters.map((l) => d.get(`${l}.`)?.[1]);
  if (sounds.some((x) => x === undefined || x.length !== 1)) return undefined;
  d.set(key, [letters.map((l) => `${l}.`), sounds.map((x) => x![0]!)]);
  return key;
}

/** The word as the dictionary spells it, or undefined when it is not there. */
function dictionaryKey(word: string): string | undefined {
  const initialism = initialismKey(word);
  if (initialism) return initialism;
  const w = word.toLowerCase().replace(/[‘’`]/gu, "'").replace(/[^a-z']/gu, '');
  const d = dictionary();
  for (const k of [w, w.replace(/^'+|'+$/gu, ''), w.replace(/'+$/u, '')]) if (k && d.has(k)) return k;
  return shortSpellings().get(w);
}

let shortSpelled: Map<string, string> | undefined;
/** The words sung short as their notes spell them ("every" sung e-vry reads back from its notes as "evry"), each to
 *  its dictionary word, so a section's words read off its notes are known words again (owner 2026-12-12, If I was
 *  boss: "I Told Evry Person" stopped every new rhythm for the verse). Not for spellings that are words themselves. */
function shortSpellings(): ReadonlyMap<string, string> {
  if (shortSpelled) return shortSpelled;
  const d = dictionary();
  shortSpelled = new Map();
  for (const key of [...MERGE_LAST, ...DROP_INNER]) {
    if (!d.has(key)) throw new Error(`written lyrics: the short-form word "${key}" is not in the dictionary`);
    const short = shortForm(key, fullPronunciation(key));
    const spelled = short?.syllables.join('').toLowerCase();
    if (spelled && !d.has(spelled)) shortSpelled.set(spelled, key);
  }
  return shortSpelled;
}

/** The pronunciation built from the word's sung syllables and its written split (an error when the word cannot be
 *  split over them: word-split.ts splits every word of the dictionary, so that would be a bug there). */
function pronunciation(key: string, phones: readonly (readonly string[])[], split: WordSplit | undefined, stressPhones = phones): Pronunciation {
  if (!split) throw new Error(`written lyrics: "${key}" cannot be split over its ${phones.length} sung syllables (word-split.ts)`);
  if (split.parts.length !== phones.length) throw new Error(`written lyrics: "${key}" split into ${split.parts.length} parts for ${phones.length} sung syllables`);
  // An unstressed "uh" written with an i is sung as the i in "sit" (owner 2026-12-05: "practicing" sung "prac-tuh-sing";
  // "like in sit"): prac-ti-cing, prom-i-sing, en-gine.
  const weak = phones.map((p, i) => {
    const v = split.vowels[i];
    const letters = v ? split.parts[i]!.slice(v.from, v.to + 1) : '';
    return letters === 'i' && p.includes('AH0') ? p.map((x) => (x === 'AH0' ? 'IH0' : x)) : p;
  });
  // An unstressed "er" before a syllable that starts with a vowel is sung "uh", its r starting that syllable (owner
  // 2026-12-06: "around", in the dictionary ER0 | AW1 N D, was sung "ar-around"): a-round, ca-reer, ev-e-ry.
  const sung = weak.map((p, i) => {
    const next = weak[i + 1];
    const before = weak[i - 1];
    const out = [...p];
    if (before && before.at(-1) === 'ER0' && isVowel(p[0]!)) out.unshift('R');
    if (next && p.at(-1) === 'ER0' && isVowel(next[0]!)) out[out.length - 1] = 'AH0';
    return out;
  });
  // The rhythm the melody fits is the dictionary's stress, even where the sung sounds differ (sung-pronunciations.json).
  const stress = stressPhones.map(stressOf);
  return { syllables: split.parts, phones: sung, stress, rhythm: wordRhythm(key, stress), split };
}

export function pronounce(word: string): Pronunciation | undefined {
  const key = dictionaryKey(word);
  if (!key) return undefined;
  const full = fullPronunciation(key);
  if (!ALWAYS_SHORT.has(key)) return full;
  const short = shortForm(key, full);
  if (!short) throw new Error(`written lyrics: "${key}" is always sung short but has no short form`);
  return short;
}

/** The dictionary's own pronunciation of a word it has (`key`), before any always-short rule. */
function fullPronunciation(key: string): Pronunciation {
  const [written, phonemeSyllables, dictionarySyllables] = dictionary().get(key)!;
  const phones = phonemeSyllables.map((s) => s.split(' '));
  const stressPhones = (dictionarySyllables ?? phonemeSyllables).map((s) => s.split(' '));
  // An initialism is written letter by letter ("a.", "m."), a vowel letter's span its letter.
  if (INITIALISM.test(key.replace(/\.$/u, ''))) {
    return pronunciation(key, phones, { parts: written, vowels: written.map((part) => (/^[aeiouy]/u.test(part) ? { from: 0, to: 0 } : null)) }, stressPhones);
  }
  return pronunciation(key, phones, splitWord(key, phones), stressPhones);
}

const StressShiftsSchema = z
  .object({ $schemaVersion: z.literal(1), $source: z.string(), words: z.record(z.string(), z.object({ early: z.array(z.string()).min(2), late: z.array(z.string()).min(2) }).strict()) })
  .strict();
let shifts: ReadonlyMap<string, { readonly early: readonly string[]; readonly late: readonly string[] }> | undefined;

/** Noun/verb stress-shift words with both their pronunciations (data/lyrics/stress-shifts.json, from the official CMU
 *  dictionary by scripts/build-stress-shifts.mjs). */
function stressShifts(): ReadonlyMap<string, { readonly early: readonly string[]; readonly late: readonly string[] }> {
  if (shifts) return shifts;
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'lyrics', 'stress-shifts.json');
  shifts = new Map(Object.entries(StressShiftsSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).words));
  return shifts;
}

const HeteronymsSchema = z
  .object({ $schemaVersion: z.literal(1), $source: z.string(), words: z.record(z.string(), z.object({ verb: z.array(z.string()).min(1), other: z.array(z.string()).min(1) }).strict()) })
  .strict();
let heteronyms: ReadonlyMap<string, { readonly verb: readonly string[]; readonly other: readonly string[] }> | undefined;

/** Words spelled alike but said one way as a verb and another otherwise ("I live" / "a live show"; data/lyrics/
 *  heteronyms.json). */
function heteronymTable(): ReadonlyMap<string, { readonly verb: readonly string[]; readonly other: readonly string[] }> {
  if (heteronyms) return heteronyms;
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'lyrics', 'heteronyms.json');
  heteronyms = new Map(Object.entries(HeteronymsSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).words));
  return heteronyms;
}

/** After a form of "go" a word is the show, not the verb ("we go live"), whatever the tagger reads. */
const AFTER_GO = new Set(['go', 'goes', 'going', 'gone', 'went']);
const NUMBERS = new Set(['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'hundred', 'thousand', 'million', 'many', 'few', 'all', 'both']);

const plain = (w: string) => w.toLowerCase().replace(/[‘’`]/gu, "'").replace(/[^a-z']/gu, '');

/**
 * The pronunciations of a line's words (wordsOf order; undefined for a word the dictionary does not know), read as a
 * sentence (owner, 2026-11-27: "full of perfect" was sung per-FECT): a noun/verb stress-shift word sung as a verb takes
 * its late stress ("I'll per-FECT it", "re-CORD the song"), as anything else its early one ("PER-fect", "a RE-cord").
 * The part of speech comes from compromise, a part-of-speech tagger for English.
 */
export function pronounceLine(text: string): (Pronunciation | undefined)[] {
  return withCompounds(text, wordsInLine(text));
}

/**
 * Second words of English compounds ("play time", "coffee cup", "bus stop"): after a noun they make a compound, which is
 * stressed on its first word (owner 2026-12-12, If I was boss: "We'll move play time up" sang "play", and before it
 * "snack", on a weak note). COMPOUND_ENDINGS are nouns hardly ever sung as verbs; COMPOUND_ENDINGS_IF_NOUN are often
 * verbs too ("your phone light up", "my heart breaks"), so they count only where compromise tags them as nouns. Two words
 * the dictionary has as one ("school bus" as "schoolbus", stressed 1 2) are a compound too, whatever the second word.
 */
export const COMPOUND_ENDINGS: ReadonlySet<string> = new Set([
  'time', 'times', 'cup', 'cups', 'room', 'rooms', 'day', 'days', 'night', 'nights', 'cake', 'cakes', 'car', 'cars',
  'bus', 'road', 'street', 'town', 'girl', 'girls', 'boy', 'boys', 'man', 'friend', 'friends', 'song', 'songs', 'shoes',
  'phone', 'bag', 'bags', 'book', 'books', 'house', 'school', 'chair', 'yard', 'game', 'games',
]);
export const COMPOUND_ENDINGS_IF_NOUN: ReadonlySet<string> = new Set([
  'break', 'breaks', 'ball', 'balls', 'shop', 'shops', 'stop', 'light', 'lights', 'line', 'lines', 'show', 'ride',
  'train', 'park', 'call', 'floor', 'bed', 'door', 'club', 'team', 'box', 'dress', 'land', 'field', 'store', 'trip',
  'job', 'card', 'cards',
]);

/** The line's pronunciations with its compounds read: a noun (as compromise tags it in the line) followed by a
 *  compound ending, or two words the dictionary has as one stressed 1 2. The first word, of one syllable, is
 *  stressed ('+'); one of more keeps its own stress. The second is marked compoundTail. */
function withCompounds(text: string, read: (Pronunciation | undefined)[]): (Pronunciation | undefined)[] {
  const words = wordsOf(text).map(plain);
  const pairs = words.flatMap((w, i) => {
    const next = words[i + 1];
    if (next === undefined || !read[i] || !read[i + 1] || read[i + 1]!.phones.length !== 1 || UNSTRESSED_SMALL_WORDS.has(w)) return [];
    // A word sung straight after itself is a chant ("la la la light", "na na night"; the tagger calls "la" a noun):
    // it starts no compound.
    if (words[i - 1] === w) return [];
    if (COMPOUND_ENDINGS.has(next) || COMPOUND_ENDINGS_IF_NOUN.has(next)) return [i];
    const joined = read[i]!.phones.length === 1 ? pronounce(w + next) : undefined;
    return joined && joined.stress.join('') === '12' ? [i] : [];
  });
  if (pairs.length === 0) return read;
  // The first word must be a noun in this line ("good time", "spend time", "one more time" are no compounds).
  const tagged = (nlp(sentenceCase(text)).terms().json() as { terms: { text: string; tags: string[] }[] }[]).map((t) => ({ word: plain(t.terms[0]!.text), tags: t.terms[0]!.tags }));
  const tagsAt = (i: number) => {
    const k = words.slice(0, i).filter((w) => w === words[i]).length;
    const term = tagged.filter((t) => t.word === words[i])[k];
    if (!term) throw new Error(`written lyrics: the tagger lost "${words[i]}" in "${text}"`);
    return term.tags;
  };
  const isNoun = (tags: readonly string[]) => tags.includes('Noun') && !['Pronoun', 'Possessive', 'Adjective', 'Value', 'Determiner'].some((t) => tags.includes(t));
  const out = [...read];
  for (const i of pairs) {
    if (!isNoun(tagsAt(i))) continue;
    if (COMPOUND_ENDINGS_IF_NOUN.has(words[i + 1]!) && !isNoun(tagsAt(i + 1))) continue;
    const first = out[i]!;
    if (first.phones.length === 1) out[i] = { ...first, rhythm: ['+'] };
    out[i + 1] = { ...out[i + 1]!, compoundTail: true };
  }
  return out;
}

/** The line's pronunciations, its stress-shift words read as the sentence has them (pronounceLine). */
function wordsInLine(text: string): (Pronunciation | undefined)[] {
  const words = wordsOf(text);
  const table = stressShifts();
  const twoWays = heteronymTable();
  if (!words.some((w) => table.has(plain(w)) || twoWays.has(plain(w)))) return words.map((w) => pronounce(w));
  const terms = nlp(text).terms().json() as { terms: { text: string; tags: string[] }[] }[];
  const tagged = terms.map((t) => ({ word: plain(t.terms[0]!.text), verb: t.terms[0]!.tags.includes('Verb') }));
  const seen = new Map<string, number>();
  return words.map((w, i) => {
    const key = plain(w);
    const forms = table.get(key);
    const said = twoWays.get(key);
    if (!forms && !said) return pronounce(w);
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    const term = tagged.filter((t) => t.word === key)[k];
    if (!term) throw new Error(`written lyrics: the tagger lost "${w}" in "${text}"`);
    if (said) {
      const before = i > 0 ? plain(words[i - 1]!) : undefined;
      // A verb form in "-s" ("lives", "tears") never follows a number or another verb: there it is the plural noun
      // ("nine lives", "saving lives"), which the tagger misreads.
      const nounPlace = key.endsWith('s') && before !== undefined && (NUMBERS.has(before) || tagged.find((t) => t.word === before)?.verb === true);
      const verb = term.verb && !(before !== undefined && AFTER_GO.has(before)) && !nounPlace;
      const phones = (verb ? said.verb : said.other).map((x) => x.split(' '));
      return pronunciation(key, phones, splitWord(key, phones));
    }
    const phones = (term.verb ? forms!.late : forms!.early).map((x) => x.split(' '));
    return pronunciation(key, phones, splitWord(key, phones));
  });
}

/** The words of a line of text: split at spaces and dashes, punctuation dropped (apostrophes kept). */
export function wordsOf(text: string): string[] {
  return text
    .replace(/[‘’`]/gu, "'")
    .split(/[\s\-–—/]+/u)
    .map((w) => w.replace(/^[^A-Za-z']+|[^A-Za-z']+$/gu, ''))
    .filter((w) => /[A-Za-z]/u.test(w));
}

// ---- checking a line against its notes --------------------------------------------------------------------------

export interface SungSyllable {
  /** Display form: the word's first syllable capitalised, "-" on a non-final syllable ("To-", "night"). */
  readonly fullWord: string;
  /** Lowercase ARPAbet ("n", "ay1", "t"). */
  readonly vocaloidPhonemes: readonly string[];
}

interface ParsedWord {
  readonly word: string;
  /** The word as the dictionary spells it. */
  readonly key: string;
  readonly p: Pronunciation;
  /** The word as it is often sung, one syllable shorter ("ev'ry", "fire" in one), when it has such a form. */
  readonly short?: Pronunciation;
  /** An always-short word's full dictionary form ("e-ve-ry"): what a lyrics-first rhythm cut before the rule
   *  (2026-12-10) gave its notes. */
  readonly cutFull?: Pronunciation;
}

// ---- sung contractions ------------------------------------------------------------------------------------------
//
// Words singers often sing one syllable shorter. MERGE_LAST: the last syllable runs into the one before ("fi-re" →
// "fire", "be-ing" → "being" in one). DROP_INNER: the first unstressed inner syllable loses its vowel ("e-ve-ry" →
// "ev-ry", "fa-mi-ly" → "fam-ly").
const MERGE_LAST = new Set(['fire', 'fires', 'desire', 'higher', 'liar', 'hour', 'hours', 'our', 'flower', 'flowers', 'power', 'powers', 'tower', 'shower', 'tired', 'being', 'prayer', 'player', 'layer', 'quiet', 'diamond', 'diamonds', 'violet', 'science', 'lion']);
const DROP_INNER = new Set(['every', 'everything', 'everyone', 'everybody', 'everywhere', 'everyday', 'different', 'difference', 'family', 'families', 'memory', 'memories', 'favorite', 'history', 'mystery', 'chocolate', 'evening', 'camera', 'natural', 'general', 'several', 'interest', 'interesting', 'separate', 'temperature', 'comfortable', 'average', 'beautiful', 'heaven', 'heavenly', 'easily', 'restaurant', 'vegetable', 'traveling', 'wandering', 'wondering', 'whispering', 'listening', 'opening', 'shimmering', 'glittering', 'flickering', 'trembling']);

/** Words only ever sung short, whatever the notes (owner 2026-12-10: "nobody says e-ve-ry"): "ev-ry" (the dictionary's
 *  compounds are short already: ev-ry-thing, ev-ry-bo-dy).
 *  Their short form is their pronunciation, so a lyrics-first rhythm gives them one note fewer. */
const ALWAYS_SHORT = new Set(['every']);

function isVowel(ph: string): boolean {
  return /\d$/u.test(ph);
}
function stressOf(ps: readonly string[]): number {
  return Number(ps.find(isVowel)!.slice(-1));
}
/** A vowel losing its syllable: ER becomes the consonant R, any other vowel goes. */
const unvowel = (ps: readonly string[]) => ps.flatMap((x) => (isVowel(x) ? (x.startsWith('ER') ? ['R'] : []) : [x]));

function shortForm(key: string, p: Pronunciation): Pronunciation | undefined {
  const n = p.syllables.length;
  if (n < 2) return undefined;
  // The written parts lose the same syllable: "fi-re" → "fire", "e-ve-ry" → "e-vry" (the dropped vowel letter goes).
  if (MERGE_LAST.has(key)) {
    const phones = [...p.phones.slice(0, n - 2), [...p.phones[n - 2]!, ...unvowel(p.phones[n - 1]!)]];
    return pronunciation(key, phones, contractSplit(p.split, { kind: 'merge-last' }));
  }
  if (DROP_INNER.has(key)) {
    const i = p.stress.findIndex((st, j) => st === 0 && j > 0 && j < n - 1);
    if (i < 0) return undefined;
    const phones = p.phones.flatMap((ps, j) => (j === i ? [] : j === i + 1 ? [[...unvowel(p.phones[i]!), ...ps]] : [ps]));
    return pronunciation(key, phones, contractSplit(p.split, { kind: 'drop', index: i }));
  }
  return undefined;
}

/** The line's words with their pronunciations, or the words the dictionary does not know. */
function parseLine(text: string): { words: ParsedWord[]; unknown: string[] } {
  const words: ParsedWord[] = [];
  const unknown: string[] = [];
  const read = pronounceLine(text);
  for (const [i, word] of wordsOf(text).entries()) {
    const p = read[i];
    if (!p) {
      unknown.push(word);
      continue;
    }
    const key = dictionaryKey(word)!;
    // An always-short word is already short (pronounce): it has no shorter form.
    const always = ALWAYS_SHORT.has(key);
    const short = always ? undefined : shortForm(key, p);
    words.push({ word, key, p, ...(short ? { short } : {}), ...(always ? { cutFull: fullPronunciation(key) } : {}) });
  }
  return { words, unknown };
}

const titleCase = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** The line's pronunciations with the first `shorten` words that have a sung short form using it. */
function variant(words: readonly ParsedWord[], shorten: number): SungWord[] {
  let left = shorten;
  return words.map((w) => {
    if (left > 0 && w.short) {
      left--;
      return { word: w.word, p: w.short };
    }
    return { word: w.word, p: w.p };
  });
}

/** A word as the line sings it: its full or its short pronunciation. */
interface SungWord {
  readonly word: string;
  readonly p: Pronunciation;
}

function syllablesOf(words: readonly { p: Pronunciation }[]): SungSyllable[] {
  return words.flatMap(({ p }) =>
    p.syllables.map((s, i) => ({
      fullWord: `${i === 0 ? titleCase(s) : s}${i < p.syllables.length - 1 ? '-' : ''}`,
      vocaloidPhonemes: p.phones[i]!.map((x) => x.toLowerCase()),
    })),
  );
}

/** The syllables of these lines for `notes` notes sung one syllable each in order (a played melody, which has no
 *  lines of its own: edits/played-melody.ts): the words as a line check reads them (the sentence's stresses, the
 *  always-short forms such as "ev-ry"), with as many sung short forms as fit the notes best, by the same cost as a line
 *  fitted to its notes (planLine: half a point per short form, a point per spare note, one and a half per syllable too
 *  many). An error naming the words the dictionary does not know. */
export function syllablesForNotes(lines: readonly string[], notes: number): SungSyllable[] {
  const words: ParsedWord[] = [];
  const unknown: string[] = [];
  for (const line of lines) {
    const parsed = parseLine(line);
    words.push(...parsed.words);
    unknown.push(...parsed.unknown);
  }
  if (unknown.length > 0) throw new Error(`words not in the pronunciation dictionary: ${unknown.join(', ')}`);
  const shortenable = words.filter((w) => w.short).length;
  let best: { syllables: SungSyllable[]; cost: number } | undefined;
  for (let k = 0; k <= shortenable; k++) {
    const syllables = syllablesOf(variant(words, k));
    const diff = syllables.length - notes;
    const cost = k * 0.5 + Math.abs(diff) * (diff > 0 ? 1.5 : 1);
    if (!best || cost < best.cost) best = { syllables, cost };
  }
  return best!.syllables;
}

/**
 * The syllables typed note by note (the piano roll: "Hel-" "lo", "-" for a held note) with the phonemes each note sings:
 * each word's notes split it the way the written-lyrics path would for that many notes (syllablesForNotes); a held note
 * carries on the syllable before it. The display text stays as typed. A problem (in plain words) when a word does not
 * split over its notes or a held note has nothing to hold; unknown words are the caller's to refuse first.
 */
export function typedSyllables(typed: readonly string[]): { readonly syllables: SungSyllable[] } | { readonly problem: string } {
  const out: SungSyllable[] = [];
  let group: { at: number; text: string }[] = [];
  const close = (): string | undefined => {
    if (group.length === 0) return undefined;
    const word = group.map((g) => g.text.replace(/-$/u, '')).join('').toLowerCase();
    const syls = syllablesForNotes([word], group.length);
    if (syls.length !== group.length) return `"${word}" has ${syls.length} syllable${syls.length === 1 ? '' : 's'} but is sung on ${group.length} note${group.length === 1 ? '' : 's'}: split it with "-" over ${syls.length} note${syls.length === 1 ? '' : 's'}.`;
    group.forEach((g, i) => (out[g.at] = { fullWord: g.text, vocaloidPhonemes: syls[i]!.vocaloidPhonemes }));
    group = [];
    return undefined;
  };
  for (const [i, raw] of typed.entries()) {
    const text = raw.trim();
    if (text === HELD_SYLLABLE) {
      const problem = close();
      if (problem) return { problem };
      const before = out[i - 1];
      if (!before) return { problem: `Note ${i + 1} is held ("-") but has no syllable before it to hold.` };
      out[i] = { fullWord: HELD_SYLLABLE, vocaloidPhonemes: before.vocaloidPhonemes };
      continue;
    }
    group.push({ at: i, text });
    if (!text.endsWith('-')) {
      const problem = close();
      if (problem) return { problem };
    }
  }
  const problem = close();
  if (problem) return { problem };
  return { syllables: out };
}

/** The words split into their syllables as the dictionary has them ("sun·rise on my street"). */
const spelled = (words: readonly { p: Pronunciation }[]) => words.map(({ p }) => p.syllables.join('·')).join(' ');

// ---- fitting a line to its notes --------------------------------------------------------------------------------
//
// A line may have a few syllables fewer than notes: spare notes hold the syllable before them (a slur, one syllable
// over two notes). Only a note that follows the one before it without a gap can be held; weak and short notes are
// held first, later in the line before earlier. A line may also have a syllable or two more than notes: the longest
// notes (a beat or more) are split in two halves at the same pitch, later notes first.

const EPS = 1e-6;
const MAX_HELD = 3;
const MAX_SPLIT = 2;

function holdable(slots: LyricLine): number[] {
  const out: { i: number; score: number }[] = [];
  for (let i = 1; i < slots.length; i++) {
    const prev = slots[i - 1]!;
    if (slots[i]!.start - (prev.start + prev.duration) > EPS) continue;
    // Notes off the beat and short are held first (the order the plan tries; a plan that sings a word against its
    // stress is then replaced by another hold if one avoids it: planLine).
    const s = slots[i]!;
    const accented = Math.abs(s.beat - Math.round(s.beat)) < EPS || s.duration >= 1 - EPS;
    out.push({ i, score: (accented ? 0 : 2) + (s.duration <= 0.5 + EPS ? 1 : 0) + i / slots.length });
  }
  return out.sort((a, b) => b.score - a.score).map((h) => h.i);
}

function splittable(slots: LyricLine): number[] {
  return slots
    .map((s, i) => ({ i, d: s.duration }))
    .filter((x) => x.d >= 1 - EPS)
    .sort((a, b) => b.d - a.d || b.i - a.i)
    .map((x) => x.i);
}

/** The notes that sing a new syllable (after holds and splits), in order. */
interface SungNote {
  readonly start: number;
  readonly duration: number;
  /** Index of the line slot it comes from. */
  readonly slot: number;
}

interface LinePlan {
  readonly words: SungWord[];
  readonly syllables: SungSyllable[];
  readonly held: ReadonlySet<number>;
  readonly split: ReadonlySet<number>;
}

const maxHeld = (slots: LyricLine) => Math.min(holdable(slots).length, Math.floor(slots.length / 4), MAX_HELD);
const maxSplit = (slots: LyricLine) => Math.min(splittable(slots).length, slots.length >= 8 ? MAX_SPLIT : 1);

/** All ways to choose `size` of the items, in order of preference (the earliest items first). */
function choices(items: readonly number[], size: number): number[][] {
  if (size === 0) return [[]];
  const out: number[][] = [];
  items.forEach((x, i) => {
    for (const rest of choices(items.slice(i + 1), size - 1)) out.push([x, ...rest]);
  });
  return out;
}

/** Whether the plan sings every word with its stress and every held note on a word's end. */
const planIsClean = (plan: LinePlan, slots: LyricLine) => stressClashes(plan.words, sungGrades(slots, plan)).length === 0 && heldNoteCuts(plan, slots).length === 0;

/** How the words fit the notes: exactly, else with sung short forms, else holding or splitting notes (fewest changes
 *  first); undefined when they cannot fit. When the plan found that way sings a word against its stress or cuts a word
 *  on a held note, the other holds and splits of the same size are tried, and the cheapest one that does neither is
 *  taken instead (the check then reports the first plan's faults when there is none). */
function planLine(words: readonly ParsedWord[], slots: LyricLine): LinePlan | undefined {
  const shortenable = words.filter((w) => w.short).length;
  const candidates: { plan: LinePlan; cost: number; first: boolean }[] = [];
  for (let k = 0; k <= shortenable; k++) {
    const v = variant(words, k);
    const syllables = syllablesOf(v);
    const diff = syllables.length - slots.length;
    const cost = k * 0.5 + Math.abs(diff) * (diff > 0 ? 1.5 : 1);
    if (diff === 0) candidates.push({ plan: { words: v, syllables, held: new Set(), split: new Set() }, cost, first: true });
    else if (diff < 0 && -diff <= maxHeld(slots)) {
      choices(holdable(slots), -diff).forEach((c, i) => candidates.push({ plan: { words: v, syllables, held: new Set(c), split: new Set() }, cost, first: i === 0 }));
    } else if (diff > 0 && diff <= maxSplit(slots)) {
      choices(splittable(slots), diff).forEach((c, i) => candidates.push({ plan: { words: v, syllables, held: new Set(), split: new Set(c) }, cost, first: i === 0 }));
    }
  }
  let best: { plan: LinePlan; cost: number } | undefined;
  for (const c of candidates) if (c.first && (!best || c.cost < best.cost)) best = c;
  if (!best || planIsClean(best.plan, slots)) return best?.plan;
  let clean: { plan: LinePlan; cost: number } | undefined;
  for (const c of candidates) if ((!clean || c.cost < clean.cost) && planIsClean(c.plan, slots)) clean = c;
  return (clean ?? best).plan;
}

/** The line sung as written (lyrics first: the rhythm was cut to these words, one note per syllable in the
 *  dictionary's full form): no word shortened, no note held or split; undefined when the counts differ. */
function planAsWritten(words: readonly ParsedWord[], slots: LyricLine): LinePlan | undefined {
  const v = variant(words, 0);
  const syllables = syllablesOf(v);
  if (syllables.length === slots.length) return { words: v, syllables, held: new Set(), split: new Set() };
  // A rhythm cut before the always-short rule (2026-12-10) has a note for every syllable of the full form ("e-ve-ry"):
  // the song keeps what it was cut for.
  if (!words.some((w) => w.cutFull)) return undefined;
  const cut = words.map((w) => ({ word: w.word, p: w.cutFull ?? w.p }));
  const cutSyllables = syllablesOf(cut);
  return cutSyllables.length === slots.length ? { words: cut, syllables: cutSyllables, held: new Set(), split: new Set() } : undefined;
}

/** The plan for a line: as written (lyrics first), or the old planner's (words fitted to a melody). Notes marked held
 *  (drawn by hand: HELD_NOTES_PARAM) hold the syllable before them, the words fitted to the other notes; a line whose
 *  first note is marked does not fit (there is no syllable before it to hold). */
function planFor(words: readonly ParsedWord[], slots: LyricLine, asWritten: boolean): LinePlan | undefined {
  const forced = slots.flatMap((s, i) => (s.held ? [i] : []));
  if (forced.length === 0) return asWritten ? planAsWritten(words, slots) : planLine(words, slots);
  if (forced[0] === 0) return undefined;
  const rest = slots.flatMap((s, i) => (s.held ? [] : [i]));
  const sub = rest.map((i) => slots[i]!);
  const plan = asWritten ? planAsWritten(words, sub) : planLine(words, sub);
  if (!plan) return undefined;
  const back = (ix: ReadonlySet<number>) => new Set([...ix].map((k) => rest[k]!));
  return { ...plan, held: new Set([...back(plan.held), ...forced]), split: back(plan.split) };
}

function sungNotes(slots: LyricLine, plan: LinePlan): SungNote[] {
  const out: SungNote[] = [];
  slots.forEach((s, i) => {
    if (plan.held.has(i)) return;
    if (plan.split.has(i)) {
      const half = s.duration / 2;
      out.push({ start: s.start, duration: half, slot: i }, { start: s.start + half, duration: half, slot: i });
    } else out.push({ start: s.start, duration: s.duration, slot: i });
  });
  return out;
}

/**
 * The old grade of each sung syllable's note: the old rules (stress.ts gradeNote; in three-four and six-eight
 * gradeNoteIn, in the slots' metre) applied to the line's notes as they
 * are sung and stored, each note's place in its bar and the lengths of the notes next to it in the same bar (at the
 * line's ends, the bar's notes outside the line, as written). Sung as written (as many syllables as notes), these are
 * the notes' own grades. A split note is two notes of half its length, so both halves and their neighbours are graded
 * as such. A held note sings no syllable of its own but stays a note of the bar (it carries the syllable before it
 * on, at its own pitch), so it still counts as a neighbour. Each syllable gets the grade of the note it starts on.
 * This is what an old-rules reading of the stored notes sees (apps/brain/scripts/score-lyric-stress.ts).
 */
function sungGrades(slots: LyricLine, plan: LinePlan): Stress[] {
  const notes: { bar: number; beat: number; duration: number; sings: boolean }[] = [];
  slots.forEach((s, i) => {
    if (plan.split.has(i)) {
      const half = s.duration / 2;
      notes.push({ bar: s.barIndex, beat: s.beat, duration: half, sings: true }, { bar: s.barIndex, beat: s.beat + half, duration: half, sings: true });
    } else notes.push({ bar: s.barIndex, beat: s.beat, duration: s.duration, sings: !plan.held.has(i) });
  });
  const first = slots[0]!;
  const last = slots.at(-1)!;
  const grades: Stress[] = [];
  notes.forEach((n, k) => {
    if (!n.sings) return;
    const before = notes[k - 1];
    const after = notes[k + 1];
    const prev = k === 0 ? first.prevInBar : before!.bar === n.bar ? before!.duration : undefined;
    const next = k === notes.length - 1 ? last.nextInBar : after!.bar === n.bar ? after!.duration : undefined;
    grades.push(gradeNoteIn(first.timeSignature, n.beat, n.duration, prev, next));
  });
  return grades;
}

const NOTE_NAMES: Readonly<Record<Stress, string>> = { '+': 'a strong note', '-': 'a weak note', '0': 'a free note' };

/** Every syllable sung against its stress (the old rule: a stressed syllable on a weak note, or an unstressed one,
 *  small words included, on a strong note), each in plain English. */
function stressClashes(words: readonly SungWord[], grades: readonly Stress[]): string[] {
  const clashes: string[] = [];
  let at = 0;
  for (const { word, p } of words) {
    p.rhythm.forEach((r, i) => {
      const g = grades[at + i]!;
      if (stressFits(g, r)) return;
      if (p.syllables.length === 1 && r === '+') clashes.push(`"${word}" is stressed (it starts a compound such as "play time") but falls on ${NOTE_NAMES[g]}`);
      else if (p.syllables.length === 1) clashes.push(`"${word}" is a small unstressed word but falls on ${NOTE_NAMES[g]}`);
      else {
        const what = r === '+' ? 'stressed' : 'unstressed';
        clashes.push(`"${p.syllables.join('·')}": its ${what} syllable "${p.syllables[i]}" falls on ${NOTE_NAMES[g]}`);
      }
    });
    at += p.syllables.length;
  }
  return clashes;
}

/** A note this long (beats) or longer is held: the syllable it ends on must end its word. */
export const HOLD_BEATS = 2;

/** Words cut across a held note: the last syllable sung on (or carried over) a held note is not the end of its word,
 *  so the singer would stop mid-word ("sun-rise" with "sun" held). Each as the word with "·" between its syllables. */
function heldNoteCuts(plan: LinePlan, slots: LyricLine): string[] {
  const sung = sungNotes(slots, plan);
  // Which word each sung syllable belongs to.
  const wordOf: number[] = plan.words.flatMap(({ p }, w) => p.syllables.map(() => w));
  const cuts: string[] = [];
  slots.forEach((s, i) => {
    if (s.duration < HOLD_BEATS - EPS) return;
    // The last syllable on this note: its own (the second half's, if split), or the one it carries on when held.
    let k = -1;
    sung.forEach((n, j) => {
      if (n.slot <= i) k = j;
    });
    if (k < 0) return;
    if (plan.syllables[k]!.fullWord.endsWith('-')) {
      const w = plan.words[wordOf[k]!]!;
      cuts.push(`"${w.p.syllables.join('·')}" (held on "${w.p.syllables[k - wordOf.indexOf(wordOf[k]!)]}")`);
    }
  });
  return cuts;
}

// ---- rhyme ------------------------------------------------------------------------------------------------------

/** Vowels a pop rhyme treats as one: "on" / "gone" (AA, AO); before R, "near" / "here", "sure" / "pure",
 *  "there" / "chair". */
function normalVowel(v: string, next: string | undefined): string {
  if (v === 'AO') return 'AA';
  if (next === 'R') return ({ IH: 'IY', UH: 'UW', EY: 'EH' } as Record<string, string>)[v] ?? v;
  return v;
}

/** The rhyming part of a word: its vowels from the last stressed one on, and all its sounds from there. */
function rhymeKey(p: Pronunciation): { vowels: string; tail: string } {
  const flat = p.phones.flat();
  let from = -1;
  for (let i = flat.length - 1; i >= 0 && from < 0; i--) if (/[12]$/u.test(flat[i]!)) from = i;
  for (let i = flat.length - 1; i >= 0 && from < 0; i--) if (isVowel(flat[i]!)) from = i;
  const part = flat.slice(from);
  const norm = part.map((x, i) => (isVowel(x) ? normalVowel(x.replace(/\d$/u, ''), part[i + 1]) : x));
  const vowels = part.flatMap((x, i) => (isVowel(x) ? [norm[i]!] : [])).join(' ');
  return { vowels, tail: norm.join(' ') };
}

/** Pop-song rhyme: the same vowel sounds from the last stressed one on, whatever the consonants ("time" / "mind",
 *  "now" / "out", "fire" / "higher"); never the same word. */
export function wordsRhyme(a: string, b: string): boolean {
  const ka = dictionaryKey(a);
  const kb = dictionaryKey(b);
  if (!ka || !kb || ka === kb) return false;
  const ra = rhymeKey(pronounce(a)!);
  const rb = rhymeKey(pronounce(b)!);
  return ra.tail === rb.tail || ra.vowels === rb.vowels;
}

// ---- checking -----------------------------------------------------------------------------------------------------

export interface LineProblem {
  /** 0-based line index in the section. */
  readonly line: number;
  readonly message: string;
}

/** The words of a line sung against their stress on these notes (plain English, one entry per syllable), or
 *  undefined when the line does not fit the notes at all (unknown words or the syllable count). */
export function lineStressClashes(text: string, slots: LyricLine): string[] | undefined {
  const { words, unknown } = parseLine(text);
  if (unknown.length > 0) return undefined;
  const plan = planLine(words, slots);
  return plan ? stressClashes(plan.words, sungGrades(slots, plan)) : undefined;
}

/** How much rarer (joinRushCost) a note sung straight into the next must be, for the consonants between their vowels
 *  at the song's tempo, before the lyric check names it: twice as rare as for notes in general. */
export const JOIN_RUSH_LIMIT = Math.log(2);

/** Notes of the line sung straight into the next (less than a quarter of a beat between them) that real songs rarely
 *  make this short for the consonants between their vowels, at this tempo (consonant-joins.ts), as plain English;
 *  undefined when the line does not fit the notes (sung as the line check sings it). */
export function lineRushedJoins(text: string, slots: LyricLine, bpm: number): string[] | undefined {
  const sung = sungLineSyllables(text, slots);
  if (!sung) return undefined;
  const out: string[] = [];
  sung.forEach((a, i) => {
    const b = sung[i + 1];
    if (!b || b.start - (a.start + a.beats) >= 0.25) return;
    const ms = ((b.start - a.start) * 60000) / bpm;
    const consonants = consonantsBetween(a.phones, b.phones);
    if (joinRushCost(consonants, ms) < JOIN_RUSH_LIMIT) return;
    const where = a.endsWord ? `between "${a.word}" and "${b.word}"` : `inside "${a.word}"`;
    out.push(`${where} the singer has ${consonants === MAX_CONSONANTS ? `${MAX_CONSONANTS} or more` : consonants} consonant sounds to get through in ${(ms / 1000).toFixed(2)} seconds`);
  });
  return out;
}

/** How rare (wordBondRarity) a word pair's setting must be for a changed line to be re-fitted: about 4.5 times rarer
 *  than for words in general. "I'll run | it" (run held, "it" on the bar) is 2.0. */
export const WORD_SPLIT = 1.5;

/** Word pairs of a line, sung one syllable a note on these notes, set apart as real songs rarely set that kind of
 *  pair ("run it" with "run" held and "it" on the bar; word-links.ts), as plain English; undefined when the line does
 *  not fit the notes one syllable a note. */
export function lineWordSplits(text: string, slots: LyricLine): string[] | undefined {
  const sung = sungLineSyllables(text, slots, true);
  if (!sung) return undefined;
  if (sung.length !== slots.length) throw new Error(`lineWordSplits: "${text}" is sung on ${sung.length} syllables for ${slots.length} notes`);
  const words = wordsOf(text);
  const links = wordLinks(text, words);
  const out: string[] = [];
  let w = 0;
  sung.forEach((y, i) => {
    if (!y.endsWord) return;
    const next = slots[i + 1];
    if (next && wordBondRarity(links[w]!, next.start - slots[i]!.start, next.beat) >= WORD_SPLIT) out.push(`"${words[w]} ${words[w + 1]}" is split apart by the rhythm`);
    w++;
  });
  return out;
}

/** A word's pronunciations as it may be sung: the dictionary's, then its sung short form when it has one ("every":
 *  e-ve-ry, then e-vry); empty when the dictionary does not know it. */
export function sungPronunciations(word: string): Pronunciation[] {
  const p = pronounce(word);
  if (!p) return [];
  const short = shortForm(dictionaryKey(word)!, p);
  return short ? [p, short] : [p];
}

const SMALL_WORDS_TEXT = [...UNSTRESSED_SMALL_WORDS].map((w) => `"${w}"`).join(', ');

/** What is wrong with one line for its notes (plain English, for the lyricist), undefined when it fits: unknown
 *  words, the syllable count, stress, words cut on held notes. Rhymes are a matter between lines (checkSectionLyrics). */
export function checkLyricLine(text: string, slots: LyricLine, bpm: number): string | undefined {
  const { words, unknown } = parseLine(text);
  if (unknown.length > 0) return `These words are not in the pronunciation dictionary (use other, common English words): ${unknown.join(', ')}.`;
  const plan = planLine(words, slots);
  if (!plan) {
    const n = syllablesOf(words).length;
    const diff = n - slots.length;
    const fix = diff > 0 ? `remove ${diff} syllable${diff === 1 ? '' : 's'}` : `add ${-diff} syllable${diff === -1 ? '' : 's'}`;
    return `It has ${n} syllables (${spelled(words)}) but must have exactly ${slots.length}: ${fix}.`;
  }
  const clashes = stressClashes(plan.words, sungGrades(slots, plan));
  if (clashes.length > 0) {
    return `Sung against the stress: ${clashes.join('; ')}. A stressed syllable must go on a strong note or a free note, an unstressed syllable on a weak note or a free note; the small words ${SMALL_WORDS_TEXT} count as unstressed.`;
  }
  const cuts = heldNoteCuts(plan, slots);
  if (cuts.length > 0) {
    return `A word is cut in two across a long held note (a HOLD), so the singer would stop in the middle of the word: ${cuts.join(', ')}. The syllable on a HOLD must end its word: a one-syllable word, or the last syllable of a longer word.`;
  }
  const rushed = lineRushedJoins(text, slots, bpm)!;
  if (rushed.length > 0) {
    return `Hard to sing at this tempo: ${rushed.join('; ')}. Real songs rarely give that many consonant sounds so little time. Use words that flow into each other there, for example a next word that starts with a vowel ("things away" sings easier than "things to").`;
  }
  return undefined;
}

/** What is wrong with a section's lines for its melody (plain English, for the lyricist), empty when they fit. */
export function checkSectionLyrics(lines: readonly LyricLine[], text: readonly string[], bpm: number): LineProblem[] {
  if (text.length !== lines.length) return [{ line: -1, message: `The section needs exactly ${lines.length} lines, but ${text.length} were written.` }];
  const problems: LineProblem[] = [];
  text.forEach((t, i) => {
    const message = checkLyricLine(t, lines[i]!, bpm);
    if (message) problems.push({ line: i, message });
  });
  // Rhymes (ABCB): each line with the first line of its rhyme group.
  const scheme = rhymeScheme(lines.length);
  const lastWord = (t: string) => wordsOf(t).at(-1);
  scheme.forEach((letter, i) => {
    const first = scheme.indexOf(letter);
    if (first === i) return;
    const a = lastWord(text[first]!);
    const b = lastWord(text[i]!);
    if (!a || !b || !pronounce(a) || !pronounce(b)) return;
    if (dictionaryKey(a) === dictionaryKey(b)) {
      problems.push({
        line: i,
        message: `Lines ${first + 1} and ${i + 1} must rhyme, but both end on the same word, "${b}": a word may not rhyme with itself. Rewrite line ${i + 1}, or both lines, so they end on two different words that rhyme.`,
      });
    } else if (!wordsRhyme(a, b)) {
      problems.push({
        line: i,
        message: `Lines ${first + 1} and ${i + 1} must rhyme, but their last words "${a}" and "${b}" do not (a rhyme has the same vowel sound and a similar ending, and is not the same word). Rewrite line ${i + 1}, or both lines, so they end on rhyming words.`,
      });
    }
  });
  return problems;
}

/** A held note: it carries on the syllable before it ("-", that syllable's phonemes). */
export const HELD_SYLLABLE = '-';

/** What the line's notes sing: per sung note its start, length and syllable (an error naming the line otherwise). */
function fitLine(text: string, slots: LyricLine, where: string, asWritten: boolean): { start: number; duration: number; slot: number; syl: SungSyllable }[] {
  const { words, unknown } = parseLine(text);
  if (unknown.length > 0) throw new Error(`${where}: words not in the pronunciation dictionary: ${unknown.join(', ')}`);
  const plan = planFor(words, slots, asWritten);
  if (!plan) throw new Error(`${where}: "${text}" does not fit its ${slots.length} notes`);
  const sung = sungNotes(slots, plan);
  const out: { start: number; duration: number; slot: number; syl: SungSyllable }[] = sung.map((n, k) => ({ start: n.start, duration: n.duration, slot: n.slot, syl: plan.syllables[k]! }));
  // Held notes carry the syllable before them.
  slots.forEach((s, i) => {
    if (!plan.held.has(i)) return;
    const before = [...out].filter((o) => o.start < s.start - EPS).sort((a, b) => b.start - a.start)[0]!;
    out.push({ start: s.start, duration: s.duration, slot: i, syl: { fullWord: HELD_SYLLABLE, vocaloidPhonemes: before.syl.vocaloidPhonemes } });
  });
  return out.sort((a, b) => a.start - b.start);
}

/** The beat key of a note `start` beats from the section start in its common-time bar (barAndBeat: a pickup is in bar 0
 *  at a negative beat). */
export const beatKey = (start: number) => beatKeyIn(FOUR_FOUR, start);
/** beatKey in bars of the metre `ts`. */
export const beatKeyIn = (ts: TimeSignature, start: number) => formatBarBeat(barAndBeat(start, ts).beat);

/** The segment with the written lines sung on its notes (an error when a line does not fit its notes). A split note
 *  becomes two notes; the second half is a copy of it. `asWritten`: lyrics first, one syllable per note as the
 *  rhythm was cut (planAsWritten). `lineStarts` (LYRIC_LINE_STARTS_PARAM): where lines 2 onwards start, each on a note
 *  (an error otherwise); without them the lines are cut on the bar grid (lyricLines). Every line's first note comes out
 *  marked (lineStart), so the song's lines are the ones the words were put on. */
export function attachWrittenLyrics(segment: VocalSegment, text: readonly string[], asWritten = false, lineStarts?: readonly number[], heldStarts?: readonly number[]): VocalSegment {
  return attachWrittenLyricsIn(FOUR_FOUR, segment, text, asWritten, lineStarts, heldStarts);
}

/** attachWrittenLyrics for a section in bars of the metre `ts` (its lines lineBeats(ts) long). */
export function attachWrittenLyricsIn(ts: TimeSignature, segment: VocalSegment, text: readonly string[], asWritten: boolean, lineStarts: readonly number[] | undefined, heldStarts: readonly number[] | undefined): VocalSegment {
  const per = beatsPerBar(ts);
  const marked = heldStarts === undefined || heldStarts.length === 0 ? segment : { ...segment, bars: markedHeld(per, segment, heldStarts) };
  const lines = lyricLines(lineStarts === undefined ? marked.bars : markedLineStarts(per, marked, lineStarts), ts);
  if (text.length !== lines.length) {
    throw new Error(`written lyrics for ${segment.segmentName}: ${text.length} lines written for ${lines.length} lyric lines of its melody`);
  }
  // Every vocal note by its start (beats from the section start).
  const original = new Map<number, VocalNoteEvent>();
  const startOf = (barIndex: number, beat: string) => Math.round((barIndex * per + Number.parseFloat(beat)) * 1e6);
  const bars: VocalBar[] = marked.bars.map((bar, barIndex) => {
    const notes: VocalBar['notes'] = {};
    for (const [beat, evs] of Object.entries(bar.notes)) {
      const kept = (evs ?? []).filter((ev) => {
        if (ev.type !== 'vocalNote') return true;
        original.set(startOf(barIndex, beat), ev);
        return false;
      });
      if (kept.length > 0) notes[beat as keyof typeof notes] = kept;
    }
    return { ...bar, notes };
  });
  lines.forEach((slots, i) => {
    const fitted = fitLine(text[i]!, slots, `written lyrics for ${segment.segmentName}, line ${i + 1}`, asWritten);
    fitted.forEach((f, k) => {
      const slot = slots[f.slot]!;
      const ev = original.get(Math.round(slot.start * 1e6));
      if (!ev) throw new Error(`written lyrics for ${segment.segmentName}: no vocal note at bar ${slot.barIndex + 1} beat ${slot.beat}`);
      const lastOfSlot = fitted[k + 1]?.slot !== f.slot;
      const { endOfPhrase, lineStart: _mark, ...rest } = ev;
      const next: VocalNoteEvent = {
        ...rest,
        ...(k === 0 ? { lineStart: true as const } : {}),
        duration: f.duration,
        fullWord: f.syl.fullWord,
        vocaloidPhonemes: [...f.syl.vocaloidPhonemes],
        ...(endOfPhrase !== undefined && lastOfSlot ? { endOfPhrase } : {}),
      };
      const bar = bars[barAndBeat(f.start, ts).bar];
      if (!bar) throw new Error(`written lyrics for ${segment.segmentName}: a note falls outside the section`);
      const key = BarBeatSchema.parse(beatKeyIn(ts, f.start));
      (bar.notes[key] ??= []).push(next);
    });
  });
  return { ...segment, bars };
}

/** The segment's bars with the vocal notes starting at `starts` marked held (HELD_NOTES_PARAM); a start on no note is an
 *  error. */
function markedHeld(per: number, segment: VocalSegment, starts: readonly number[]): VocalSegment['bars'] {
  const left = new Set(starts.map((t) => Math.round(t * 1e6)));
  const bars = segment.bars.map((bar, barIndex) => {
    const notes: VocalBar['notes'] = {};
    for (const [beat, evs] of Object.entries(bar.notes)) {
      const at = Math.round((barIndex * per + Number.parseFloat(beat)) * 1e6);
      notes[beat as keyof typeof notes] = (evs ?? []).map((ev) => (ev.type === 'vocalNote' && left.delete(at) ? { ...ev, held: true as const } : ev));
    }
    return { ...bar, notes };
  });
  if (left.size > 0) throw new Error(`written lyrics for ${segment.segmentName}: the notes recorded as held at beats ${[...left].map((t) => t / 1e6).join(', ')} are not there`);
  return bars;
}

/** The segment's bars with the vocal notes starting at `starts` marked as opening a lyric line (any other mark gone). */
function markedLineStarts(per: number, segment: VocalSegment, starts: readonly number[]): VocalSegment['bars'] {
  const left = new Set(starts.map((t) => Math.round(t * 1e6)));
  const bars = segment.bars.map((bar, barIndex) => {
    const notes: VocalBar['notes'] = {};
    for (const [beat, evs] of Object.entries(bar.notes)) {
      const at = Math.round((barIndex * per + Number.parseFloat(beat)) * 1e6);
      notes[beat as keyof typeof notes] = (evs ?? []).map((ev) => {
        if (ev.type !== 'vocalNote') return ev;
        const { lineStart: _old, ...rest } = ev;
        if (!left.delete(at)) return rest;
        return { ...rest, lineStart: true as const };
      });
    }
    return { ...bar, notes };
  });
  if (left.size > 0) throw new Error(`written lyrics for ${segment.segmentName}: the lyric lines recorded to start at beats ${[...left].map((t) => t / 1e6).join(', ')} start on no note`);
  return bars;
}

export type { LyricLine, LyricSlot };
export { lyricLines, lyricSlots, rhymeScheme };

/** One syllable as a line sings it on its notes (for the length rule, syllable-length.ts). */
export interface SungLineSyllable {
  /** The word it belongs to, as written. */
  readonly word: string;
  /** ARPAbet of the syllable, uppercase with stress digits. */
  readonly phones: readonly string[];
  /** Whether it is its word's last syllable. */
  readonly endsWord: boolean;
  /** How long it is sung, in beats: its note, and any held notes that carry it on. */
  readonly beats: number;
  /** Where its note starts, in beats from the section's start. */
  readonly start: number;
}

/** The line's syllables as sung on these notes (the same choice of sung forms, held and split notes as the line check
 *  makes), or undefined when the line does not fit the notes at all (unknown words or the syllable count). */
export function sungLineSyllables(text: string, slots: LyricLine, asWritten = false): SungLineSyllable[] | undefined {
  const { words, unknown } = parseLine(text);
  if (unknown.length > 0) return undefined;
  const plan = planFor(words, slots, asWritten);
  if (!plan) return undefined;
  const sung = sungNotes(slots, plan);
  const parts = plan.words.flatMap(({ word, p }) => p.phones.map((phones, i) => ({ word, phones, endsWord: i === p.phones.length - 1 })));
  if (parts.length !== sung.length) throw new Error(`sungLineSyllables: ${parts.length} syllables on ${sung.length} sung notes for "${text}"`);
  return sung.map((n, k) => {
    let beats = n.duration;
    // Held notes right after this note's slot carry this syllable on (only the last syllable sung on a slot).
    const lastOnSlot = sung[k + 1]?.slot !== n.slot;
    if (lastOnSlot) for (let i = n.slot + 1; plan.held.has(i); i++) beats += slots[i]!.duration;
    return { ...parts[k]!, beats, start: n.start };
  });
}
