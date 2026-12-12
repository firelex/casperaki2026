// Counts, over the Sheet Music Direct transcriptions, how long a note is (in milliseconds, from its start to the next
// note's) by how many consonants are sung between its vowel and the next note's, and writes
// data/vocals/consonant-joins.json (src/vocals/consonant-joins.ts reads it). Only notes sung straight into the next
// (less than a quarter of a beat between them) count; words the dictionary does not know, or that are written over
// another number of notes than its syllables, are left out.
//   pnpm -C packages/arrangement exec tsx scripts/build-consonant-joins.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { consonantsBetween, JOIN_BIN_MS, JOIN_MAX_MS, joinBin, MAX_CONSONANTS } from '../src/vocals/consonant-joins.js';
import { pronounce } from '../src/vocals/written-lyrics.js';
import { DATA, transcribedSections } from './transcription-words.js';

const bins = JOIN_MAX_MS / JOIN_BIN_MS + 1;
const all = new Array<number>(bins).fill(0);
const byConsonants = Array.from({ length: MAX_CONSONANTS + 1 }, () => new Array<number>(bins).fill(0));
const { sections, songs } = transcribedSections();
let notes = 0;
let unread = 0;
for (const { words, tempo } of sections) {
  const syllables = words.flatMap((w) => {
    const p = pronounce(w.text.replace(/[^A-Za-z']/gu, ''));
    if (!p || p.phones.length !== w.notes.length) {
      unread++;
      return [undefined];
    }
    return w.notes.map((n, i) => ({ t: n.t, end: n.t + n.len, phones: p.phones[i]! }));
  });
  syllables.forEach((a, i) => {
    const b = syllables[i + 1];
    if (!a || !b || b.t - a.end >= 0.25) return;
    const bin = joinBin(((b.t - a.t) * 60000) / tempo);
    all[bin]!++;
    byConsonants[consonantsBetween(a.phones, b.phones)]![bin]!++;
    notes++;
  });
}
const out = {
  $schemaVersion: 1,
  $source: `scripts/build-consonant-joins.ts over data/vocals/transcriptions (${songs} songs in 4/4, ${notes} notes; ${unread} words left out)`,
  binMs: JOIN_BIN_MS,
  all,
  byConsonants,
};
writeFileSync(join(DATA, 'consonant-joins.json'), `${JSON.stringify(out)}\n`);
console.log(out.$source);
