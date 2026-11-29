import { describe, expect, it } from 'vitest';

import { beatsAhead } from '../src/editor/sequencer/metronome';

const FOUR = { meter: 4, countIn: false } as const;

describe("Learn's click", () => {
  it('the beats in the next moment, with how soon each comes', () => {
    // 120 bpm: a beat every 0.5 s; at 0.95 s the next beat (2) is 0.05 s away
    expect(beatsAhead(0.95, 0.15, 0.5, undefined, FOUR)).toEqual([{ beat: 2, inSec: expect.closeTo(0.05, 9), accent: false }]);
    expect(beatsAhead(0.6, 0.15, 0.5, undefined, FOUR)).toEqual([]);
  });
  it('round the loop: the loop start comes right after its end', () => {
    // a 2 s loop (4 beats); at 1.95 s the loop goes back to 0 in 0.05 s: beat 0 then
    expect(beatsAhead(1.95, 0.15, 0.5, { start: 0, end: 2 }, FOUR)).toEqual([{ beat: 0, inSec: expect.closeTo(0.05, 9), accent: true }]);
  });
  it('accents the first beat of each bar: in 3/4, beats 0, 3 and 6', () => {
    // 60 bpm, a beat a second: the first 8 beats
    const beats = beatsAhead(0, 7.5, 1, undefined, { meter: 3, countIn: false });
    expect(beats.map((b) => b.beat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(beats.filter((b) => b.accent).map((b) => b.beat)).toEqual([0, 3, 6]);
    // 4/4 accents 0 and 4
    expect(beatsAhead(0, 7.5, 1, undefined, FOUR).filter((b) => b.accent).map((b) => b.beat)).toEqual([0, 4]);
  });
  it('the count-in: one bar of clicks (as many as the meter has beats) before beat 0, the first accented', () => {
    // With the count-in the song's first bar is the count: in 3/4 at 60 bpm, seconds 0, 1 and 2 are beats -3, -2 and -1.
    const three = beatsAhead(0, 3.5, 1, undefined, { meter: 3, countIn: true });
    expect(three.map((b) => [b.beat, b.accent])).toEqual([
      [-3, true],
      [-2, false],
      [-1, false],
      [0, true],
    ]);
    expect(three.filter((b) => b.beat < 0)).toHaveLength(3);
    expect(beatsAhead(0, 4.5, 1, undefined, { meter: 4, countIn: true }).filter((b) => b.beat < 0)).toHaveLength(4);
    // Round a loop that starts after the count-in, the count is not heard again: the loop goes back to beat 0.
    expect(beatsAhead(8.95, 0.15, 1, { start: 3, end: 9 }, { meter: 3, countIn: true })).toEqual([{ beat: 0, inSec: expect.closeTo(0.05, 9), accent: true }]);
  });
});
