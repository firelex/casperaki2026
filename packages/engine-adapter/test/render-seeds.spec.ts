// A song's kept random seeds reach the engine (owner 2026-12-02: "I'd like to be able to render this song as
// rendered"); a song without them sends none.
import { describe, expect, it } from 'vitest';
import { orchestrate } from '@casperaki/arrangement';
import { parseSong } from '@casperaki/song-schema';

import { toEngineFixture } from '../src/index.js';

describe('renderSeeds', () => {
  const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'render-seeds' });
  it('passes kept seeds through to the engine song', () => {
    const seeds = { main: 49104627358411, velocity: 141962970762848, timing: 99981824748568 };
    const fixture = toEngineFixture(parseSong({ ...song, renderSeeds: seeds }), { brainHash: 'x' });
    expect((fixture.songJson as Record<string, unknown>).renderSeeds).toEqual(seeds);
  });
  it('sends none for a song without them', () => {
    const fixture = toEngineFixture(song, { brainHash: 'x' });
    expect('renderSeeds' in (fixture.songJson as Record<string, unknown>)).toBe(false);
  });
  it('refuses seeds outside the engine\'s range', () => {
    expect(() => parseSong({ ...song, renderSeeds: { main: 0, velocity: 1, timing: 1 } })).toThrow();
  });
});
