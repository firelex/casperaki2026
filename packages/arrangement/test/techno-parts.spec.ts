// Casperaki Techno's instrument picker (docs/74): which tracks and loops play in each section.

import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { technoParts } from '../src/selection/techno-parts.js';

const lanes = { drums: 'Drums', bass: 'Bass', pad: 'Pad', pluck: 'PluckedSynths', sequence: 'Synths' };
const names = ['intro1', 'verse1', 'preChorus1', 'bridge1', 'break1', 'preChorus2', 'bridge2', 'outro1'];
const segments = names.map((segmentName) => ({ segmentName, activeLanes: [], loopActive: false, tonalLoopActive: false }));

describe('technoParts', () => {
  for (const seed of ['a', 'b', 'c', 'd', 'e']) {
    const out = technoParts(createRng(seed), segments, lanes, true, true);
    const at = (n: string) => out.find((s) => s.segmentName === n)!;

    it(`seed ${seed}: the DJ intro and outro are the beat and the drum loop, no tonal loop or chords`, () => {
      for (const n of ['intro1', 'outro1']) {
        expect(at(n).activeLanes).toContain('Drums');
        expect(at(n).loopActive).toBe(true);
        expect(at(n).tonalLoopActive).toBe(false);
        expect(at(n).activeLanes).not.toContain('Pad');
        expect(at(n).activeLanes).not.toContain('PluckedSynths');
      }
    });

    it(`seed ${seed}: the drop has drums, bass, stab and both loops; the breakdown no kick and no bass`, () => {
      expect(at('bridge1').activeLanes).toEqual(expect.arrayContaining(['Drums', 'Bass', 'PluckedSynths']));
      expect(at('bridge1').loopActive && at('bridge1').tonalLoopActive).toBe(true);
      expect(at('break1').activeLanes).not.toContain('Drums');
      expect(at('break1').activeLanes).not.toContain('Bass');
      expect(at('break1').tonalLoopActive).toBe(true);
    });

    it(`seed ${seed}: repeated sections play the same parts, and every track plays somewhere`, () => {
      expect(at('bridge2')).toEqual({ ...at('bridge1'), segmentName: 'bridge2' });
      expect(at('preChorus2')).toEqual({ ...at('preChorus1'), segmentName: 'preChorus2' });
      const used = new Set(out.flatMap((s) => s.activeLanes));
      for (const l of Object.values(lanes)) expect(used.has(l)).toBe(true);
    });
  }

  it('sets no loop flags for loops the song does not have', () => {
    const out = technoParts(createRng('x'), segments, lanes, false, false);
    expect(out.every((s) => !s.loopActive && !s.tonalLoopActive)).toBe(true);
  });

  it('throws on a section type it has no rule for', () => {
    expect(() => technoParts(createRng('x'), [{ segmentName: 'solo1', activeLanes: [], loopActive: false, tonalLoopActive: false }], lanes, true, true)).toThrow(/no rule/);
  });
});
