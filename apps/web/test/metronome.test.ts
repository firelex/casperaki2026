import { describe, expect, it } from 'vitest';

import { beatsAhead, countInClicks } from '../src/editor/sequencer/metronome';

describe("Learn's click", () => {
  it('the beats in the next moment, with how soon each comes', () => {
    // 120 bpm: a beat every 0.5 s; at 0.95 s the next beat (2) is 0.05 s away
    expect(beatsAhead(0.95, 0.15, 0.5, undefined, '4/4')).toEqual([{ beat: 2, inSec: expect.closeTo(0.05, 9), accent: false }]);
    expect(beatsAhead(0.6, 0.15, 0.5, undefined, '4/4')).toEqual([]);
  });
  it('round the loop: the loop start comes right after its end', () => {
    // a 2 s loop (4 beats); at 1.95 s the loop goes back to 0 in 0.05 s: beat 0 then
    expect(beatsAhead(1.95, 0.15, 0.5, { start: 0, end: 2 }, '4/4')).toEqual([{ beat: 0, inSec: expect.closeTo(0.05, 9), accent: true }]);
  });
  it('accents the first beat of each bar: in 3/4, beats 0, 3 and 6', () => {
    // 60 bpm, a beat a second: the first 8 beats
    const beats = beatsAhead(0, 7.5, 1, undefined, '3/4');
    expect(beats.map((b) => b.beat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(beats.filter((b) => b.accent).map((b) => b.beat)).toEqual([0, 3, 6]);
    // 4/4 accents 0 and 4
    expect(beatsAhead(0, 7.5, 1, undefined, '4/4').filter((b) => b.accent).map((b) => b.beat)).toEqual([0, 4]);
  });
  it('6/8 clicks twice a bar, on the dotted quarter: beats 0 and 1.5, the accent on 1', () => {
    // 60 bpm: two bars are 6 s
    const clicks = beatsAhead(0, 5.9, 1, undefined, '6/8');
    expect(clicks.map((b) => b.beat)).toEqual([0, 1.5, 3, 4.5]);
    expect(clicks.map((b) => b.inSec)).toEqual([0, 1.5, 3, 4.5]);
    expect(clicks.filter((b) => b.accent).map((b) => b.beat)).toEqual([0, 3]);
  });
  it('throws for a metre it does not know', () => {
    expect(() => beatsAhead(0, 1, 1, undefined, '5/4' as never)).toThrow(/5\/4/);
  });
});

describe('count-in', () => {
  it('3/4: 3 clicks for one bar, the first accented', () => {
    expect(countInClicks(10, 0.5, '3/4', 1)).toEqual([
      { at: 10, accent: true },
      { at: 10.5, accent: false },
      { at: 11, accent: false },
    ]);
  });
  it('the count-in length in bars times the clicks a bar: 2 bars of 3/4 are 6 clicks, of 6/8 4 clicks, of 4/4 8', () => {
    expect(countInClicks(0, 1, '3/4', 2).map((c) => c.accent)).toEqual([true, false, false, true, false, false]);
    expect(countInClicks(0, 1, '6/8', 2)).toEqual([
      { at: 0, accent: true },
      { at: 1.5, accent: false },
      { at: 3, accent: true },
      { at: 4.5, accent: false },
    ]);
    expect(countInClicks(0, 1, '4/4', 2)).toHaveLength(8);
    expect(countInClicks(0, 1, '4/4', 1).map((c) => c.at)).toEqual([0, 1, 2, 3]);
  });
});
