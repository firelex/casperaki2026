// Re-sing from a right-click on a note takes that note's line (owner 2026-12-13: right-clicking "Teddy" in line 3 re-sang
// line 1, where the cursor was).
import { describe, expect, it } from 'vitest';

import { resingMenu } from '../src/editor/singing';
import { resingRangeOf } from '../src/editor/sequencer/ClipDetail';

// the chorus of "If I was boss": its sung lines (beats)
const LINES = [
  { startBeat: 0, endBeat: 6 },
  { startBeat: 7, endBeat: 13.5 },
  { startBeat: 15, endBeat: 29.5 },
];
const opts = { lineTakes: true, singing: false };

describe('Re-sing on a right-clicked note', () => {
  it('a note of line 3 ("Teddy" at beat 18.5): line 3', () => {
    expect(resingMenu(resingRangeOf([18.5], LINES), [], LINES, opts)).toEqual([{ label: 'Re-sing these lines (1)', indexes: [2] }]);
  });
  it('notes of lines 2 and 3 together: both', () => {
    expect(resingMenu(resingRangeOf([16, 8], LINES), [], LINES, opts)).toEqual([{ label: 'Re-sing these lines (2)', indexes: [1, 2] }]);
  });
});
