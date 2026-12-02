// Organic Vibes' own rules (owner 2026-12-02: "fix organic vibes in the same way as we fixed bright pop"; docs/75):
// Bright Pop's picker by role with an acoustic roster, its own library grooves, a relaxed bass fitted to the kick.
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { fitsKick } from '../src/patterns/bass-fit.js';

const songs = Array.from({ length: 40 }, (_, i) => orchestrate(freshGenerateParams({ genre: 'organicVibes', key: ['C', 'Am', 'G', 'E'][i % 4]!, bpm: 80 + (i % 29), seed: `organic-${i}` })));
type Song = (typeof songs)[number];
type Bars = { notes: Record<string, { type: string; note?: number }[]> }[];
const bars = (song: Song, section: string, lane: string) => (song.arrangement[section]!.overrides[lane] as { bars: Bars } | undefined)?.bars;
const parts = (song: Song, section: string) => Object.keys(song.arrangement[section]!.overrides).filter((l) => !/Vocal|Backing/.test(l));
const onsets = (b: Bars, kick: boolean) =>
  [...new Set(b.slice(0, 2).flatMap((bar, j) => Object.entries(bar.notes).filter(([, es]) => !kick || es.some((e) => e.note === 36 || e.note === 35)).map(([k]) => Math.round((j * 4 + Number(k)) * 8) / 8)))].sort((a, c) => a - c);
const melodic = (song: Song, section: string) => parts(song, section).filter((l) => l !== 'Drums' && l !== 'Bass');

describe('Organic Vibes (new songs)', () => {
  it('an acoustic roster: one pad, a guitar and/or a piano, never two of a kind, no plucks or leads', () => {
    for (const song of songs) {
      const types = song.instrumentDefinitions.map((d) => String(d.lowLevelType)).filter((t) => t !== 'Vocal');
      expect(types.filter((t) => t.startsWith('keys')).length).toBeLessThanOrEqual(1);
      expect(types.filter((t) => /Guitars/.test(t)).length).toBeLessThanOrEqual(1);
      expect(types.filter((t) => /Pad$/.test(t)).length).toBe(1);
      expect(types.filter((t) => t.startsWith('leadSynths') || t === 'synthsPlucked')).toEqual([]);
      expect(types.some((t) => t.startsWith('keys') || /Guitars/.test(t)), 'a harmony instrument').toBe(true);
    }
  });

  it('the bass sits with the kick', () => {
    let checked = 0;
    let off = 0;
    for (const song of songs) {
      for (const s of song.songStructure) {
        const d = bars(song, s.name, 'Drums');
        const b = bars(song, s.name, 'Bass');
        if (!d || !b) continue;
        checked++;
        if (!fitsKick(onsets(b, false), onsets(d, true), 'pop')) off++;
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(off / checked).toBeLessThan(0.01);
  });

  it('a lean verse and a fuller chorus (at most five melodic parts); the pad under the guitar; every track plays somewhere', () => {
    for (const song of songs) {
      const verse = song.songStructure.find((s) => s.name.startsWith('verse'));
      const chorus = song.songStructure.find((s) => s.name.startsWith('chorus'));
      // (the pad joins a guitar wherever it plays, owner 2026-12-02: a guitar-only song's verse matches its chorus in size)
      const guitar = song.instrumentDefinitions.some((d) => /Guitars/.test(String(d.lowLevelType)));
      if (verse && chorus && guitar) expect(parts(song, chorus.name).length).toBeGreaterThanOrEqual(parts(song, verse.name).length);
      else if (verse && chorus) expect(parts(song, chorus.name).length).toBeGreaterThan(parts(song, verse.name).length);
      if (guitar) for (const s of song.songStructure) if (parts(song, s.name).includes('Guitar')) expect(parts(song, s.name)).toContain('Pad');
      for (const s of song.songStructure) expect(melodic(song, s.name).length).toBeLessThanOrEqual(5);
      const used = new Set(song.songStructure.flatMap((s) => parts(song, s.name)));
      expect(song.instrumentDefinitions.map((d) => d.name).filter((n) => !/^(Vocal|Backing|Loop)/.test(n) && !used.has(n))).toEqual([]);
    }
  });

  it('an Organic Vibes song made before keeps the legacy rules', () => {
    const old = orchestrate({ genre: 'organicVibes', key: 'C', bpm: 90, seed: 'organic-0' });
    expect(JSON.stringify(old.generator?.params)).not.toContain('baseRecipe');
  });
});
