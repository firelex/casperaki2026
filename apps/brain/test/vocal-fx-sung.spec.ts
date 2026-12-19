// Where SoulX really stops singing each note (src/vocalFx/sung.ts), the rule of
// apps/models/services/vocals/pipeline/soulx.py. Every expected value below was checked against soulx.phrases() itself
// (the end of each sung note in its score, 60 bpm so seconds are beats).
import { describe, expect, it } from 'vitest';

import { BREATH_BEATS, CODA_BEATS, sungEnds } from '../src/vocalFx/sung.js';

const n = (start: number, duration: number, word: string) => ({ start, duration, word });

describe('sungEnds', () => {
  it('mirrors soulx.py constants', () => {
    expect([CODA_BEATS, BREATH_BEATS]).toEqual([1, 0.5]);
  });

  it('sings a phrase\'s last note a whole beat longer when the rest after it leaves room for the beat and a breath', () => {
    // "Now" ends at 2; "Wait" at 4.5: 2.5 beats of rest, so "Now" is sung to 3; the section's last phrase runs a beat on
    expect(sungEnds([n(0, 1, 'Go'), n(1, 1, 'Now'), n(4.5, 1, 'Wait')], 8, null, '4/4')).toEqual([1, 3, 6.5]);
  });

  it('limits the extension to the room before the next phrase less half a beat of breath', () => {
    // 1.25 beats of rest before "Wait": "Now" is sung 0.75 beats longer
    expect(sungEnds([n(0, 1, 'Go'), n(1, 1, 'Now'), n(3.25, 1, 'Wait')], 8, null, '4/4')).toEqual([1, 2.75, 5.25]);
  });

  it('runs the section\'s last phrase past the section end, keeping a breath before the next section\'s first note', () => {
    // "Now" ends at 7.5 of 8 beats; the next section sings half a beat after the section end: sung to 8
    expect(sungEnds([n(0, 1, 'Go'), n(6, 1.5, 'Now')], 8, 0.5, '4/4')).toEqual([2, 8]);
    // nothing sung after: the whole beat, to 8.5
    expect(sungEnds([n(0, 1, 'Go'), n(6, 1.5, 'Now')], 8, null, '4/4')).toEqual([2, 8.5]);
  });

  it('sings a note inside a word up to the next one ("Wal-" and a held "-")', () => {
    expect(sungEnds([n(0, 1, 'Wal-'), n(1.5, 1, 'King'), n(2.5, 0.5, '-')], 16, null, '4/4')).toEqual([1.5, 2.5, 4]);
  });

  it('starts a new phrase at each 4-bar lyric line, with no room for a coda when the next one starts at once', () => {
    expect(sungEnds([n(14, 2, 'Bar'), n(16, 1, 'Next')], 32, null, '4/4')).toEqual([16, 18]);
  });

  it('throws on unsorted notes and a bad section length', () => {
    expect(() => sungEnds([n(2, 1, 'B'), n(0, 1, 'A')], 8, null, '4/4')).toThrow(/sorted by start/u);
    expect(() => sungEnds([n(0, 1, 'A')], 0, null, '4/4')).toThrow(/section length/u);
  });
});
