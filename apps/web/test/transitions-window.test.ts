// The Transitions window's Roll panel when the roll it edits goes away (an undo, or an assistant edit, while the panel
// is open): the panel closes with a notice, the editor does not crash (final review minor 1).
import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema/schemas';

import { openRollOf } from '../src/editor/sequencer/TransitionsWindow';

const roll = { lengthInBars: 1, pattern: { snareDrum1: 'x'.repeat(32) } };
const songWith = (transitions: Record<string, unknown>) =>
  ({ songStructure: [{ name: 'chorus1', bars: [{}, {}] }], arrangement: { chorus1: { transitions } } }) as unknown as Song;

describe('openRollOf', () => {
  it('finds the roll being edited, says when it has gone, and nothing when no roll is being edited', () => {
    expect(openRollOf(songWith({ edmSnareDrumRoll: roll }), 'chorus1', 'edmSnareDrumRoll')).toMatchObject({ roll: { key: 'edmSnareDrumRoll', lengthInBars: 1 } });
    expect(openRollOf(songWith({}), 'chorus1', 'edmSnareDrumRoll')).toEqual({ gone: 'The snare roll you were editing in chorus1 is not there any more (undone, or changed by another edit), so its panel was closed.' });
    expect(openRollOf(songWith({ edmSnareDrumRoll: roll }), 'chorus1', undefined)).toBeUndefined();
  });
});
