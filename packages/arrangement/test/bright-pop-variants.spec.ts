// Owner 2026-12-07: Casperaki Pop, Bubblegum and Candidate are styles Bright pop picks by chance, a whole style per
// song: plain Bright pop in half the songs, each of the three in a sixth.
import { describe, expect, it } from 'vitest';

import { freshGenerateParams } from '../src/context.js';

const fresh = (genre: string, seed: string) => freshGenerateParams({ genre, key: 'C', bpm: 120, seed }).genre;

describe('a fresh Bright pop song', () => {
  const seeds = Array.from({ length: 1200 }, (_, i) => `s${i}`);
  const picks = seeds.map((s) => fresh('brightPop', s));

  it('is plain Bright pop in about half the songs and each variant in about a sixth', () => {
    const share = (g: string) => picks.filter((p) => p === g).length / picks.length;
    expect(new Set(picks)).toEqual(new Set(['brightPop', 'casperakiPop', 'casperakiPopBubblegum', 'casperakiPopCandidate']));
    expect(share('brightPop')).toBeGreaterThan(0.45);
    expect(share('brightPop')).toBeLessThan(0.55);
    for (const v of ['casperakiPop', 'casperakiPopBubblegum', 'casperakiPopCandidate']) {
      expect(share(v)).toBeGreaterThan(0.13);
      expect(share(v)).toBeLessThan(0.2);
    }
  });

  it('gets the same style again from the same seed', () => {
    expect(seeds.slice(0, 50).map((s) => fresh('brightPop', s))).toEqual(picks.slice(0, 50));
  });

  it('leaves other genres, and Casperaki Pop picked by name, as they were chosen', () => {
    for (const g of ['casperakiPop', 'edm', 'casperakiTechno', 'organicVibes']) expect(fresh(g, 's1')).toBe(g);
  });
});
