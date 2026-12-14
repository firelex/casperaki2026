// Notes drawn, moved and deleted on any melodic track (Plan 2 Task 2: the piano roll for every instrument part).
import { parseSong, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { addPartNote, deletePartNotes, movePartNote, orchestrate, partNotesOf } from '../src/index.js';

const SONG = orchestrate({ genre: 'edm', key: 'Eb', bpm: 128, seed: 'part-notes-1' });

type Bars = { notes?: Record<string, readonly Record<string, unknown>[] | undefined> }[];
const barsOf = (song: Song, section: string, track: string): Bars => (song.arrangement[section]?.overrides?.[track]?.bars ?? []) as Bars;
const eventTypes = (song: Song, section: string, track: string) => new Set(barsOf(song, section, track).flatMap((b) => Object.values(b.notes ?? {}).flatMap((e) => (e ?? []).map((x) => x.type))));
const sorted = (notes: readonly { start: number; duration: number; midi: number }[]) =>
  [...notes].map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })).sort((a, b) => a.start - b.start || a.midi - b.midi || a.duration - b.duration);

/** A copy of SONG with `section`'s chords and `track`'s part replaced (bars of 4 chords, a beat each). */
function withPart(section: string, chords: readonly string[][], track: string, bars: Bars): Song {
  const structure = SONG.songStructure.map((s) => (s.name === section ? { ...s, bars: chords.map((c) => ({ ...s.bars[0]!, chords: c })) } : s));
  const payload = SONG.arrangement[section]!;
  return parseSong({
    ...SONG,
    songStructure: structure,
    arrangement: { ...SONG.arrangement, [section]: { ...payload, instruments: { ...payload.instruments, [track]: true }, overrides: { ...payload.overrides, [track]: { bars } } } },
  });
}

describe('notes on a melodic track (addPartNote, deletePartNotes, movePartNote)', () => {
  it('draws a note into an explicit part (Bass) and reads it back; nothing else in the song changes', () => {
    expect(eventTypes(SONG, 'verse1', 'Bass')).toEqual(new Set(['note']));
    const before = partNotesOf(SONG, 'Bass', 'verse1');
    const out = addPartNote(SONG, { track: 'Bass', section: 'verse1', start: 5.5, duration: 0.5, midi: 40 });
    expect(sorted(partNotesOf(out, 'Bass', 'verse1'))).toEqual(sorted([...before, { start: 5.5, duration: 0.5, midi: 40 }]));
    // stored where the Synths parts keep theirs: bar 2, beat 1.5, an absolute note
    expect(barsOf(out, 'verse1', 'Bass')[1]!.notes!['1.5']).toContainEqual({ type: 'note', note: 40, duration: 0.5 });
    expect({ ...out, arrangement: { ...out.arrangement, verse1: SONG.arrangement.verse1 } }).toEqual(SONG);
  });

  it('a section played from a generated pattern keeps every note it played when one note is added', () => {
    expect(eventTypes(SONG, 'verse1', 'Synths')).toEqual(new Set(['noteRelative']));
    const before = partNotesOf(SONG, 'Synths', 'verse1');
    expect(before.length).toBeGreaterThan(8);
    const out = addPartNote(SONG, { track: 'Synths', section: 'verse1', start: 0, duration: 1, midi: 75 });
    // written out as explicit notes first: every note it played, then the new one
    expect(eventTypes(out, 'verse1', 'Synths')).toEqual(new Set(['note']));
    expect(sorted(partNotesOf(out, 'Synths', 'verse1'))).toEqual(sorted([...before, { start: 0, duration: 1, midi: 75 }]));
    // the other verses keep their pattern
    expect(out.arrangement.verse2).toEqual(SONG.arrangement.verse2);
  });

  it('writes a chord-relative pattern out as the engine plays it: chords followed, notes broken at chord changes, a short pattern repeated', () => {
    // one bar of pattern repeated over the section, chords C in bar 1, F in bar 2: an E above middle C held 6 beats
    const song = withPart('verse1', [['C', 'C', 'C', 'C'], ['F', 'F', 'F', 'F'], ...Array.from({ length: 6 }, () => ['C', 'C', 'C', 'C'])], 'Synths', [
      { notes: { '0.0': [{ type: 'noteRelative', chord: 'C', distanceFromMiddleC: 4, duration: 6 }] } },
    ]);
    const notes = sorted(partNotesOf(song, 'Synths', 'verse1')).slice(0, 3);
    // E4 over C (4 beats), F4 over F (the nearest chord note to E4: F, before D#); bar 2 plays the pattern again: F4
    expect(notes).toEqual([
      { start: 0, duration: 4, midi: 64 },
      { start: 4, duration: 2, midi: 65 },
      { start: 4, duration: 4, midi: 65 },
    ]);
    // a chord event: the song's key (E flat) sets where the voicing sits
    const pad = withPart('verse1', Array.from({ length: 8 }, () => ['G#', 'G#', 'G#', 'G#']), 'Pad', [{ notes: { '0.0': [{ type: 'chord', chord: 'G#', chordType: 'twoOctavesHigh', duration: 4 }] } }]);
    expect(sorted(partNotesOf(pad, 'Pad', 'verse1').filter((n) => n.start === 0))).toEqual([60, 68, 75].map((midi) => ({ start: 0, duration: 4, midi })));
  });

  it('draws into a section where the track is silent: the clip appears with only that note', () => {
    expect(SONG.arrangement.chorus1!.instruments.Synths).not.toBe(true);
    const out = addPartNote(SONG, { track: 'Synths', section: 'chorus1', start: 2, duration: 1.5, midi: 70 });
    expect(out.arrangement.chorus1!.instruments.Synths).toBe(true);
    expect(partNotesOf(out, 'Synths', 'chorus1')).toEqual([{ start: 2, duration: 1.5, midi: 70 }]);
    expect(barsOf(out, 'chorus1', 'Synths')).toHaveLength(SONG.songStructure.find((s) => s.name === 'chorus1')!.bars.length);
  });

  it('deletes two notes', () => {
    const before = partNotesOf(SONG, 'Bass', 'verse1');
    const [a, b] = [before[0]!, before[3]!];
    const out = deletePartNotes(SONG, { track: 'Bass', section: 'verse1', starts: [a.start, b.start], midis: [a.midi, b.midi] });
    expect(sorted(partNotesOf(out, 'Bass', 'verse1'))).toEqual(sorted(before.filter((n) => n !== a && n !== b)));
    expect(() => deletePartNotes(SONG, { track: 'Bass', section: 'verse1', starts: [0.123], midis: [40] })).toThrow(/no Bass note.*0\.123/u);
    expect(() => deletePartNotes(SONG, { track: 'Bass', section: 'verse1', starts: [a.start], midis: [] })).toThrow(/as many/u);
  });

  it('moves one note in time and pitch', () => {
    const before = partNotesOf(SONG, 'Bass', 'verse1');
    const n = before[1]!;
    const out = movePartNote(SONG, { track: 'Bass', section: 'verse1', start: n.start, midi: n.midi, to: { start: 30, duration: 2, midi: n.midi + 3 } });
    expect(sorted(partNotesOf(out, 'Bass', 'verse1'))).toEqual(sorted([...before.filter((x) => x !== n), { start: 30, duration: 2, midi: n.midi + 3 }]));
    expect(() => movePartNote(SONG, { track: 'Bass', section: 'verse1', start: 0.123, midi: n.midi, to: { start: 1, duration: 1, midi: 40 } })).toThrow(/no Bass note/u);
  });

  it('a note that would end past the section refuses, naming the section and its length', () => {
    expect(() => addPartNote(SONG, { track: 'Synths', section: 'verse1', start: 31, duration: 2, midi: 70 })).toThrow(/verse1.*8 bars \(32 beats\)/u);
    expect(() => movePartNote(SONG, { track: 'Bass', section: 'intro', start: partNotesOf(SONG, 'Bass', 'intro')[0]!.start, midi: partNotesOf(SONG, 'Bass', 'intro')[0]!.midi, to: { start: 15, duration: 2, midi: 40 } })).toThrow(/intro.*4 bars \(16 beats\)/u);
  });

  it('refuses drums, vocal tracks, audio tracks, unknown sections and bad notes', () => {
    expect(() => addPartNote(SONG, { track: 'Drums', section: 'verse1', start: 0, duration: 1, midi: 36 })).toThrow('Drums take drum hits, not notes');
    expect(() => addPartNote(SONG, { track: 'Vocal', section: 'verse1', start: 0, duration: 1, midi: 60 })).toThrow(/Vocal/u);
    expect(() => addPartNote(SONG, { track: 'Loop', section: 'verse1', start: 0, duration: 1, midi: 60 })).toThrow(/Loop/u);
    expect(() => addPartNote(SONG, { track: 'Synths', section: 'nowhere', start: 0, duration: 1, midi: 60 })).toThrow(/nowhere/u);
    expect(() => addPartNote(SONG, { track: 'Synths', section: 'verse1', start: 0, duration: 0, midi: 60 })).toThrow(/longer than nothing/u);
    expect(() => addPartNote(SONG, { track: 'Synths', section: 'verse1', start: 0, duration: 1, midi: 128 })).toThrow(/MIDI note/u);
    const once = addPartNote(SONG, { track: 'Synths', section: 'chorus1', start: 0, duration: 1, midi: 70 });
    expect(() => addPartNote(once, { track: 'Synths', section: 'chorus1', start: 0, duration: 2, midi: 70 })).toThrow(/already/u);
  });
});
