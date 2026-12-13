import { describe, expect, it } from 'vitest';

import { dragOffset, ledgerYs } from '../src/editor/sequencer/dragLedgers';

// a staff with its top line at 100 and bottom at 140: lines 10 apart, a step (line to space) 5
describe('ledgerYs (owner 2026-12-13)', () => {
  it('inside the staff, or in the space just outside it: none', () => {
    expect(ledgerYs(120, 100, 140)).toEqual([]);
    expect(ledgerYs(95, 100, 140)).toEqual([]);
    expect(ledgerYs(145, 100, 140)).toEqual([]);
  });
  it('on the first ledger line, and in the space beyond it: that one line', () => {
    expect(ledgerYs(90, 100, 140)).toEqual([90]);
    expect(ledgerYs(85, 100, 140)).toEqual([90]);
    expect(ledgerYs(150, 100, 140)).toEqual([150]);
    expect(ledgerYs(155, 100, 140)).toEqual([150]);
  });
  it('further out: every line up to the head', () => {
    expect(ledgerYs(80, 100, 140)).toEqual([90, 80]);
    expect(ledgerYs(165, 100, 140)).toEqual([150, 160]);
  });
});

describe('dragOffset', () => {
  it("reads abcjs's translate", () => {
    expect(dragOffset('translate(0,12.5)')).toBe(12.5);
    expect(dragOffset('translate(0, -7)')).toBe(-7);
    expect(dragOffset(null)).toBe(0);
  });
});
