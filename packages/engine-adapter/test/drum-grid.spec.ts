// Drum lowering (owner 2026-12-02): every bar of a section reaches the engine (2- and 4-bar patterns, a roll every
// 4th bar), and a section whose hits sit on triplets or 64ths goes on the fine grid (192 steps a bar).
import { orchestrate } from '@casperaki/arrangement';
import { describe, expect, it } from 'vitest';

import { drumStepsPerBar, FOUR_FOUR } from '@casperaki/song-schema';

import { sectionDrumStepsPerBar, toEngineFixture } from '../src/index.js';

const DRUM_STEPS_PER_BAR = drumStepsPerBar(FOUR_FOUR, 'legacy');
const DRUM_FINE_STEPS_PER_BAR = drumStepsPerBar(FOUR_FOUR, 'fine');

type DrumsOverride = { pattern: Record<string, string>; stepsPerBar?: number };
const engineDrums = (genre: string, seed: string) => {
  const song = orchestrate({ genre, key: 'C', bpm: 110, seed } as never);
  const engine = JSON.parse(JSON.stringify(toEngineFixture(song, { brainHash: 'x', generatorParams: {} }).songJson)) as {
    arrangement: Record<string, { overrides: Record<string, unknown> }>;
  };
  return song.songStructure.map((s) => ({
    name: s.name,
    bars: s.bars.length,
    drums: engine.arrangement[s.name]?.overrides['Drums'] as DrumsOverride | undefined,
  }));
};

describe('drum lowering', () => {
  it('sectionDrumStepsPerBar: 32nds stay on 32 steps, exact triplets and 64ths need the fine grid, rounded triplets (1.667) round to 32nds as before', () => {
    const bars = (...beats: string[]) => [{ notes: Object.fromEntries(beats.map((b) => [b, [{ type: 'note', note: 42 }]])) }] as never;
    expect(sectionDrumStepsPerBar(FOUR_FOUR, bars('0.0', '0.125', '3.875'))).toBe(DRUM_STEPS_PER_BAR);
    expect(sectionDrumStepsPerBar(FOUR_FOUR, bars('0.0', '3.58333333'))).toBe(DRUM_FINE_STEPS_PER_BAR);
    expect(sectionDrumStepsPerBar(FOUR_FOUR, bars('3.9375'))).toBe(DRUM_FINE_STEPS_PER_BAR);
    expect(sectionDrumStepsPerBar(FOUR_FOUR, bars('1.667'))).toBe(DRUM_STEPS_PER_BAR);
  });

  it('a section\'s drum strings cover all its bars, so bars that differ reach the engine', () => {
    let differing = 0;
    for (const seed of ['g1', 'g2', 'g3']) {
      for (const s of engineDrums('brightPop', seed)) {
        if (!s.drums) continue;
        const spb = s.drums.stepsPerBar ?? DRUM_STEPS_PER_BAR;
        for (const grid of Object.values(s.drums.pattern)) {
          expect(grid.length, `${seed} ${s.name}`).toBe(s.bars * spb);
          const barsOf = Array.from({ length: s.bars }, (_, i) => grid.slice(i * spb, (i + 1) * spb));
          if (new Set(barsOf).size > 1) differing++;
        }
      }
    }
    expect(differing).toBeGreaterThan(0);
  });

  it('Casperaki Pop: trap verses go on the fine grid with their rolls; 192 steps a bar', () => {
    let fine = 0;
    for (const seed of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
      for (const s of engineDrums('casperakiPop', seed).filter((x) => x.name.startsWith('verse') && x.drums)) {
        if (s.drums!.stepsPerBar === undefined) continue;
        fine++;
        expect(s.drums!.stepsPerBar).toBe(DRUM_FINE_STEPS_PER_BAR);
        const hats = s.drums!.pattern['hiHatClosed1']!;
        expect(hats.length).toBe(s.bars * DRUM_FINE_STEPS_PER_BAR);
        // bar 2's roll: hits after 4& (step 168 of 192) that are not on the 32nd grid (every 6th fine step)
        const bar2 = hats.slice(DRUM_FINE_STEPS_PER_BAR, 2 * DRUM_FINE_STEPS_PER_BAR);
        const offGrid = [...bar2].map((c, i) => (c === 'x' && i >= 168 && i % 6 !== 0 ? 1 : 0)).reduce<number>((a, b) => a + b, 0);
        expect(offGrid, s.name).toBeGreaterThan(0);
      }
    }
    expect(fine).toBeGreaterThan(0);
  });
});
