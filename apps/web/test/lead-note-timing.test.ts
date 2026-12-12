import { describe, expect, it } from 'vitest';

import { noteTimeShift } from '../src/editor/sequencer/ClipDetail';

// Owner 2026-12-12: "adjust note lengths and adjust the position slightly" in the piano roll.
describe('a lead note dragged in time or at its right edge', () => {
  // notes at 0–1, 2–2.5 and 4–5 of an 8-beat section, on a sixteenth grid (0.25 beats)
  const notes = [
    { start: 0, length: 1 },
    { start: 2, length: 0.5 },
    { start: 4, length: 1 },
  ];
  it('moves on the grid', () => {
    expect(noteTimeShift(notes, 1, 0.3, false, 0.25, 8)).toBe(0.25);
    expect(noteTimeShift(notes, 1, -0.6, false, 0.25, 8)).toBe(-0.5);
  });
  it('stops at its neighbours and the section end', () => {
    expect(noteTimeShift(notes, 1, -3, false, 0.25, 8)).toBe(-1);
    expect(noteTimeShift(notes, 1, 3, false, 0.25, 8)).toBe(1.5);
    expect(noteTimeShift(notes, 2, 9, false, 0.25, 8)).toBe(3);
  });
  it('at its right edge: longer up to the next note, never shorter than a grid step', () => {
    expect(noteTimeShift(notes, 1, 0.5, true, 0.25, 8)).toBe(0.5);
    expect(noteTimeShift(notes, 1, 5, true, 0.25, 8)).toBe(1.5);
    expect(noteTimeShift(notes, 1, -2, true, 0.25, 8)).toBe(-0.25);
  });
});
