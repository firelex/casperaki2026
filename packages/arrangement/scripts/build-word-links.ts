// Counts, over the Sheet Music Direct transcriptions (data/vocals/transcriptions/<genre>/*.json, 4/4 songs), how
// far apart each kind of neighbouring word pair is sung, and writes data/vocals/word-links.json (src/vocals/
// word-links.ts reads it).
//   pnpm -C packages/arrangement exec tsx scripts/build-word-links.ts
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WORD_LINKS, wordGapCell, wordLinks, type WordLink } from '../src/vocals/word-links.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'vocals');
const ROOT = join(DATA, 'transcriptions');

interface Word {
  text: string;
  lastOnset: number;
  end: number;
  onset: number;
}

const all: Record<string, number> = {};
const links = Object.fromEntries(WORD_LINKS.map((l) => [l, {} as Record<string, number>])) as Record<WordLink, Record<string, number>>;
let songs = 0;
let lost = 0;
for (const genre of readdirSync(ROOT).filter((g) => statSync(join(ROOT, g)).isDirectory())) {
  for (const file of readdirSync(join(ROOT, genre)).filter((f) => f.endsWith('.json'))) {
    const song = JSON.parse(readFileSync(join(ROOT, genre, file), 'utf8'));
    if (song.timeSignature !== '4/4') continue;
    songs++;
    for (const section of song.sections) {
      const notes = section.bars
        .flatMap((b: { bar: number; notes: { start: number; length: number; syllable?: string }[] }) => b.notes.filter((n) => n.syllable).map((n) => ({ t: b.bar * 4 + n.start, len: n.length, syl: n.syllable!.replace(/’/gu, "'") })))
        .sort((a: { t: number }, b: { t: number }) => a.t - b.t);
      // Words: "to-" "-night" join; "-" alone carries the word on (a melisma).
      const words: Word[] = [];
      let open = false;
      for (const n of notes) {
        if (n.syl === '-' || n.syl === '_') {
          if (words.length > 0) words.at(-1)!.end = n.t + n.len;
          continue;
        }
        const core = n.syl.replace(/^-|-$/gu, '');
        if (open && n.syl.startsWith('-')) Object.assign(words.at(-1)!, { text: words.at(-1)!.text + core, lastOnset: n.t, end: n.t + n.len });
        else words.push({ text: core, onset: n.t, lastOnset: n.t, end: n.t + n.len });
        open = n.syl.endsWith('-');
      }
      // Lines: a rest of a beat or more, or a sentence mark, ends one.
      const lines: Word[][] = [[]];
      words.forEach((w, i) => {
        lines.at(-1)!.push(w);
        const next = words[i + 1];
        if (!next || next.onset - w.end >= 1 || /[.,!?;]$/u.test(w.text)) lines.push([]);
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
          const a = line[i]!;
          const b = line[i + 1]!;
          const cell = wordGapCell(b.onset - a.lastOnset, b.onset % 4);
          all[cell] = (all[cell] ?? 0) + 1;
          links[k][cell] = (links[k][cell] ?? 0) + 1;
        });
      }
    }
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
