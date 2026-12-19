import { describe, expect, it } from 'vitest';

import { paramsFromStored } from '../src/routes/songs.js';

const stored = (block: Record<string, unknown>, seed: unknown = 'abc') => ({ generator: { seed, params: { genre: 'ballad', key: 'C', bpm: 90, ...block } } });

describe('paramsFromStored', () => {
  it('keeps a stored 3/4 or 6/8 metre so a replay stays in it', () => {
    expect(paramsFromStored(stored({ timeSignature: '3/4' }))).toEqual({ genre: 'ballad', key: 'C', bpm: 90, seed: 'abc', timeSignature: '3/4' });
    expect(paramsFromStored(stored({ timeSignature: '6/8', params: { a: 1 } }))?.timeSignature).toBe('6/8');
  });

  it('a song without a stored metre has no timeSignature key', () => {
    expect('timeSignature' in paramsFromStored(stored({}))!).toBe(false);
  });

  it('throws on an unknown stored metre; returns undefined for a missing seed', () => {
    expect(() => paramsFromStored(stored({ timeSignature: '5/4' }))).toThrow();
    expect(paramsFromStored({ generator: { params: { genre: 'ballad', key: 'C', bpm: 90 } } })).toBeUndefined();
  });
});
