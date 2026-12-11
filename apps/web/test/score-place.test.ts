// A click in the score's white space puts the cursor (and, while playing, the playhead) at the note at or before it
// (owner 2026-12-11).
import { describe, expect, it } from 'vitest';

import { eventAtPoint } from '../src/editor/sequencer/Score';

describe('a click in the score away from the notes', () => {
  // Two lines of notes: line 0 drawn at y 20..80, line 1 at y 200..260.
  const events = [
    { milliseconds: 0, line: 0, left: 50, top: 30, height: 40 },
    { milliseconds: 500, line: 0, left: 120, top: 20, height: 60 },
    { milliseconds: 1000, line: 0, left: 200, top: 40, height: 30 },
    { milliseconds: 2000, line: 1, left: 50, top: 200, height: 60 },
    { milliseconds: 2500, line: 1, left: 130, top: 210, height: 40 },
  ];

  it('lands on the note at or before the click on its line', () => {
    expect(eventAtPoint(events, 150, 50)).toBe(500);
    expect(eventAtPoint(events, 400, 90)).toBe(1000);
    expect(eventAtPoint(events, 140, 270)).toBe(2500);
  });

  it('before the first note of a line: that note', () => {
    expect(eventAtPoint(events, 10, 230)).toBe(2000);
  });

  it('takes the line nearest the click, and nothing without notes', () => {
    expect(eventAtPoint(events, 60, 120)).toBe(0);
    expect(eventAtPoint(events, 60, 170)).toBe(2000);
    expect(eventAtPoint([], 60, 170)).toBeUndefined();
  });
});
