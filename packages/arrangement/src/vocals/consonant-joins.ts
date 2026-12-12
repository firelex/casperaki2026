// How much time real songs give a note before a cluster of consonants (owner 2026-12-12, If I was boss: "things to" on
// two eighths at 120 bpm "a tad rushed", fine at 80; "things away" fine). The consonants a singer gets through
// between a note's vowel and the next note's ("ng z t" in "things to", "ng z" in "things away") are counted;
// data/vocals/consonant-joins.json holds, per count, how long the Sheet Music Direct transcriptions make such notes
// in milliseconds (so the song's tempo is in it). A note this short or shorter costs by how much rarer that is for
// its count than for notes in general (joinRushCost). No length is ruled by hand.
//   Built by: pnpm -C packages/arrangement exec tsx scripts/build-consonant-joins.ts
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

/** Consonant counts are pooled from this many on (few notes have more). */
export const MAX_CONSONANTS = 4;
/** Note lengths are counted in steps of this many milliseconds, up to JOIN_MAX_MS. */
export const JOIN_BIN_MS = 25;
export const JOIN_MAX_MS = 1500;

const isVowel = (ph: string) => /\d$/u.test(ph);

/** The consonants sung between one syllable's vowel and the next's, from MAX_CONSONANTS on pooled. Syllables as ARPAbet
 *  with stress digits on their vowels. */
export function consonantsBetween(a: readonly string[], b: readonly string[]): number {
  let lastVowel = a.length - 1;
  while (lastVowel >= 0 && !isVowel(a[lastVowel]!)) lastVowel--;
  const coda = a.length - 1 - lastVowel;
  const onset = b.findIndex(isVowel);
  if (lastVowel < 0 || onset < 0) throw new Error(`consonant joins: a syllable without a vowel (${a.join(' ')} | ${b.join(' ')})`);
  return Math.min(MAX_CONSONANTS, coda + onset);
}

/** The bin a note of this length falls in. */
export const joinBin = (ms: number) => Math.min(Math.floor(ms / JOIN_BIN_MS), JOIN_MAX_MS / JOIN_BIN_MS);

const HistSchema = z.array(z.number().int().nonnegative()).length(JOIN_MAX_MS / JOIN_BIN_MS + 1);
const JoinsSchema = z
  .object({ $schemaVersion: z.literal(1), $source: z.string(), binMs: z.literal(JOIN_BIN_MS), all: HistSchema, byConsonants: z.array(HistSchema).length(MAX_CONSONANTS + 1) })
  .strict();

/** Per consonant count (and for all notes, last), how many notes are this short or shorter, by bin; and the totals. */
let cumulative: { readonly upTo: readonly (readonly number[])[]; readonly totals: readonly number[] } | undefined;
function table() {
  if (cumulative) return cumulative;
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'vocals', 'consonant-joins.json');
  const t = JoinsSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const hists = [...t.byConsonants, t.all];
  const upTo = hists.map((h) => h.reduce<number[]>((acc, n) => [...acc, (acc.at(-1) ?? 0) + n], []));
  cumulative = { upTo, totals: upTo.map((c) => c.at(-1)!) };
  return cumulative;
}

/** How much rarer real songs make a note this short (or shorter) when this many consonants follow its vowel than for
 *  notes in general, as a natural log (0 when it is as common or more). One note is added to each count, so a length
 *  no song uses is rare, not impossible. */
export function joinRushCost(consonants: number, ms: number): number {
  if (consonants < 0 || consonants > MAX_CONSONANTS) throw new Error(`consonant joins: ${consonants} consonants`);
  const { upTo, totals } = table();
  const b = joinBin(ms);
  const share = (k: number) => (upTo[k]![b]! + 1) / (totals[k]! + 2);
  return Math.max(0, Math.log(share(MAX_CONSONANTS + 1) / share(consonants)));
}
