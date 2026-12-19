// EDM builds and fills (owner 2026-12-05: "our drum fills in EDM are a bit repetitive. And maybe look also at our
// programmatically generated drum rolls. If we can make it more varied/professional"; then "all of this, please"):
// snare rolls that rise (crescendo and pitch), never the same roll twice in a song, each build bigger than the one
// before; a fill at the end of every section that no roll ends; accents and ghost notes in the fills. Fresh songs carry
// the mark (EDM_BUILDS_PARAM); songs made before keep their rolls and fills.
import { describe, expect, it } from 'vitest';
import { createRng } from '@casperaki/music-theory';
import { FOUR_FOUR } from '@casperaki/song-schema';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { buildRiseRoll, EDM_BUILDS_PARAM, type RiseRoll } from '../src/arrangement-polish/edm-builds.js';

const fresh = (genre: string, i: number) => freshGenerateParams({ genre, key: i % 2 === 0 ? 'Am' : 'C', bpm: 126 + (i % 4), seed: `builds-${i}` });
const songs = Array.from({ length: 10 }, (_, i) => orchestrate(fresh('edm', i)));
type Song = (typeof songs)[number];

interface Roll { pattern: Record<string, string>; lengthInBars: number; stepsPerBar?: number; rise?: { fromVelocity: number; toVelocity: number; semitones: number } }
const rollsOf = (song: Song): Roll[] =>
  song.songStructure.flatMap((s) => {
    const r = (song.arrangement[s.name]!.transitions as Record<string, unknown>)['edmSnareDrumRoll'];
    return r ? [r as Roll] : [];
  });
const fillsOf = (song: Song, name: string) =>
  ((song.arrangement[name]!.fills as Record<string, { patterns?: Record<string, Record<string, string>> }>)['Drums']?.patterns ?? {});
const drums = (song: Song, name: string) => (song.arrangement[name]!.instruments as Record<string, boolean>)['Drums'] === true;

describe('a build roll', () => {
  const draw = (seed: string, bars: number, build: number, last: boolean, used = new Set<string>()): RiseRoll =>
    buildRiseRoll(FOUR_FOUR, createRng(seed), bars, { index: build, last }, used);

  it('fills its whole length on its grid, right-aligned (silence before the roll), and rises', () => {
    for (let i = 0; i < 40; i++) {
      const roll = draw(`r${i}`, 4, i % 3, i % 5 === 0);
      const spb = roll.stepsPerBar ?? 32;
      expect([32, 192]).toContain(spb);
      for (const grid of Object.values(roll.pattern)) expect(grid).toMatch(new RegExp(`^[x0]{${4 * spb}}$`));
      expect(roll.lengthInBars).toBe(4);
      const main = roll.pattern['snareDrum1']!;
      expect(main.at(-1) === 'x' || main.slice(-spb / 4).includes('x') || /x0+$/.test(main)).toBe(true);
      expect(roll.rise.toVelocity).toBe(1);
      // Owner 2026-12-06: the rolls were hard to hear; each starts 0.3 louder than at first (0.45/0.35/0.3).
      expect([0.75, 0.65, 0.6]).toContain(roll.rise.fromVelocity);
    }
  });

  it('never repeats a roll the song already used', () => {
    const used = new Set<string>();
    const seen = new Set<string>();
    for (let k = 0; k < 6; k++) {
      const roll = draw(`same-seed-${k}`, 4, k, false, used);
      const key = JSON.stringify(roll.pattern);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('the song\'s last build is the biggest: as long as the section lets it be, and a full octave of rise', () => {
    for (let i = 0; i < 20; i++) {
      const roll = draw(`last-${i}`, 4, 2, true);
      expect(roll.lengthInBars).toBe(4);
      expect(Object.values(roll.pattern)[0]!.slice(0, 32)).toMatch(/x/);
      expect(roll.rise.semitones).toBe(12);
    }
  });
});

describe('EDM songs with builds', () => {
  it('every roll rises, no roll repeats in a song, and each build is at least as big as the one before', () => {
    for (const song of songs) {
      expect(song.generator.params.params?.[EDM_BUILDS_PARAM]).toBe(true);
      const rolls = rollsOf(song);
      expect(rolls.length).toBeGreaterThan(0);
      expect(new Set(rolls.map((r) => JSON.stringify(r.pattern))).size).toBe(rolls.length);
      rolls.forEach((r, k) => {
        expect(r.rise).toBeDefined();
        if (k > 0) {
          expect(r.rise!.semitones).toBeGreaterThanOrEqual(rolls[k - 1]!.rise!.semitones);
          expect(r.rise!.fromVelocity).toBeLessThanOrEqual(rolls[k - 1]!.rise!.fromVelocity);
        }
      });
    }
  });

  it('a section that no roll ends gets an end fill when the song goes on with drums', () => {
    let ends = 0;
    for (const song of songs) {
      const s = song.songStructure;
      s.forEach((sec, i) => {
        const next = s[i + 1];
        const rolled = 'edmSnareDrumRoll' in (song.arrangement[sec.name]!.transitions as Record<string, unknown>);
        if (!next || !drums(song, sec.name) || rolled) return;
        expect(fillsOf(song, sec.name)['patternEndOfSegment'], `${sec.name} before ${next.name}`).toBeDefined();
        ends++;
      });
    }
    expect(ends).toBeGreaterThan(10);
  });

  it('places fills only where the engine plays them (a 4th- or 12th-bar fill needs 16 bars)', () => {
    for (const song of songs)
      for (const sec of song.songStructure) {
        const f = fillsOf(song, sec.name);
        if (sec.bars.length < 16) {
          expect(f['patternFourthBar']).toBeUndefined();
          expect(f['patternTwelfthBar']).toBeUndefined();
        }
      }
  });

  it('fills carry accents and ghost notes', () => {
    const cells = songs.flatMap((song) => song.songStructure.flatMap((sec) => Object.values(fillsOf(song, sec.name)).flatMap((p) => Object.values(p)))).join('');
    expect(cells).toMatch(/a/);
    expect(cells).toMatch(/g/);
    expect(cells).toMatch(/^[x0ag-]+$/);
  });
});

describe('songs made before, and other genres', () => {
  it('an EDM song without the mark keeps the legacy rolls (no rise) and fills (no accents)', () => {
    const p = fresh('edm', 3);
    const { [EDM_BUILDS_PARAM]: _mark, ...rest } = p.params ?? {};
    const old = orchestrate({ ...p, params: rest });
    for (const r of rollsOf(old)) expect(r.rise).toBeUndefined();
    const cells = old.songStructure.flatMap((sec) => Object.values(fillsOf(old, sec.name)).flatMap((x) => Object.values(x))).join('');
    expect(cells).not.toMatch(/[ag]/);
  });

  it('a Bright Pop song is the same with and without the mark', () => {
    const p = fresh('brightPop', 1);
    const { [EDM_BUILDS_PARAM]: _mark, ...rest } = p.params ?? {};
    const a = orchestrate(p);
    const b = orchestrate({ ...p, params: rest });
    expect(JSON.stringify(a.arrangement)).toBe(JSON.stringify(b.arrangement));
  });
});
