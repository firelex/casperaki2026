// The fill vocabulary (owner 2026-12-02: fills "kinda repetitive ... a great variety so they don't sound the same
// everywhere").
import { describe, expect, it } from 'vitest';
import { createRng } from '@casperaki/music-theory';
import { FOUR_FOUR } from '@casperaki/song-schema';

import { orchestrate } from '../src/index.js';
import { SongFills } from '../src/arrangement-polish/fill-vocabulary.js';

const fillsOf = (song: ReturnType<typeof orchestrate>) =>
  Object.values(song.arrangement).flatMap((seg) =>
    Object.values((seg.fills as Record<string, { patterns?: Record<string, Record<string, string>> }>).Drums?.patterns ?? {}),
  );

describe('fill vocabulary', () => {
  it('a song never plays the same fill twice', () => {
    for (const genre of ['brightPop', 'edm', 'schlager', 'rock', 'latin', 'organicVibes', 'casperakiPop']) {
      for (const seed of ['v1', 'v2', 'v3']) {
        const keys = fillsOf(orchestrate({ genre, key: 'C', bpm: 120, seed })).map((f) => JSON.stringify(Object.entries(f).sort()));
        expect(new Set(keys).size, `${genre} ${seed}`).toBe(keys.length);
      }
    }
  });

  it('a song draws from a palette of a few figures; songs differ', () => {
    const palettes = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((seed) => new SongFills(FOUR_FOUR, createRng(seed), 'electronic').figures.join(','));
    for (const p of palettes) expect(p.split(',').length).toBeGreaterThanOrEqual(4);
    expect(new Set(palettes).size).toBeGreaterThan(3);
    for (const seed of ['c1', 'c2', 'c3', 'c4']) {
      expect(new SongFills(FOUR_FOUR, createRng(seed), 'live').figures).toContain('tomRun');
      expect(new SongFills(FOUR_FOUR, createRng(seed), 'electronic').figures).toContain('roll');
    }
  });

  it('fills stay inside their window and their size: small at most a beat, electronic big at most three', () => {
    const fills = new SongFills(FOUR_FOUR, createRng('sizes'), 'electronic');
    for (let i = 0; i < 40; i++) {
      for (const [size, maxBeats] of [['small', 1], ['medium', 2], ['big', 3]] as const) {
        for (const grid of Object.values(fills.next(size))) {
          expect(grid).toHaveLength(32);
          expect(grid.search(/[x0]/u)).toBeGreaterThanOrEqual(32 - maxBeats * 8);
        }
      }
    }
  });

  it('a fill on the backbeat takes over the snares and clap in its window (no doubled backbeat)', () => {
    const fills = new SongFills(FOUR_FOUR, createRng('backbeat'), 'electronic');
    let seen = 0;
    for (let i = 0; i < 60; i++) {
      const f = fills.next('medium');
      const hitting = ['snareDrum1', 'snareDrum2', 'clap'].filter((l) => f[l]?.includes('x'));
      if (hitting.length === 0 || !f['snareDrum1'] || !f['snareDrum2'] || !f['clap']) continue;
      const from = f[hitting[0]!]!.search(/[x0]/u);
      for (const l of ['snareDrum1', 'snareDrum2', 'clap']) expect(f[l]!.slice(from)).toMatch(/^[x0]+$/u);
      seen++;
    }
    expect(seen).toBeGreaterThan(10);
  });
});
