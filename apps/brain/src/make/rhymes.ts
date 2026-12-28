// Rhymes for make·words's Poems tab: words that rhyme with a word the child marks, from a pronouncing dictionary (no
// language model: instant, and always the same answer).
//
// Sources (all in the brain's package.json, none in the web bundle):
// - cmu-pronouncing-dictionary (ISC): the CMU Pronouncing Dictionary (BSD-style licence), about 134,000 words with
//   their sounds in ARPAbet, e.g. "table" = "T EY1 B AH0 L"; a digit on a vowel is its stress (1 main, 2 second, 0 none).
// - subtlex-word-frequencies (ISC): how often each word is said in SUBTLEX-US, a corpus of film and TV subtitles, so
//   children see words they know first. A word that is mostly written with a capital there is a name and is left out.
// - word-list (MIT): the word list of a word game (no names, and it leaves out many rude words); a suggested word must
//   be in it.
//
// The rules, as the poems book teaches them (chapter 2, "The sound of words"):
// - The rhyming part of a word is its sounds from its last stressed vowel to the end ("table": EY B AH L).
// - A perfect rhyme has the same rhyming part (cat/hat, table/label).
// - A near rhyme (also called a half rhyme) has the same vowel sounds in its rhyming part, and its consonants differ
//   by exactly one sound: one swapped (home/stone, feet/sleep, rain/game), or one added or dropped next to another
//   consonant (cat/cast). A consonant is never added or dropped where there was none (light/my is not a near rhyme).
//   A perfect rhyme or the word itself with -s or -ed on the end ("tables" for "table") is not shown as a near rhyme.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/** A word must be said at least this many times in the subtitles to be suggested (rarer ones are mostly obscure). */
const MIN_COUNT = 10;
/** The most perfect rhymes and near rhymes shown (the commonest first). */
export const MAX_PERFECT = 60;
export const MAX_NEAR = 24;

/** Rude or unsuitable words never suggested to a child: whole words, and parts of words. */
const BLOCKED_WORDS = new Set([
  'ass', 'arse', 'asses', 'bastard', 'bollocks', 'boob', 'boobs', 'bugger', 'cocaine', 'cock', 'cocks', 'crap', 'damn',
  'damned', 'dick', 'dicks', 'dope', 'heroin', 'hell', 'john', 'nazi', 'nazis', 'piss', 'pissed', 'prick', 'rape',
  'raped', 'rapist', 'sex', 'sexy', 'sexual', 'suicide', 'tit', 'tits', 'turd',
]);
const BLOCKED_PARTS = ['bitch', 'cunt', 'fuck', 'nigg', 'porn', 'pussy', 'shit', 'slut', 'wank', 'whore'];

export function isBlocked(word: string): boolean {
  return BLOCKED_WORDS.has(word) || BLOCKED_PARTS.some((p) => word.includes(p));
}

export interface RhymeAnswer {
  /** The word as it was looked up (lower case, without punctuation around it). */
  word: string;
  /** false: the dictionary does not have the word, and both lists are empty. */
  known: boolean;
  /** Perfect rhymes, in groups by their number of syllables (1, 2, 3...), the commonest words first in each group. */
  perfect: { syllables: number; words: string[] }[];
  /** Near rhymes: those that sound closest first (home/stone before home/hope), the commonest first among those. */
  near: string[];
}

const isVowel = (phone: string) => /\d$/.test(phone);

/** A word's sounds from its last stressed vowel to the end, without stress marks; null for a word with no vowel. */
export function rhymingPart(phones: readonly string[]): string[] | null {
  let start = -1;
  for (let i = phones.length - 1; i >= 0; i--) if (/[12]$/.test(phones[i])) { start = i; break; }
  // Short words such as "the" may have no stressed vowel: then the last vowel counts.
  if (start < 0) for (let i = phones.length - 1; i >= 0; i--) if (isVowel(phones[i])) { start = i; break; }
  if (start < 0) return null;
  return phones.slice(start).map((p) => p.replace(/\d$/, ''));
}

const vowelsOf = (part: readonly string[]) => part.filter((p) => /^[AEIOU]/.test(p)).join(' ');

/** The consonant sounds after each vowel of a rhyming part (which always starts with a vowel). */
function consonantGroups(part: readonly string[]): string[][] {
  const groups: string[][] = [];
  for (const p of part) if (/^[AEIOU]/.test(p)) groups.push([]); else groups[groups.length - 1].push(p);
  return groups;
}

/** How many sounds must be swapped, added or dropped to turn one list of sounds into the other. */
function editDistance(a: readonly string[], b: readonly string[]): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Consonant sounds that sound alike (nasals, stops, hissing sounds...): swapping one for another is a close near rhyme. */
const CONSONANT_FAMILIES = [['M', 'N', 'NG'], ['P', 'B', 'T', 'D', 'K', 'G'], ['F', 'V', 'TH', 'DH', 'S', 'Z', 'SH', 'ZH'], ['CH', 'JH'], ['L', 'R'], ['W', 'Y']];
const familyOf = (phone: string) => CONSONANT_FAMILIES.findIndex((f) => f.includes(phone));

/**
 * Whether two rhyming parts are a near rhyme (see the rules at the top): 0 for a close one (one consonant swapped for
 * one that sounds alike, as home/stone and feet/sleep), 1 for another near rhyme, null for none.
 */
export function nearRhyme(a: readonly string[], b: readonly string[]): 0 | 1 | null {
  if (vowelsOf(a) !== vowelsOf(b)) return null;
  const ga = consonantGroups(a);
  const gb = consonantGroups(b);
  let distance = 0;
  let closeness: 0 | 1 = 1;
  for (let i = 0; i < ga.length; i++) {
    if ((ga[i].length === 0) !== (gb[i].length === 0)) return null;
    const d = editDistance(ga[i], gb[i]);
    if (d === 1 && ga[i].length === gb[i].length) {
      const at = ga[i].findIndex((p, j) => p !== gb[i][j]);
      if (familyOf(ga[i][at]) >= 0 && familyOf(ga[i][at]) === familyOf(gb[i][at])) closeness = 0;
    }
    distance += d;
  }
  return distance === 1 ? closeness : null;
}

export const isNearRhyme = (a: readonly string[], b: readonly string[]) => nearRhyme(a, b) !== null;

interface Candidate { word: string; count: number; syllables: number; part: string[] }

export interface RhymeSources {
  /** Word (with "(2)", "(3)" for its other pronunciations) to its sounds, as the CMU dictionary gives them. */
  dictionary: Readonly<Record<string, string>>;
  /** How often words are said, as subtlex-word-frequencies gives them. */
  counts: readonly { word: string; count: number }[];
  /** Words a child may be shown (lower case). */
  realWords: ReadonlySet<string>;
}

export class RhymeIndex {
  private readonly pronunciations = new Map<string, string[][]>();
  /** Suggestable words by their rhyming part, and by the vowels of their rhyming part. */
  private readonly byPart = new Map<string, Candidate[]>();
  private readonly byVowels = new Map<string, Candidate[]>();

  constructor(sources: RhymeSources) {
    const counts = new Map<string, number>();
    for (const { word, count } of sources.counts) if (word === word.toLowerCase()) counts.set(word, count);
    for (const [key, sounds] of Object.entries(sources.dictionary)) {
      const word = key.replace(/\(\d+\)$/, '');
      const phones = sounds.split(' ');
      const list = this.pronunciations.get(word);
      if (list) list.push(phones); else this.pronunciations.set(word, [phones]);
      const count = counts.get(word);
      if (count === undefined || count < MIN_COUNT || !/^[a-z]+$/.test(word) || !sources.realWords.has(word) || isBlocked(word)) continue;
      const part = rhymingPart(phones);
      if (!part) continue;
      const candidate: Candidate = { word, count, syllables: phones.filter(isVowel).length, part };
      push(this.byPart, part.join(' '), candidate);
      push(this.byVowels, vowelsOf(part), candidate);
    }
  }

  /** The sounds of a word (one list per way of saying it), or undefined when the dictionary does not have it. */
  pronunciationsOf(word: string): string[][] | undefined {
    return this.pronunciations.get(word);
  }

  rhymes(asked: string): RhymeAnswer {
    const word = normalise(asked);
    const prons = this.pronunciations.get(word);
    if (!prons) return { word, known: false, perfect: [], near: [] };
    // A word said in more than one way (REC-ord, re-CORD) gets the rhymes of each way.
    const perfect = new Map<string, Candidate>();
    const near = new Map<string, Candidate & { closeness: 0 | 1 }>();
    for (const phones of prons) {
      const part = rhymingPart(phones);
      if (!part) continue;
      for (const c of this.byPart.get(part.join(' ')) ?? []) if (!perfect.has(c.word)) perfect.set(c.word, c);
      for (const c of this.byVowels.get(vowelsOf(part)) ?? []) {
        const closeness = nearRhyme(part, c.part);
        const before = near.get(c.word);
        if (closeness !== null && (!before || closeness < before.closeness)) near.set(c.word, { ...c, closeness });
      }
    }
    perfect.delete(word);
    near.delete(word);
    for (const w of perfect.keys()) near.delete(w);
    // "tables" is not a near rhyme worth showing for "table", nor "labels" when "label" is a perfect rhyme.
    for (const w of near.keys()) {
      const stems = ['s', 'es', 'd', 'ed', 'led'].filter((end) => w.endsWith(end)).map((end) => w.slice(0, -end.length));
      if (stems.some((stem) => stem === word || perfect.has(stem))) near.delete(w);
    }

    const byCount = (a: Candidate, b: Candidate) => b.count - a.count || a.word.localeCompare(b.word);
    const commonest = (m: Map<string, Candidate>, max: number) => [...m.values()].sort(byCount).slice(0, max);
    const groups = new Map<number, string[]>();
    for (const c of commonest(perfect, MAX_PERFECT)) {
      const g = groups.get(c.syllables);
      if (g) g.push(c.word); else groups.set(c.syllables, [c.word]);
    }
    return {
      word,
      known: true,
      perfect: [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([syllables, words]) => ({ syllables, words })),
      // Close near rhymes first, then the others; the commonest first in each.
      near: [...near.values()].sort((a, b) => a.closeness - b.closeness || byCount(a, b)).slice(0, MAX_NEAR).map((c) => c.word),
    };
  }

  /**
   * The rhyme scheme of a poem, one string per stanza (stanzas are split by empty lines), as the poems book
   * (chapter 6) works it out: the last word of each line gets a letter, the same letter as an earlier line of the
   * stanza when they rhyme perfectly, else the next new letter (A, B, C...). "?" is a last word the dictionary does
   * not know, "-" a line with no word. A stanza with more than 26 different end sounds gets null.
   */
  rhymeScheme(text: string): (string | null)[] {
    const stanzas = text.split(/\n[ \t]*\n/).map((s) => s.split('\n').filter((l) => l.trim())).filter((s) => s.length);
    return stanzas.map((lines) => {
      const seen: Set<string>[] = [];
      let scheme = '';
      for (const line of lines) {
        const last = /[A-Za-z’']+(?=[^A-Za-z’']*$)/.exec(line);
        if (!last) { scheme += '-'; continue; }
        const prons = this.pronunciations.get(normalise(last[0]));
        if (!prons) { scheme += '?'; continue; }
        const parts = new Set(prons.map(rhymingPart).filter((p) => p !== null).map((p) => p.join(' ')));
        const earlier = seen.findIndex((s) => [...parts].some((p) => s.has(p)));
        if (earlier >= 0) { scheme += String.fromCharCode(65 + earlier); continue; }
        if (seen.length === 26) return null;
        seen.push(parts);
        scheme += String.fromCharCode(65 + seen.length - 1);
      }
      return scheme;
    });
  }
}

function push(map: Map<string, Candidate[]>, key: string, c: Candidate) {
  const list = map.get(key);
  if (list) list.push(c); else map.set(key, [c]);
}

/** Lower case, curly apostrophes made straight, and punctuation around the word taken off ("Cat!" is "cat"). */
export function normalise(word: string): string {
  return word.trim().toLowerCase().replace(/[‘’]/g, "'").replace(/^[^a-z']+|[^a-z']+$/g, '').replace(/^'+|'+$/g, '');
}

let loading: Promise<RhymeIndex> | undefined;

/** The rhyme index, built from the three packages on first use (about a second) and kept in memory after. */
export function loadRhymeIndex(): Promise<RhymeIndex> {
  loading ??= (async () => {
    const require = createRequire(import.meta.url);
    const { dictionary } = await import('cmu-pronouncing-dictionary');
    const counts = JSON.parse(readFileSync(require.resolve('subtlex-word-frequencies'), 'utf8')) as { word: string; count: number }[];
    const { default: wordListPath } = await import('word-list');
    const realWords = new Set(readFileSync(wordListPath, 'utf8').split('\n'));
    return new RhymeIndex({ dictionary, counts, realWords });
  })();
  return loading;
}
