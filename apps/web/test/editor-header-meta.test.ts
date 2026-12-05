import { describe, expect, it } from 'vitest';

import { songMeta } from '../src/layout/EditorHeader';

describe('the song line under the title in the studio', () => {
  it('shows genre, key and tempo', () => {
    expect(songMeta({ genre: 'brightPop', key: 'A major', bpm: 120 })).toMatch(/^.+ · A major · 120 BPM$/u);
  });
  it('leaves the genre out when the song has none', () => {
    expect(songMeta({ key: 'C minor', bpm: 96 })).toBe('C minor · 96 BPM');
  });
  it('names an unknown genre in an error', () => {
    expect(() => songMeta({ genre: 'nope', key: 'C', bpm: 1 })).toThrow(/nope/u);
  });
});
