import { describe, expect, it } from 'vitest';

import { nudgedStart, reordered } from '../src/editor/sequencer/dragging';

describe('dragging uploaded clips and tracks', () => {
  // 120 bpm: a bar is 2 s, a 16th 0.125 s; 40 px per bar
  const px = 40;
  const secPerBar = 2;

  it('nudgedStart snaps to sixteenths', () => {
    expect(nudgedStart(1, 3, px, secPerBar, false)).toBe(1.125); // 3 px = 0.15 s -> 1.15 -> 1.125
    expect(nudgedStart(1.03, 0, px, secPerBar, false)).toBe(1); // an unsnapped start snaps when moved
  });

  it('nudgedStart moves freely with shift', () => {
    expect(nudgedStart(1, 3, px, secPerBar, true)).toBeCloseTo(1.15, 9);
  });

  it('nudgedStart can go below zero', () => {
    expect(nudgedStart(0.25, -20, px, secPerBar, false)).toBe(-0.75);
  });

  it('reordered moves one track', () => {
    expect(reordered(['A', 'B', 'C', 'D'], 'A', 2)).toEqual(['B', 'C', 'A', 'D']);
    expect(reordered(['A', 'B', 'C', 'D'], 'D', 0)).toEqual(['D', 'A', 'B', 'C']);
    expect(reordered(['A', 'B', 'C'], 'B', 9)).toEqual(['A', 'C', 'B']);
    expect(() => reordered(['A'], 'X', 0)).toThrow(/X/u);
  });
});
