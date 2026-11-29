import { describe, expect, it } from 'vitest';

import { anchorFor, clockBeat } from '../src/editor/sequencer/playClock';

describe('the play clock (score, keys and hand follow one clock)', () => {
  it('runs on at the tempo from the last position it was given', () => {
    // last told beat 2 at t = 1000 ms; at 120 bpm a beat is 500 ms
    expect(clockBeat({ beat: 2, at: 1000 }, 1250, 120)).toBeCloseTo(2.5, 9);
    expect(clockBeat({ beat: 2, at: 1000 }, 1000, 120)).toBe(2);
  });
  it('stopped: no beat', () => {
    expect(clockBeat(undefined, 1250, 120)).toBeUndefined();
  });
});

describe('the play clock keeps running smoothly', () => {
  it('a position close to where the clock is (within 0.15 beats) does not move it', () => {
    const last = { beat: 2, at: 1000 };
    // at 1250 ms the clock says 2.5; the player says 2.45 (a little behind): the clock keeps its course
    expect(anchorFor(last, 2.45, 1250, 120)).toBe(last);
  });
  it('a jump (a loop back, a seek) restarts it', () => {
    const last = { beat: 2, at: 1000 };
    expect(anchorFor(last, 0.1, 1250, 120)).toEqual({ beat: 0.1, at: 1250 });
    expect(anchorFor(undefined, 1, 500, 120)).toEqual({ beat: 1, at: 500 });
  });
});
