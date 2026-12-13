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

// Owner 2026-12-13: Solo on a sung part plays its singing (the piano only where nothing was sung).
describe('the detail view preview with takes', () => {
  const take = (segment: string, instrument: string, id: string) => ({ id, kind: 'soulx-vocal', attachedTo: { scope: 'segment', segment, instrument } });
  const sung = {
    ...song,
    arrangement: { verse1: { ...song.arrangement['verse1']!, instruments: { Bass: true } } },
    aiArtifacts: [take('verse1', 'Bass', 'mine'), take('verse2', 'Bass', 'other section'), take('verse1', 'Pad', 'other track'), { id: 'song-wide', kind: 'user-audio', attachedTo: { scope: 'track', track: 'Bass' } }],
  } as unknown as Song;

  it("keeps the track's takes in the section, and only those", () => {
    expect(patternSong(sung, 'verse1', 'Bass', { takes: true }).aiArtifacts.map((a) => a.id)).toEqual(['mine']);
  });

  it('drops every take without it', () => {
    expect(patternSong(sung, 'verse1', 'Bass').aiArtifacts).toEqual([]);
  });
});
