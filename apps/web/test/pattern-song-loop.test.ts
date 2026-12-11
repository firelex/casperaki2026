// A Loop section opens in the detail view (owner 2026-12-11: double-clicking one crashed the editor): a loop plays in
// a section without a note pattern of its own.
import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { patternSong } from '../src/editor/sequencer/preview';

const song = {
  bpm: 120,
  songStructure: [{ name: 'verse1', bars: [{}, {}] }],
  arrangement: { verse1: { instruments: { Loop: true, Bass: true }, overrides: { Bass: { bars: [{ notes: {} }, { notes: {} }] } }, signalProcessors: {} } },
  instrumentDefinitions: [{ name: 'Loop' }, { name: 'Bass' }, { name: 'Pad' }],
} as unknown as Song;

describe('the detail view preview of a loop', () => {
  it('plays the loop alone in its section, with no pattern', () => {
    const p = patternSong(song, 'verse1', 'Loop');
    expect(p.arrangement['verse1']!.instruments).toEqual({ Loop: true });
    expect(p.arrangement['verse1']!.overrides).toEqual({});
  });

  it('still refuses a track that does not play in the section', () => {
    expect(() => patternSong(song, 'verse1', 'Pad')).toThrow('Pad does not play in verse1.');
  });
});
