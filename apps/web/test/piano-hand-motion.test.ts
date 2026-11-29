// The hand's motion over the keys (the learn view): where it is, and which fingers press how far.

import { describe, expect, it } from 'vitest';

import { handXAt, keyCenter, pressAt, WHITE_W } from '../src/editor/sequencer/pianoHandMotion';

const RANGE = { low: 60, high: 83 };

describe('the piano hand', () => {
  it('knows where each key sits (white keys side by side, black keys over the lines)', () => {
    expect(keyCenter(60, RANGE)).toEqual({ x: 0.5 * WHITE_W, black: false });
    expect(keyCenter(62, RANGE).x).toBeCloseTo(1.5 * WHITE_W, 9);
    expect(keyCenter(61, RANGE)).toEqual({ x: (0.65 + 0.3) * WHITE_W, black: true });
    expect(() => keyCenter(59, RANGE)).toThrow(/outside/u);
  });

  const tips = { 1: 0, 2: WHITE_W, 3: 2 * WHITE_W, 4: 3 * WHITE_W, 5: 4 * WHITE_W };
  const notes = [
    { pitch: 60, start: 0, length: 1, finger: 1 }, // C4 with the thumb
    { pitch: 69, start: 1, length: 1, finger: 1 }, // A4 with the thumb: the hand moves five white keys up
  ];

  it('sits so the finger of the note playing is over its key', () => {
    expect(handXAt(notes, 0.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
    expect(handXAt(notes, 1.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(69, RANGE).x, 9);
  });

  it('glides to the next position just before it is needed', () => {
    const mid = handXAt(notes, 0.875, RANGE, tips, 0.25);
    expect(mid).toBeGreaterThan(keyCenter(60, RANGE).x);
    expect(mid).toBeLessThan(keyCenter(69, RANGE).x);
    expect(handXAt(notes, 0.7, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
  });

  it('waits over the first notes before they play and stays over the last after', () => {
    expect(handXAt(notes, -2, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
    expect(handXAt(notes, 9, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(69, RANGE).x, 9);
  });

  it('a chord puts the hand where its fingers fit best', () => {
    const chord = [60, 64, 67].map((pitch, i) => ({ pitch, start: 0, length: 1, finger: [1, 3, 5][i]! }));
    // C, E, G with 1, 3, 5 fit the hand as it is: over C
    expect(handXAt(chord, 0.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
    // C, F, A with 1, 3, 5: the hand sits at the average of where each finger would put it
    const wide = [60, 65, 69].map((pitch, i) => ({ pitch, start: 0, length: 1, finger: [1, 3, 5][i]! }));
    expect(handXAt(wide, 0.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x + (2 * WHITE_W) / 3, 9);
  });

  it('presses the playing fingers down, quickly, and lets go before a repeat', () => {
    const rep = [
      { pitch: 64, start: 0, length: 1, finger: 3 },
      { pitch: 64, start: 1, length: 1, finger: 3 },
    ];
    expect(pressAt(rep, 0.5, 0.1, 0.05).get(3)).toEqual({ amount: 1, pitch: 64 });
    expect(pressAt(rep, 0.025, 0.1, 0.05).get(3)!.amount).toBeCloseTo(0.5, 9);
    expect(pressAt(rep, 0.95, 0.1, 0.05).get(3)).toBeUndefined();
    expect(pressAt(rep, 0.5, 0.1, 0.05).has(1)).toBe(false);
    expect(pressAt(rep, undefined, 0.1, 0.05).size).toBe(0);
  });
});
