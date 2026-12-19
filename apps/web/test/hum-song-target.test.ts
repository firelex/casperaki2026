import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { halfBarChords, keyShift, songNotesOf } from '../src/hum/songTarget';

describe('Write melody → Hum: the song section as the hum page takes it', () => {
  it('moves a hum into the song key the nearest way', () => {
    expect(keyShift('D', 'C')).toBe(-2);
    expect(keyShift('C', 'Am')).toBe(0);
    expect(keyShift('B', 'C')).toBe(1);
    expect(keyShift('F#', 'C')).toBe(-6);
  });

  it("takes the kind's first section chords at each half bar, again from its start when shorter than 8 bars", () => {
    const bar = (a: string, b: string) => ({ chords: [a, a, b, b] });
    const song = { songStructure: [{ name: 'verse1', bars: [bar('C', 'C')] }, { name: 'chorus1', bars: [bar('F', 'G'), bar('Am', 'Am'), bar('F', 'G'), bar('C', 'C')] }] } as unknown as Song;
    expect(halfBarChords(song, 'chorus')).toEqual(['F', 'G', 'Am', 'Am', 'F', 'G', 'C', 'C', 'F', 'G', 'Am', 'Am', 'F', 'G', 'C', 'C']);
    expect(() => halfBarChords(song, 'bridge')).toThrow(/no bridge/u);
  });

  it('refuses a song in another metre: a hum is in 4/4', () => {
    const song = { timeSignature: '3/4', songStructure: [{ name: 'chorus1', bars: [{ chords: ['C', 'F', 'G'] }] }] } as unknown as Song;
    expect(() => halfBarChords(song, 'chorus')).toThrow('A hummed melody is in 4/4 (8 bars of four beats); this song is in 3/4.');
  });

  it('keeps the notes inside the 8 bars', () => {
    expect(songNotesOf([{ beat: -1, duration: 1, midi: 60 }, { beat: 30, duration: 4, midi: 62 }, { beat: 32, duration: 1, midi: 64 }])).toEqual([{ start: 30, duration: 2, midi: 62 }]);
  });
});
