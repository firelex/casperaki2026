// A sung note made quieter (owner 2026-12-13: right-click a note in the piano roll, Volume): the piano roll finds each
// note's level by its start. (The menu needs a DOM and the shared UI's React; the web tests run without them.)
import { describe, expect, it } from 'vitest';

import { levelOf } from '../src/editor/sequencer/ClipDetail';

describe('levelOf', () => {
  const levels = { levels: new Map([[1, -6], [2.5, -9]]), every: undefined, onSet: undefined };
  it('the level of the note starting there; none elsewhere or without levels', () => {
    expect(levelOf(levels, 1)).toBe(-6);
    expect(levelOf(levels, 2.5 + 1e-9)).toBe(-9);
    expect(levelOf(levels, 2)).toBeUndefined();
    expect(levelOf(undefined, 1)).toBeUndefined();
  });
});
