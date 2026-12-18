// The children's genre draws one of its three kinds per fresh song, and moves the tempo into the kind's range.
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS, tempoRangeForGenre } from '@casperaki/song-schema';

import { freshGenerateParams } from '../src/index.js';

const draw = (genre: string, bpm: number, i: number) => freshGenerateParams({ genre, key: 'C', bpm, seed: `kind-${i}` } as never);

describe("children's kinds", () => {
  it('each kind is drawn 80 to 120 times in 300 songs, never plain children, bpm inside the kind range', () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 300; i++) {
      const p = draw('children', 100, i);
      counts[p.genre] = (counts[p.genre] ?? 0) + 1;
      const r = tempoRangeForGenre(p.genre)!;
      expect(p.bpm).toBeGreaterThanOrEqual(r.min);
      expect(p.bpm).toBeLessThanOrEqual(r.max);
    }
    expect(Object.keys(counts).sort()).toEqual([...CHILDREN_KINDS].sort());
    for (const k of CHILDREN_KINDS) {
      expect(counts[k]).toBeGreaterThanOrEqual(80);
      expect(counts[k]).toBeLessThanOrEqual(120);
    }
  });

  it('moves a bpm outside the kind range inside it and keeps one already inside', () => {
    let action = 0;
    for (let i = 0; i < 300; i++) {
      const low = draw('children', 70, i);
      if (low.genre === 'childrenAction') {
        action++;
        expect(low.bpm).toBeGreaterThanOrEqual(100);
        expect(low.bpm).toBeLessThanOrEqual(126);
        expect(Number.isInteger(low.bpm)).toBe(true);
      }
      if (low.genre === 'childrenWindDown') expect(low.bpm).toBe(70);
    }
    expect(action).toBeGreaterThan(0);
  });

  it('never changes the bpm of bright pop, and draws the same variants as before', () => {
    const before = ['casperakiPopBubblegum', 'brightPop', 'casperakiPopBubblegum', 'brightPop', 'brightPop', 'casperakiPopCandidate', 'casperakiPop', 'casperakiPopCandidate', 'casperakiPopCandidate', 'casperakiPopCandidate', 'brightPop', 'brightPop'];
    before.forEach((genre, i) => {
      const p = draw('brightPop', 100, i);
      expect(p.genre).toBe(genre);
      expect(p.bpm).toBe(100);
    });
  });
});
