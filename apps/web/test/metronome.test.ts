import { describe, expect, it } from 'vitest';

import { beatsAhead } from '../src/editor/sequencer/metronome';

describe("Learn's click", () => {
  it('the beats in the next moment, with how soon each comes', () => {
    // 120 bpm: a beat every 0.5 s; at 0.95 s the next beat (2) is 0.05 s away
    expect(beatsAhead(0.95, 0.15, 0.5, undefined)).toEqual([{ beat: 2, inSec: expect.closeTo(0.05, 9) }]);
    expect(beatsAhead(0.6, 0.15, 0.5, undefined)).toEqual([]);
  });
  it('round the loop: the loop start comes right after its end', () => {
    // a 2 s loop (4 beats); at 1.95 s the loop goes back to 0 in 0.05 s: beat 0 then
    expect(beatsAhead(1.95, 0.15, 0.5, { start: 0, end: 2 })).toEqual([{ beat: 0, inSec: expect.closeTo(0.05, 9) }]);
  });
});
