// When Copy melody to other verses is offered (owner 2026-12-12): another section of the kind sings its own melody.
import { describe, expect, it } from 'vitest';

import { melodyCopyable } from '../src/editor/singing';

const song = (params: Record<string, unknown>) => ({
  songStructure: [{ name: 'verse1' }, { name: 'chorus1' }, { name: 'verse2' }, { name: 'chorus2' }, { name: 'verse3' }],
  generator: { params: { params } },
});

describe('melodyCopyable', () => {
  it('every verse singing the one verse part: nothing to copy', () => {
    expect(melodyCopyable(song({ chosenMelodies: { verse: {}, chorus: {} } }), 'verse1')).toBe(false);
  });
  it('verse 2 with a part of its own: offered from verse 1 and from verse 2', () => {
    const s = song({ chosenMelodies: { verse: {}, verse2: {}, chorus: {} } });
    expect(melodyCopyable(s, 'verse1')).toBe(true);
    expect(melodyCopyable(s, 'verse2')).toBe(true);
    expect(melodyCopyable(s, 'chorus1')).toBe(false);
  });
  it('a played melody counts as its own; a section without a melody offers nothing', () => {
    expect(melodyCopyable(song({ chosenMelodies: { verse: {} }, playedMelody: { verse3: [] } }), 'verse1')).toBe(true);
    expect(melodyCopyable(song({}), 'verse1')).toBe(false);
  });
});
