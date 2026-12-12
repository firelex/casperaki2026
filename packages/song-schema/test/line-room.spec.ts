// A line stays as sung while the next line still leaves it the room the singer used (owner 2026-12-12: "this happens
// even when there's plenty of space").
import { describe, expect, it } from 'vitest';

import { roomStillFits } from '../src/line-takes.js';

describe('roomStillFits', () => {
  // a line ending at beat 8 at 120 bpm uses at most 8 + 1 (held on) + 0.5 (breath) + 0.6 (an "s": 0.3 s) = 10.1
  it('the next line coming earlier but past the room the line used: still fits', () => {
    expect(roomStillFits(14, 12, 8, 120)).toBe(true);
    expect(roomStillFits(14, 10.1, 8, 120)).toBe(true);
  });
  it('into that room: out of date', () => {
    expect(roomStillFits(14, 10, 8, 120)).toBe(false);
    expect(roomStillFits(9.5, 9.25, 8, 120)).toBe(false);
  });
  it('as much room as before or more, or no limit now: still fits; a limit where there was none: out of date', () => {
    expect(roomStillFits(9.5, 9.5, 8, 120)).toBe(true);
    expect(roomStillFits(9.5, null, 8, 120)).toBe(true);
    expect(roomStillFits(null, 20, 8, 120)).toBe(false);
  });
});
