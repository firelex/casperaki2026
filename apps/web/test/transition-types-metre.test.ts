// The transitions window offers no percussion fill or build-up (4/4 loop audio) in a 3/4 or 6/8 song (task 7 of
// docs/superpowers/plans/2026-12-19-three-four-six-eight).
import { describe, expect, it } from 'vitest';

import { transitionTypesForMetre } from '../src/editor/sequencer/transitionTypes';

const types = [{ type: 'fxUplifter' }, { type: 'percussionBreaksFills' }, { type: 'percussionBreaksBuildups' }, { type: 'edmSnareDrumRoll' }];

describe('transitionTypesForMetre', () => {
  it('4/4: every type', () => {
    expect(transitionTypesForMetre(types, '4/4').map((t) => t.type)).toEqual(['fxUplifter', 'percussionBreaksFills', 'percussionBreaksBuildups', 'edmSnareDrumRoll']);
  });
  it('3/4 and 6/8: no percussion fill or build-up', () => {
    for (const ts of ['3/4', '6/8'] as const) expect(transitionTypesForMetre(types, ts).map((t) => t.type)).toEqual(['fxUplifter', 'edmSnareDrumRoll']);
  });
});
