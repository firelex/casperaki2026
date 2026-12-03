// The bigger chorus reverb as a random Add vocal FX setting (owner 2026-12-03: "Make it a randomly selected FX vocal
// effect setting").
import { orchestrate } from '@casperaki/arrangement';
import { describe, expect, it } from 'vitest';

import { drawsChorusReverb } from '../src/vocalFx/vocalFxTask.js';

const song = orchestrate({ genre: 'casperakiPop', key: 'A', bpm: 120, seed: 'reverb' });
const g = song.generator!.params as Record<string, unknown>;
const lifted = { ...song, generator: { ...song.generator!, params: { ...g, params: { ...(g.params as object), vocalSendLifts: { chorus: { reverb: 4, delay: 0 } } } } } };

describe('drawsChorusReverb', () => {
  it('about half the runs draw it, the same for a resumed run', () => {
    const draws = Array.from({ length: 200 }, (_, i) => drawsChorusReverb(song, `/tasks/${i}/fx`, false));
    const on = draws.filter(Boolean).length;
    expect(on).toBeGreaterThan(70);
    expect(on).toBeLessThan(130);
    expect(drawsChorusReverb(song, '/tasks/7/fx', false)).toBe(draws[7]);
  });
  it('never for placed moments or a song whose choruses have a lift already', () => {
    for (let i = 0; i < 50; i++) {
      expect(drawsChorusReverb(song, `/tasks/${i}/fx`, true)).toBe(false);
      expect(drawsChorusReverb(lifted, `/tasks/${i}/fx`, false)).toBe(false);
    }
  });
});
