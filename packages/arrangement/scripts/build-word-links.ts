// Counts, over the Sheet Music Direct transcriptions, how far apart each kind of neighbouring word pair is sung, and
// writes data/vocals/word-links.json (src/vocals/word-links.ts reads it).
//   pnpm -C packages/arrangement exec tsx scripts/build-word-links.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { WORD_LINKS, wordGapCell, wordLinks, type WordLink } from '../src/vocals/word-links.js';
import { DATA, transcribedSections, type SungWord } from './transcription-words.js';

const all: Record<string, number> = {};
const links = Object.fromEntries(WORD_LINKS.map((l) => [l, {} as Record<string, number>])) as Record<WordLink, Record<string, number>>;
const { sections, songs } = transcribedSections();
let lost = 0;
for (const { words } of sections) {
  // Lines: a rest of a beat or more, or a sentence mark, ends one.
  const lines: SungWord[][] = [[]];
  words.forEach((w, i) => {
    lines.at(-1)!.push(w);
    const next = words[i + 1];
    const end = w.notes.at(-1)!.t + w.notes.at(-1)!.len;
    if (!next || next.notes[0]!.t - end >= 1 || /[.,!?;]$/u.test(w.text)) lines.push([]);
  });
  for (const line of lines) {
    const texts = line.map((w) => w.text.replace(/[^A-Za-z']/gu, '')).filter((t) => t !== '');
    if (texts.length !== line.length || line.length < 2) continue;
    let kinds: WordLink[];
    try {
      kinds = wordLinks(texts.join(' '), texts);
    } catch {
      // A line the tagger reads as other words (a reference line, not a song of ours): left out of the counts.
      lost++;
      continue;
    }
    kinds.forEach((k, i) => {
      const a = line[i]!.notes.at(-1)!;
      const b = line[i + 1]!.notes[0]!;
      const cell = wordGapCell(b.t - a.t, b.t % 4);
      all[cell] = (all[cell] ?? 0) + 1;
      links[k][cell] = (links[k][cell] ?? 0) + 1;
    });
  }
}
const sorted = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const out = {
  $schemaVersion: 1,
  $source: `scripts/build-word-links.ts over data/vocals/transcriptions (${songs} songs in 4/4; ${lost} lines the tagger split differently left out)`,
  all: sorted(all),
  links: Object.fromEntries(WORD_LINKS.map((l) => [l, sorted(links[l])])),
};
writeFileSync(join(DATA, 'word-links.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(out.$source);
