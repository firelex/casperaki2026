import { describe, expect, it } from 'vitest';

import { sungNotesOfSong } from '../src/sung-melody.js';

const note = (word: string) => ({ start: 0, duration: 1, midi: 60, word, phonemes: ['l', 'aa1'] });
const song = (params: Record<string, unknown>) => ({ generator: { params: { params } } });

describe('sungNotesOfSong (owner 2026-12-06: Sing keeps the written melody, sungAs records what was sung)', () => {
  it('takes each section from its sung melody or its sungAs record', () => {
    expect(sungNotesOfSong(song({ sungMelody: { verse1: [note('Old')] }, sungAs: { chorus1: [note('New')] } }))).toEqual({ verse1: [note('Old')], chorus1: [note('New')] });
  });
  it('a section in both is an error naming it', () => {
    expect(() => sungNotesOfSong(song({ sungMelody: { verse1: [note('a')] }, sungAs: { verse1: [note('b')] } }))).toThrow(/verse1 have both/);
  });
});
