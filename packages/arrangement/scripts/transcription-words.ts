// The sung words of the Sheet Music Direct transcriptions (data/vocals/transcriptions/<genre>/*.json, 4/4 songs), with
// their notes, for the tables learned from them (build-word-links.ts, build-consonant-joins.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'vocals');
const ROOT = join(DATA, 'transcriptions');

export interface SungNote {
  /** Beats from the section's start. */
  readonly t: number;
  readonly len: number;
}

export interface SungWord {
  /** The word as written, its syllables joined ("to-" "-night" → "tonight"), punctuation kept. */
  text: string;
  /** One note per syllable; a melisma ("-") lengthens the last. */
  readonly notes: { t: number; len: number }[];
}

export interface TranscribedSection {
  readonly song: string;
  /** Beats per minute. */
  readonly tempo: number;
  readonly words: SungWord[];
}

/** Every 4/4 section of every transcription, its words in order. */
export function transcribedSections(): { sections: TranscribedSection[]; songs: number } {
  const sections: TranscribedSection[] = [];
  let songs = 0;
  for (const genre of readdirSync(ROOT).filter((g) => statSync(join(ROOT, g)).isDirectory())) {
    for (const file of readdirSync(join(ROOT, genre)).filter((f) => f.endsWith('.json'))) {
      const song = JSON.parse(readFileSync(join(ROOT, genre, file), 'utf8'));
      if (song.timeSignature !== '4/4') continue;
      if (typeof song.tempo !== 'number') throw new Error(`${genre}/${file}: no tempo`);
      songs++;
      for (const section of song.sections) {
        const notes = section.bars
          .flatMap((b: { bar: number; notes: { start: number; length: number; syllable?: string }[] }) =>
            b.notes.filter((n) => n.syllable).map((n) => ({ t: b.bar * 4 + n.start, len: n.length, syl: n.syllable!.replace(/’/gu, "'") })),
          )
          .sort((a: { t: number }, b: { t: number }) => a.t - b.t);
        // Words: "to-" "-night" join; "-" alone carries the word's last syllable on (a melisma).
        const words: SungWord[] = [];
        let open = false;
        for (const n of notes) {
          if (n.syl === '-' || n.syl === '_') {
            const last = words.at(-1)?.notes.at(-1);
            if (last) last.len = n.t + n.len - last.t;
            continue;
          }
          const core = n.syl.replace(/^-|-$/gu, '');
          if (open && n.syl.startsWith('-')) {
            words.at(-1)!.text += core;
            words.at(-1)!.notes.push({ t: n.t, len: n.len });
          } else words.push({ text: core, notes: [{ t: n.t, len: n.len }] });
          open = n.syl.endsWith('-');
        }
        sections.push({ song: `${genre}/${file}`, tempo: song.tempo, words });
      }
    }
  }
  return { sections, songs };
}
