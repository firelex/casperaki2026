// Drums in 3/4 and 6/8 (docs/superpowers/plans/2026-12-19-three-four-six-eight, task 4): the metre banks (written by
// us, judged by the owner by ear), the drum lane on the metre's grid (24 legacy / 144 fine steps a bar), kit fills and
// build rolls inside the metre's bars, the floor override on the metre's pulses.
import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';
import { beatsPerBar, drumStepsPerBar, FOUR_FOUR, GenreSchema, type TimeSignature } from '@casperaki/song-schema';

import { buildRiseRoll } from '../src/arrangement-polish/edm-builds.js';
import { figureFill, SongFills, withAccents } from '../src/arrangement-polish/fill-vocabulary.js';
import { synthesizeFloorPattern } from '../src/arrangement-polish/overrides.js';
import { generateChords } from '../src/chords/index.js';
import { freshParamsOfGenre, generatorContext } from '../src/context.js';
import { generateDrumPattern } from '../src/patterns/drums.js';
import { DRUM_METRE_FEELS, DRUM_METRE_STYLES, drumMetreFeels, metreBlueprintBars, metreDrumBank, songDrumMetreFeels } from '../src/patterns/drums-metre.js';

/** The listening and wind-down kinds' feels: no full kit (no kick, or no snare), as their common-time drums. */
const SOFT_CHILDREN_FEELS = ['children-shaker', 'children-lullaby'] as const;
import { generateSongStructure } from '../src/structure/index.js';

const METRES = ['3/4', '6/8'] as const;
const SNARES = new Set(['snareDrum1', 'snareDrum2', 'rim']);

function structureIn(genre: string, ts: TimeSignature, seed: string) {
  const ctx = generatorContext(freshParamsOfGenre({ genre, key: 'C', bpm: 92, seed, timeSignature: ts as '3/4', allowAnyMetre: true }));
  expect(ctx.timeSignature).toBe(ts);
  return { ctx, structure: generateChords(ctx, generateSongStructure(ctx)) };
}

describe('the metre drum banks', () => {
  it('every 6/8 pattern has its kick on step 0 and a snare on step 12 (eighth 4) in every bar (but the soft children\'s feels)', () => {
    for (const feel of DRUM_METRE_FEELS['6/8'].filter((f) => !(SOFT_CHILDREN_FEELS as readonly string[]).includes(f))) {
      for (const [i, bp] of metreDrumBank('6/8', feel).entries()) {
        const bars = metreBlueprintBars('6/8', bp);
        for (let b = 0; b < bars; b++) {
          const at = (lane: string, step: number) => (bp[lane] ?? []).some((p) => Math.round(p * 8) === b * 24 + step);
          expect(at('bassDrum1', 0), `${feel} #${i} bar ${b} kick`).toBe(true);
          expect([...SNARES].some((l) => at(l, 12)), `${feel} #${i} bar ${b} snare`).toBe(true);
        }
      }
    }
  });

  it('every 3/4 pattern has its kick on 1 and a hit on 2 and on 3 (oom-pah-pah) in every bar (but the soft children\'s feels)', () => {
    for (const feel of DRUM_METRE_FEELS['3/4'].filter((f) => !(SOFT_CHILDREN_FEELS as readonly string[]).includes(f))) {
      for (const [i, bp] of metreDrumBank('3/4', feel).entries()) {
        const bars = metreBlueprintBars('3/4', bp);
        for (let b = 0; b < bars; b++) {
          const lanesAt = (beat: number) => Object.entries(bp).filter(([l, ps]) => l !== 'bassDrum1' && ps.includes(b * 3 + beat)).length;
          expect(bp['bassDrum1']!.includes(b * 3), `${feel} #${i} bar ${b} kick`).toBe(true);
          expect(lanesAt(1) > 0 && lanesAt(2) > 0, `${feel} #${i} bar ${b}`).toBe(true);
        }
      }
    }
  });

  it("the soft children's feels: listening a shaker in every bar and a clap at most; wind-down a shaker in every bar and a kick on the downbeat at most", () => {
    const only = { 'children-shaker': ['shaker', 'clap'], 'children-lullaby': ['shaker', 'bassDrum1'] } as const;
    for (const ts of METRES) {
      for (const feel of SOFT_CHILDREN_FEELS) {
        for (const [i, bp] of metreDrumBank(ts, feel).entries()) {
          expect(Object.keys(bp).filter((l) => !(only[feel] as readonly string[]).includes(l)), `${ts} ${feel} #${i}`).toEqual([]);
          for (let b = 0; b < metreBlueprintBars(ts, bp); b++) expect(bp['shaker']!.some((p) => p >= b * 3 && p < (b + 1) * 3), `${ts} ${feel} #${i} bar ${b} shaker`).toBe(true);
          if (feel === 'children-lullaby') expect(bp['bassDrum1']!.includes(0), `${ts} ${feel} #${i} kick`).toBe(true);
        }
      }
    }
    expect(drumMetreFeels('children', '3/4')).toEqual(['children']);
    expect(songDrumMetreFeels('children', 'childrenListening', '6/8')).toEqual(['children-shaker']);
    expect(songDrumMetreFeels('children', 'childrenWindDown', '3/4')).toEqual(['children-lullaby']);
    expect(songDrumMetreFeels('ballad', undefined, '3/4')).toEqual(drumMetreFeels('ballad', '3/4'));
  });

  it('each feel has 1-bar and 2-bar forms, every hit inside its bars', () => {
    for (const ts of METRES) {
      for (const feel of DRUM_METRE_FEELS[ts]) {
        const bank = metreDrumBank(ts, feel);
        expect(new Set(bank.map((bp) => metreBlueprintBars(ts, bp)))).toEqual(new Set([1, 2]));
        for (const bp of bank) for (const ps of Object.values(bp)) for (const p of ps) expect(p).toBeLessThan(metreBlueprintBars(ts, bp) * beatsPerBar(ts));
      }
    }
  });

  it('every base genre names its feels in both metres; a genre without an entry throws', () => {
    for (const genre of GenreSchema.options) {
      for (const ts of METRES) {
        const feels = drumMetreFeels(genre, ts);
        expect(feels.length, `${genre} ${ts}`).toBeGreaterThan(0);
        for (const f of feels) expect(DRUM_METRE_FEELS[ts]).toContain(f);
      }
    }
    expect(Object.keys(DRUM_METRE_STYLES).sort()).toEqual([...GenreSchema.options].sort());
    expect(() => drumMetreFeels('casperakiPop', '3/4')).toThrow(/no 3\/4 drum feels for genre "casperakiPop"/);
    expect(() => drumMetreFeels('ballad', FOUR_FOUR)).toThrow(/4\/4/);
  });
});

describe('the drum lane in 3/4 and 6/8', () => {
  it('a 3/4 ballad drum lane has 24-step (legacy) or 144-step (fine) bars throughout', () => {
    for (const seed of ['w1', 'w2', 'w3', 'w4', 'w5']) {
      const { ctx, structure } = structureIn('ballad', '3/4', seed);
      for (const segment of structure) {
        const pattern = generateDrumPattern(ctx, segment, ['drums'])!;
        expect(pattern.bars).toHaveLength(segment.bars.length);
        const keys = pattern.bars.flatMap((bar) => Object.keys(bar.notes).filter((k) => (bar.notes as Record<string, unknown[]>)[k]!.length > 0));
        expect(keys.length, `${seed} ${segment.name}`).toBeGreaterThan(0);
        for (const k of keys) {
          const beat = Number.parseFloat(k);
          expect(beat, `${seed} ${segment.name} ${k}`).toBeLessThan(3);
          expect(Number.isInteger(beat * 8) || Number.isInteger(beat * 48), k).toBe(true);
        }
      }
    }
  });

  it('a 6/8 song of every base genre draws its drums from the 6/8 banks (kick on 0, snare on 1.5 in every bar)', () => {
    for (const genre of GenreSchema.options) {
      const { ctx, structure } = structureIn(genre, '6/8', `j-${genre}`);
      const segment = structure[0]!;
      const pattern = generateDrumPattern(ctx, segment, ['drums'])!;
      for (const bar of pattern.bars) {
        const at = (beat: string) => ((bar.notes as Record<string, { note: number }[]>)[beat] ?? []).map((e) => e.note);
        expect(at('0.0'), genre).toContain(36);
        expect(at('1.5').some((n) => [38, 40, 37].includes(n)), genre).toBe(true);
        for (const k of Object.keys(bar.notes)) expect(Number.parseFloat(k)).toBeLessThan(3);
      }
    }
  });

  it('a section given 4/4 drum styles by hand in a 3/4 song is refused', () => {
    const ctx0 = generatorContext(freshParamsOfGenre({ genre: 'ballad', key: 'C', bpm: 92, seed: 's', timeSignature: '3/4', allowAnyMetre: true }));
    const structure = generateChords(ctx0, generateSongStructure(ctx0));
    const name = structure[0]!.name;
    const ctx = { ...ctx0, params: { ...ctx0.params, params: { ...ctx0.params.params, sectionDrumStyles: { [name]: ['rock'] } } } };
    expect(() => generateDrumPattern(ctx, structure[0]!, ['drums'])).toThrow(/four-beat grooves/);
  });
});

describe('kit fills in 3/4 and 6/8', () => {
  it('a fill in a 3/4 or 6/8 bar stays inside its 24 slots', () => {
    for (const ts of METRES) {
      for (const family of ['electronic', 'live', 'club'] as const) {
        for (const seed of ['f1', 'f2', 'f3']) {
          const fills = new SongFills(ts, createRng(`${seed}-${family}`), family, false, true);
          for (let i = 0; i < 20; i++) {
            for (const size of ['small', 'medium', 'big'] as const) {
              for (const grid of Object.values(fills.next(size))) expect(grid, `${ts} ${family} ${size}`).toMatch(/^[-x0ag]{24}$/u);
            }
          }
        }
      }
    }
  });

  it('a whole-bar figure fill fits a 3-beat bar; a 4-beat one does not', () => {
    expect(Object.values(figureFill('3/4', createRng('x'), 'live', 'tomRun', 3)).every((g) => g.length === 24)).toBe(true);
    expect(() => figureFill('6/8', createRng('x'), 'live', 'tomRun', 4)).toThrow(/up to 3/);
    expect(withAccents('3/4', { snareDrum1: '-'.repeat(16) + 'x0x0x0xx' }, 16)['snareDrum1']).toHaveLength(24);
  });

  it('the 4/4 fills are as before: 32 slots', () => {
    const fills = new SongFills(FOUR_FOUR, createRng('four'), 'electronic');
    for (const grid of Object.values(fills.next('big'))) expect(grid).toHaveLength(32);
  });

  it('a build roll in 3/4 or 6/8 is on the metre grid (24 or 144 steps a bar)', () => {
    for (const ts of METRES) {
      for (let i = 0; i < 30; i++) {
        const roll = buildRiseRoll(ts, createRng(`r${i}`), 4, { index: i % 3, last: i % 5 === 0 }, new Set());
        const spb = roll.stepsPerBar ?? drumStepsPerBar(ts, 'legacy');
        expect([drumStepsPerBar(ts, 'legacy'), drumStepsPerBar(ts, 'fine')]).toContain(spb);
        for (const grid of Object.values(roll.pattern)) expect(grid).toMatch(new RegExp(`^[x0]{${4 * spb}}$`));
      }
    }
  });
});

describe('the floor override by the metre', () => {
  const kicks = (ts: TimeSignature) => Object.keys(synthesizeFloorPattern(ts, 1, 4, false, 'whole')[0]!.notes).filter((k) => (synthesizeFloorPattern(ts, 1, 4, false, 'whole')[0]!.notes as Record<string, unknown[]>)[k]!.length > 0);
  it('a kick on every pulse: 4 in 4/4, 3 in 3/4, 2 in 6/8', () => {
    expect(kicks(FOUR_FOUR)).toEqual(['0.0', '1.0', '2.0', '3.0']);
    expect(kicks('3/4')).toEqual(['0.0', '1.0', '2.0']);
    expect(kicks('6/8')).toEqual(['0.0', '1.5']);
  });
});
