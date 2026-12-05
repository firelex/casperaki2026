// The bigger chorus reverb on every Add vocal FX run that chooses its own moments (owner 2026-12-05; it was a random
// setting from 2026-12-03).
import { orchestrate } from '@casperaki/arrangement';
import { describe, expect, it } from 'vitest';

import { drawsChorusReverb } from '../src/vocalFx/vocalFxTask.js';

const song = orchestrate({ genre: 'casperakiPop', key: 'A', bpm: 120, seed: 'reverb' });
const g = song.generator!.params as Record<string, unknown>;
const lifted = { ...song, generator: { ...song.generator!, params: { ...g, params: { ...(g.params as object), vocalSendLifts: { chorus: { reverb: 4, delay: 0 } } } } } };

describe('drawsChorusReverb', () => {
  it('every run choosing its own moments switches it on', () => {
    expect(drawsChorusReverb(song, false)).toBe(true);
  });
  it('never for placed moments, a song whose choruses have a lift already, or a song not generated', () => {
    expect(drawsChorusReverb(song, true)).toBe(false);
    expect(drawsChorusReverb(lifted, false)).toBe(false);
    const { generator: _g, ...plain } = song;
    expect(drawsChorusReverb(plain as typeof song, false)).toBe(false);
  });
});
