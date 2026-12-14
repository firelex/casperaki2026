// A section's snare rolls read from the song, and a roll lane re-gridded as the Roll panel changes its length or steps.
import { describe, expect, it } from 'vitest';

import { regridRollLane } from '../src/snare-rolls.js';

describe('regridRollLane', () => {
  it('a shorter roll keeps its last bars; a longer one gets silent bars before', () => {
    const lane = `${'x'.padEnd(32, '0')}${'0'.repeat(31)}x`;
    expect(regridRollLane(lane, { lengthInBars: 2, stepsPerBar: 32 }, { lengthInBars: 1, stepsPerBar: 32 })).toBe(`${'0'.repeat(31)}x`);
    expect(regridRollLane(lane, { lengthInBars: 2, stepsPerBar: 32 }, { lengthInBars: 3, stepsPerBar: 32 })).toBe(`${'0'.repeat(32)}${lane}`);
  });

  it('moves hits to the same time on another grid; 192 → 32 drops the hits between 32nds', () => {
    const lane32 = 'x0000000x'.padEnd(32, '0');
    const lane192 = regridRollLane(lane32, { lengthInBars: 1, stepsPerBar: 32 }, { lengthInBars: 1, stepsPerBar: 192 });
    expect([...lane192].flatMap((c, i) => (c === 'x' ? [i] : []))).toEqual([0, 48]);
    const triplet = lane192.slice(0, 16) + 'x' + lane192.slice(17);
    expect(regridRollLane(triplet, { lengthInBars: 1, stepsPerBar: 192 }, { lengthInBars: 1, stepsPerBar: 32 })).toBe(lane32);
  });

  it('refuses a lane that is not its length', () => {
    expect(() => regridRollLane('x0', { lengthInBars: 1, stepsPerBar: 32 }, { lengthInBars: 1, stepsPerBar: 32 })).toThrow(/2 steps.*1 bars of 32/u);
  });
});
