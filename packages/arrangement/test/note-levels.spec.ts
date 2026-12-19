// A sung note made quieter (owner 2026-12-13: right-click a note in the piano roll to lower its volume, e.g. "breaks").
import { describe, expect, it } from 'vitest';
import { lyricSlots, noteLevelsOfSong, type Song, type VocalBarsLike } from '@casperaki/song-schema';

import { applyLyricsFirst, moveLeadNotes, orchestrate, setLeadTiming, setNoteLevel, sungSections } from '../src/index.js';

const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};
const song = applyLyricsFirst(orchestrate({ genre: 'schlager', key: 'C', bpm: 120, seed: 'boss', params: { catchyMelodies: true } }), LYRICS);
const choruses = sungSections(song).filter((s) => s.type === 'chorus').map((s) => s.name);
const [c1, c2] = choruses as [string, string];
const notes = (s: Song, section: string) => lyricSlots(s.arrangement[section]!.overrides.Vocal!.bars! as VocalBarsLike, '4/4');

describe('setNoteLevel', () => {
  const n = notes(song, c1)[3]!;

  it('marks the note in this section only, or in every section of its kind that sings a note there', () => {
    const here = setNoteLevel(song, { section: c1, starts: [n.start], gainDb: -6, everywhere: false });
    expect(noteLevelsOfSong(here)).toEqual({ [c1]: [{ start: n.start, gainDb: -6 }] });
    expect(here.arrangement).toEqual(song.arrangement);
    const all = setNoteLevel(song, { section: c1, starts: [n.start], gainDb: -6, everywhere: true });
    for (const c of choruses) expect(noteLevelsOfSong(all)[c], c).toEqual([{ start: n.start, gainDb: -6 }]);
  });

  it('a new level replaces the old one; null takes it off', () => {
    const a = setNoteLevel(song, { section: c1, starts: [n.start], gainDb: -6, everywhere: false });
    const b = setNoteLevel(a, { section: c1, starts: [n.start], gainDb: -9, everywhere: false });
    expect(noteLevelsOfSong(b)[c1]).toEqual([{ start: n.start, gainDb: -9 }]);
    expect(noteLevelsOfSong(setNoteLevel(b, { section: c1, starts: [n.start], gainDb: null, everywhere: false }))).toEqual({});
  });

  it('refuses a start with no note and a level that is not a cut', () => {
    expect(() => setNoteLevel(song, { section: c1, starts: [n.start + 0.01], gainDb: -6, everywhere: false })).toThrow(/no lead note/);
    expect(() => setNoteLevel(song, { section: c1, starts: [n.start], gainDb: 3, everywhere: false })).toThrow(/quieter/);
  });

  it('the mark moves with its note when notes are moved in time', () => {
    const marked = setNoteLevel(song, { section: c1, starts: [n.start], gainDb: -6, everywhere: true });
    const moved = setLeadTiming(marked, { section: c1, start: n.start, to: n.start, duration: n.duration / 2 });
    expect(noteLevelsOfSong(moved)[c1]).toEqual([{ start: n.start, gainDb: -6 }]);
    const shifted = moveLeadNotes(marked, { section: c1, starts: [n.start], rows: 0, shift: 0.25 });
    for (const c of [c1, c2]) expect(noteLevelsOfSong(shifted)[c], c).toEqual([{ start: n.start + 0.25, gainDb: -6 }]);
  });
});
