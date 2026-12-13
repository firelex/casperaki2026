// A sung note made quieter (owner 2026-12-13: right-click a note in the piano roll to lower its volume, e.g. "breaks").
import { describe, expect, it } from 'vitest';

import { noteLevelSpans, NoteLevelsSchema } from '../src/note-levels.js';

describe('noteLevelSpans', () => {
  const notes = [
    { start: 0, duration: 1 },
    { start: 1, duration: 0.5 },
    { start: 2, duration: 2 },
  ];
  it('each mark plays over its note, in seconds from the section start', () => {
    // 120 bpm: a beat is 0.5 s
    expect(noteLevelSpans([{ start: 1, gainDb: -6 }, { start: 2, gainDb: -3 }], notes, 120)).toEqual([
      { startSec: 0.5, endSec: 0.75, gainDb: -6 },
      { startSec: 1, endSec: 2, gainDb: -3 },
    ]);
  });
  it('a mark with no note starting there (the melody changed under it) plays nowhere', () => {
    expect(noteLevelSpans([{ start: 1.5, gainDb: -6 }], notes, 120)).toEqual([]);
  });
  it('the schema takes cuts down to -24 dB, never a boost', () => {
    expect(() => NoteLevelsSchema.parse({ chorus1: [{ start: 1, gainDb: 3 }] })).toThrow();
    expect(() => NoteLevelsSchema.parse({ chorus1: [{ start: 1, gainDb: -30 }] })).toThrow();
    expect(NoteLevelsSchema.parse({ chorus1: [{ start: 1, gainDb: -9 }] })).toEqual({ chorus1: [{ start: 1, gainDb: -9 }] });
  });
});
