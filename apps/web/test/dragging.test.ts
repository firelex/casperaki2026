import { describe, expect, it } from 'vitest';

import { fadeFromDrag, nudgedStart, reordered, trimmedEdge } from '../src/editor/sequencer/dragging';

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

describe('trimming and fading an uploaded clip', () => {
  const px = 40;
  const secPerBar = 2; // a 16th is 0.125 s
  const clip = { startSec: 1, offsetSec: 0.5, lengthSec: 4, durationSec: 6 };

  it('the left edge moves the start and the offset together, the end stays', () => {
    expect(trimmedEdge(clip, 'left', 5, px, secPerBar, false)).toEqual({ startSec: 1.25, offsetSec: 0.75, lengthSec: 3.75 });
  });
  it('the left edge cannot reach before the file start or past the end', () => {
    expect(trimmedEdge(clip, 'left', -100, px, secPerBar, false)).toEqual({ startSec: 0.5, offsetSec: 0, lengthSec: 4.5 });
    expect(trimmedEdge(clip, 'left', 1000, px, secPerBar, false).lengthSec).toBe(0.125);
  });
  it('the right edge changes the length, within the file', () => {
    expect(trimmedEdge(clip, 'right', -10, px, secPerBar, false)).toEqual({ startSec: 1, offsetSec: 0.5, lengthSec: 3.5 });
    expect(trimmedEdge(clip, 'right', 1000, px, secPerBar, false).lengthSec).toBe(5.5);
  });
  it('with Shift it moves freely', () => {
    expect(trimmedEdge(clip, 'right', -3, px, secPerBar, true).lengthSec).toBeCloseTo(3.85, 9);
  });
  it('a fade follows the drag, within its room', () => {
    expect(fadeFromDrag(0, 10, px, secPerBar, 3)).toBeCloseTo(0.5, 9);
    expect(fadeFromDrag(1, -100, px, secPerBar, 3)).toBe(0);
    expect(fadeFromDrag(1, 1000, px, secPerBar, 3)).toBe(3);
  });
});
