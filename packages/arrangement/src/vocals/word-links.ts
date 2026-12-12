// How tightly the rhythm binds two neighbouring words, learned from real songs (owner 2026-12-12, If I was boss:
// "I'll run it today" was sung "run" held and "it" on the bar's first beat, splitting "I'll run it" in two; "run" an
// eighth and "it" a quarter would be natural). data/vocals/word-links.json counts, over the Sheet Music Direct
// transcriptions (data/vocals/transcriptions), how far apart each kind of word pair is set: how long after the first
// word's last syllable the second word starts, and where in the bar it starts. A setting that the songs use for
// this kind of pair much less often than for words in general costs (wordBondCost). No pair kind is ruled by hand:
// in the songs an object pronoun after its verb starts a bar 2% of the time (words in general 9%), and after a
// verb held a beat or more 3 times in 1047.
//   Built by: pnpm -C packages/arrangement exec tsx scripts/build-word-links.ts
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import nlp from 'compromise';
import { z } from 'zod';

/** How two neighbouring words belong together, read from the tagger's parts of speech. */
export const WORD_LINKS = ['verbObject', 'determiner', 'preposition', 'auxiliary', 'subjectVerb', 'adjectiveNoun', 'beforeJoiner', 'other'] as const;
export type WordLink = (typeof WORD_LINKS)[number];

/** Pronouns that, after a verb, are its object and are spoken with it ("run it", "hold me"). */
const OBJECT_PRONOUNS: ReadonlySet<string> = new Set(['it', 'me', 'you', 'him', 'her', 'us', 'them', "'em"]);

interface Term {
  readonly text: string;
  readonly tags: readonly string[];
}

const plainWord = (w: string) => w.toLowerCase().replace(/[‘’`]/gu, "'").replace(/[^a-z']/gu, '');

function linkOf(a: Term, b: Term): WordLink {
  const has = (t: Term, tag: string) => t.tags.includes(tag);
  if (has(a, 'Verb') && !has(a, 'Auxiliary') && !has(a, 'Modal') && OBJECT_PRONOUNS.has(plainWord(b.text))) return 'verbObject';
  if (has(a, 'Determiner') || has(a, 'Possessive')) return 'determiner';
  if (has(a, 'Preposition')) return 'preposition';
  if (has(a, 'Auxiliary') || has(a, 'Modal')) return 'auxiliary';
  if (has(a, 'Pronoun') && has(b, 'Verb')) return 'subjectVerb';
  if (has(a, 'Adjective') && has(b, 'Noun')) return 'adjectiveNoun';
  if (has(b, 'Conjunction') || has(b, 'Preposition')) return 'beforeJoiner';
  return 'other';
}

/** The line as a sentence is written, lower case but "I" (I'm, I'll…): lyrics are stored in title case ("We'd Have
 *  Snack Breaks"), and capitals make the tagger read words as names (14 of 284 word pairs of If I was boss read
 *  otherwise). The tagger reads every line so, the songs' counts too. */
export function sentenceCase(text: string): string {
  return text.toLowerCase().replace(/(^|[^a-z'])i(?=$|[^a-z]|'[a-z])/gu, '$1I');
}

/** The link from each word of the line to the next (one fewer than the words), the line tagged as one sentence.
 *  `words` are the line's words in order, as written; throws when the tagger's words cannot be matched to them. */
export function wordLinks(text: string, words: readonly string[]): WordLink[] {
  const terms = (nlp(sentenceCase(text)).terms().json() as { terms: { text: string; tags: string[] }[] }[]).map((t) => t.terms[0]!).filter((t) => plainWord(t.text) !== '');
  // Each word's term: one term may hold several of our words ("x-ray" is the words "x" and "ray").
  const termOf: number[] = [];
  let w = 0;
  terms.forEach((t, ti) => {
    const want = plainWord(t.text);
    let got = '';
    while (w < words.length && got.length < want.length) {
      got += plainWord(words[w]!);
      termOf.push(ti);
      w++;
    }
    if (got !== want) throw new Error(`word links: the tagger read "${t.text}" where the line has "${words.slice(termOf.indexOf(ti), w).join(' ')}" ("${text}")`);
  });
  if (w !== words.length) throw new Error(`word links: the tagger lost "${words.slice(w).join(' ')}" in "${text}"`);
  return words.slice(0, -1).map((_, i) => (termOf[i] === termOf[i + 1] ? 'other' : linkOf(terms[termOf[i]!]!, terms[termOf[i + 1]!]!)));
}

/** Where a word starts after the one before: how long after that word's last syllable (in beats: up to half a beat
 *  "short", up to one "quarter", longer "long") and where in the bar ("bar" its first beat, "beat" another beat,
 *  "off" between beats). */
export function wordGapCell(sinceLastSyllable: number, beatInBar: number): string {
  const ioi = sinceLastSyllable <= 0.5 ? 'short' : sinceLastSyllable <= 1 ? 'quarter' : 'long';
  const pos = beatInBar === 0 ? 'bar' : beatInBar % 1 === 0 ? 'beat' : 'off';
  return `${ioi}:${pos}`;
}

const CountsSchema = z.record(z.string(), z.number().int().nonnegative());
const WordLinksSchema = z
  .object({ $schemaVersion: z.literal(1), $source: z.string(), all: CountsSchema, links: z.record(z.enum(WORD_LINKS), CountsSchema) })
  .strict();
export type WordLinkTable = z.infer<typeof WordLinksSchema>;

let table: WordLinkTable | undefined;
function wordLinkTable(): WordLinkTable {
  if (table) return table;
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'vocals', 'word-links.json');
  table = WordLinksSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  for (const l of WORD_LINKS) if (!table.links[l]) throw new Error(`word-links.json has no counts for "${l}"`);
  return table;
}

const CELLS = ['short', 'quarter', 'long'].flatMap((i) => ['bar', 'beat', 'off'].map((p) => `${i}:${p}`));
const share = (counts: Readonly<Record<string, number>>, cell: string) => {
  const total = CELLS.reduce((a, c) => a + (counts[c] ?? 0), 0);
  // One count added to every setting, so a setting the songs never use is rare, not impossible.
  return ((counts[cell] ?? 0) + 1) / (total + CELLS.length);
};

/** A setting must be at least this much rarer for its kind of pair than for words in general (a natural log: twice
 *  as rare) before it costs: milder differences are not heard, and charged they pull every line's rhythm its own way
 *  (fresh choruses stopped repeating their lines' tunes). */
export const WORD_BOND_FREE = Math.log(2);

/** How much rarer the songs set this kind of word pair this way than words in general, as a natural log, past
 *  WORD_BOND_FREE (0 for settings less than twice as rare). */
export function wordBondCost(link: WordLink, sinceLastSyllable: number, beatInBar: number): number {
  return Math.max(0, wordBondRarity(link, sinceLastSyllable, beatInBar) - WORD_BOND_FREE);
}

/** How much rarer the songs set this kind of word pair this way than words in general, as a natural log (0 when it
 *  is as common or more). */
export function wordBondRarity(link: WordLink, sinceLastSyllable: number, beatInBar: number): number {
  const t = wordLinkTable();
  const cell = wordGapCell(sinceLastSyllable, beatInBar);
  return Math.max(0, Math.log(share(t.all, cell) / share(t.links[link]!, cell)));
}
