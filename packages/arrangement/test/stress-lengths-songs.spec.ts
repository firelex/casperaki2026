// The stressed syllable gets the length on whole songs: new songs are made with the rule's mark, and the rule is the
// singer's phrasing, so the lead lane (the piano roll) keeps lines the singer will phrase.
import { expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema';
import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, STRESS_LENGTHS_PARAM, stressGetsTheLength, type WordNote } from '../src/index.js';

const WORDS = ['and the city lights', 'is gonna break my heart', 'so I danced alone', 'with a drink in hand', 'and the speakers hum', 'like a burning sun'];

function leadLines(song: Song): WordNote[][] {
  return Object.values(song.arrangement).flatMap((s) => {
    const bars = (s.overrides as Record<string, { bars?: { notes: Record<string, { duration: number; fullWord?: string; vocaloidPhonemes?: string[] }[]> }[] }> | undefined)?.Vocal?.bars;
    if (!bars) return [];
    return [bars.flatMap((b, i) => Object.entries(b.notes).map(([at, [e]]) => ({ start: i * 4 + Number(at), duration: e!.duration, ...(e!.fullWord && { word: e!.fullWord }), ...(e!.vocaloidPhonemes && { phonemes: e!.vocaloidPhonemes }) }))).sort((a, b) => a.start - b.start)];
  });
}

function lyricsFirst(genre: string, seed: string, mark: boolean): Song {
  const bpm = genre === 'ballad' ? 76 : genre === 'edm' ? 126 : 108;
  const fresh = freshGenerateParams({ genre, key: 'E', bpm, seed });
  const { [STRESS_LENGTHS_PARAM]: _, ...before } = fresh.params ?? {};
  const base = orchestrate(mark ? fresh : { ...fresh, params: before });
  let k = 0;
  return applyLyricsFirst(base, Object.fromEntries(lyricsFirstParts(generatorParams(base)).map((p) => [p.part, Array.from({ length: p.lines }, () => WORDS[k++ % WORDS.length]!)])));
}

const changed = (lines: WordNote[][]) => lines.filter((l) => stressGetsTheLength(l, '4/4').some((n, i) => n !== l[i])).length;

it('new songs carry the mark, and their piano roll keeps the melody as written (the singer phrases it, apps/brain sing/plan.ts)', () => {
  let written = 0;
  for (const genre of ['brightPop', 'edm', 'ballad', 'latin', 'rock']) for (const seed of ['s1', 's2']) {
    const song = lyricsFirst(genre, seed, true);
    expect(generatorParams(song).params?.[STRESS_LENGTHS_PARAM]).toBe(true);
    written += changed(leadLines(song));
  }
  expect(written).toBeGreaterThan(0);
}, 600000);
