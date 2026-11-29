import { describe, expect, it } from 'vitest';

import { clockBeat } from '../src/editor/sequencer/playClock';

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
