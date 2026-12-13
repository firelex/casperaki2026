// Fresh songs keep their real songs' pickups (owner 2026-12-13): a sung section may start up to two beats before its
// first bar, its pickup stored in its bar 0 under a negative beat, as the legacy app stored it.
import { describe, expect, it } from 'vitest';

import { SongSchema } from '@casperaki/song-schema';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, sungSections } from '../src/index.js';
import { SECTION_PICKUPS_PARAM } from '../src/vocals/recut.js';

const OWN: Record<string, readonly string[]> = {
  verse: ['And the night is young and wild', 'running through the open street', 'and I never want to stop', 'dancing to the city beat'],
  preChorus: ['So I can feel it coming', 'Tell me that you need me', 'and do not let me go now', 'I will keep it moving'],
  chorus: ['And I hold you closer tonight', 'Give it all you got', 'Take it to the top', 'Love me like you mean it'],
  bridge: ['And we turn it up and let it play', 'I will find you in the dark', 'Show me how to make it right', 'Call me when you feel the spark'],
};

/** The sung sections' pickup beats (negative beat keys in bar 0 of the lead), by section. */
function pickupsOf(genre: string, seed: string) {
  const fresh = freshGenerateParams({ genre, key: 'C', bpm: 100, seed });
  expect(fresh.params?.[SECTION_PICKUPS_PARAM]).toBe(true);
  const o = orchestrate(fresh);
  const words = Object.fromEntries(lyricsFirstParts(generatorParams(o)).map((p) => {
    const own = OWN[p.part.replace(/\d+$/u, '')] ?? OWN.verse!;
    return [p.part, Array.from({ length: p.lines }, (_, i) => own[i % own.length]!)];
  }));
  const song = applyLyricsFirst(o, words);
  SongSchema.parse(song);
  return { song, pickups: sungSections(song).map((s) => ({ name: s.name, beats: Object.keys(song.arrangement[s.name]!.overrides.Vocal!.bars![0]!.notes).map(Number).filter((b) => b < 0) })) };
}

describe('a fresh song keeps its real songs\' pickups', () => {
  it.each([['brightPop', 'a'], ['brightPop', 'b'], ['ballad', 'a'], ['latin', 'a']])('%s (seed %s): sections opening on a weak word may start before their bar', (genre, seed) => {
    const { song, pickups } = pickupsOf(genre, seed);
    expect(pickups.every((p) => p.beats.every((b) => b >= -2))).toBe(true);
    // the song's first section never starts before the song
    expect(pickups.find((p) => p.name === song.songStructure[0]!.name)?.beats ?? []).toEqual([]);
  }, 180_000);
  it('some sections take one', () => {
    const all = [['brightPop', 'a'], ['brightPop', 'b'], ['ballad', 'a'], ['latin', 'a']].flatMap(([g, s]) => pickupsOf(g!, s!).pickups);
    expect(all.some((p) => p.beats.length > 0)).toBe(true);
  }, 400_000);
});
