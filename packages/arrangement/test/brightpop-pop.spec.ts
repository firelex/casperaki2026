// Bright Pop's own rules (owner 2026-12-02: "review the instrument picker and pattern generator as we did for EDM and
// make sure they make sense, are flexible and complete and the instruments talk to each other ... bright pop will be
// wider/more generic"; docs/73-bright-pop.md). Fresh songs carry the mark (freshGenerateParams); older ones keep the
// legacy rules.
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { freshParamsOfGenre } from '../src/context.js';
import { fitsKick } from '../src/patterns/bass-fit.js';

// Plain Bright pop only: half the fresh Bright pop songs draw one of its variants (Casperaki Pop, Bubblegum, Candidate;
// bright-pop-variants.spec.ts), which keep their own rules. The variant changes only the genre, so these are the same
// 60 songs as before, made as plain Bright pop (freshParamsOfGenre draws no variant).
const songs = Array.from({ length: 60 }, (_, i) => orchestrate(freshParamsOfGenre({ genre: 'brightPop', key: ['C', 'Am', 'G', 'E'][i % 4]!, bpm: 100 + (i % 30), seed: `pop-${i}` })));
type Song = (typeof songs)[number];
type Bars = { notes: Record<string, { type: string; note?: number }[]> }[];
const bars = (song: Song, section: string, lane: string) => (song.arrangement[section]!.overrides[lane] as { bars: Bars } | undefined)?.bars;
const parts = (song: Song, section: string) => Object.keys(song.arrangement[section]!.overrides).filter((l) => !/Vocal|Backing/.test(l));
const typeOf = (song: Song, lane: string) => String(song.instrumentDefinitions.find((d) => d.name === lane)?.lowLevelType ?? '');
const onsets = (b: Bars, kick: boolean) =>
  [...new Set(b.slice(0, 2).flatMap((bar, j) => Object.entries(bar.notes).filter(([, es]) => !kick || es.some((e) => e.note === 36 || e.note === 35)).map(([k]) => Math.round((j * 4 + Number(k)) * 8) / 8)))].sort((a, c) => a - c);
const melodic = (song: Song, section: string) => parts(song, section).filter((l) => l !== 'Drums' && l !== 'Bass');

describe('Bright Pop (new songs)', () => {
  it('never two keyboards, two guitars or two pads; at most one lead and no brass', () => {
    for (const song of songs) {
      const types = song.instrumentDefinitions.map((d) => String(d.lowLevelType)).filter((t) => t !== 'Vocal');
      expect(types.filter((t) => t.startsWith('keys')).length).toBeLessThanOrEqual(1);
      expect(types.filter((t) => /Guitars/.test(t)).length).toBeLessThanOrEqual(1);
      expect(types.filter((t) => /Pad$/.test(t)).length).toBe(1);
      expect(types.filter((t) => t.startsWith('leadSynths')).length).toBeLessThanOrEqual(1);
      expect(types.filter((t) => t.startsWith('popBrass'))).toEqual([]);
      expect(types.some((t) => t.startsWith('keys') || /Guitars/.test(t)), 'a harmony instrument').toBe(true);
    }
  });

  it('the bass sits with the kick (locked with most kicks or clear of them, never flamming)', () => {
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
    expect(checked).toBeGreaterThan(300);
    // the legacy drum overrides (library grooves) may still move a kick after the bass is chosen: allow a stray one
    expect(off / checked).toBeLessThan(0.01);
  });

  it('roles: a lean verse, a fuller chorus (at most five melodic parts), a lead only in chorus or bridge', () => {
    for (const song of songs) {
      const verses = song.songStructure.filter((s) => s.name.startsWith('verse'));
      const choruses = song.songStructure.filter((s) => s.name.startsWith('chorus'));
      for (const v of verses) {
        expect(parts(song, v.name)).toEqual(expect.arrayContaining(['Drums', 'Bass']));
        expect(melodic(song, v.name).filter((l) => typeOf(song, l).startsWith('leadSynths'))).toEqual([]);
      }
      for (const c of choruses) expect(melodic(song, c.name).length).toBeLessThanOrEqual(5);
      if (verses.length && choruses.length) expect(parts(song, choruses[0]!.name).length).toBeGreaterThan(parts(song, verses[0]!.name).length);
    }
  });

  it('every track plays somewhere', () => {
    for (const song of songs) {
      const used = new Set(song.songStructure.flatMap((s) => parts(song, s.name)));
      expect(song.instrumentDefinitions.map((d) => d.name).filter((n) => !/^(Vocal|Backing|Loop)/.test(n) && !used.has(n))).toEqual([]);
    }
  });

  it('draws its groove from three families: Bright Pop\'s library, the Casperaki Pop grooves, the Bubblegum grooves', () => {
    const shapes = new Set<string>();
    for (const song of songs) {
      const v = song.songStructure.find((s) => s.name.startsWith('verse'));
      const d = v && bars(song, v.name, 'Drums');
      if (!d) continue;
      const k = onsets(d, true);
      shapes.add(k.join(',') === '0,1,2,3,4,5,6,7' ? 'four' : k.length <= 3 ? 'sparse' : 'syncopated');
    }
    expect([...shapes].sort()).toEqual(['four', 'sparse', 'syncopated']);
  });

  it('a Bright Pop song made before keeps the legacy rules', () => {
    const old = orchestrate({ genre: 'brightPop', key: 'C', bpm: 116, seed: 'pop-0' });
    expect(JSON.stringify(old.generator?.params)).not.toContain('baseRecipe');
    expect(JSON.stringify(songs[0]!.generator?.params)).toContain('"baseRecipe":true');
  });
});
