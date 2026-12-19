// The sound lists grey a loop recorded in another metre than the open song's, with the brain's refusal words (task 7 of
// docs/superpowers/plans/2026-12-19-three-four-six-eight).
import { describe, expect, it } from 'vitest';

import { metreRefusalOf } from '../src/editor/sounds/metreRefusal';

describe('metreRefusalOf', () => {
  it('a 4/4 loop in a 3/4 or 6/8 song: the refusal', () => {
    expect(metreRefusalOf({ timeSignature: '4/4' }, '3/4')).toBe('This loop is in 4/4; this song is in 3/4.');
    expect(metreRefusalOf({ timeSignature: '4/4' }, '6/8')).toBe('This loop is in 4/4; this song is in 6/8.');
  });

  it('a loop in the song\'s own metre, a sound that is no loop, or no song open: nothing', () => {
    expect(metreRefusalOf({ timeSignature: '4/4' }, '4/4')).toBeUndefined();
    expect(metreRefusalOf({ timeSignature: null }, '3/4')).toBeUndefined();
    expect(metreRefusalOf({ timeSignature: '4/4' }, null)).toBeUndefined();
  });
});
