// Owner 2026-12-08: "We shouldn't incrementally adjust the pattern - always go back to the original pattern and adjust
// when the melody/rhythm changes." A melody edit re-makes the parts that follow the melody from their original pattern.
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate } from '../src/index.js';
import { followsMelodyTrack } from '../src/arrangement-polish/follow-melody.js';

const LINES = ['I left the porch light on for you', 'The city sleeps but I am wide awake', 'Your name is on my lips again', 'We danced until the morning came'];
const worded = (song: Song) => applyLyricsFirst(song, Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => LINES[i % 4]!)])));
const part = (song: Song, track: string) => Object.fromEntries(Object.entries(song.arrangement).map(([n, a]) => [n, a.overrides[track] ?? null]));

describe('a melody edit re-makes the parts that follow the melody', () => {
  const song = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'D', bpm: 120, seed: 'refollow' }));
  const written = worded(song);
  const fresh = orchestrate(generatorParams(written));
  const followers = written.instrumentDefinitions.map((d) => d.name).filter((t) => followsMelodyTrack(fresh, t));

  it('the following parts are as the generator makes them, adjusted to the new melody', () => {
    expect(followers.length).toBeGreaterThan(0);
    for (const t of followers) expect(part(written, t), t).toEqual(part(fresh, t));
  });

  it('at least one following part changed with the melody; drums and bass did not', () => {
    expect(followers.some((t) => JSON.stringify(part(written, t)) !== JSON.stringify(part(song, t)))).toBe(true);
    for (const t of ['Drums', 'Bass']) expect(part(written, t)).toEqual(part(song, t));
  });
});
