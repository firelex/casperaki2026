// addLeadNote: a note drawn on empty space in the piano roll (owner 2026-12-13, as in Reaper): every other note keeps
// its place, pitch and word; every chorus takes it.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { addLeadNote, applyLyricsFirst, editLyricSyllables, orchestrate, PLAYED_MELODY_PARAM, setLeadTiming, TrackEditError } from '../src/index.js';

const PARAMS = { genre: 'schlager', key: 'C', bpm: 120, seed: 'pitch', params: { catchyMelodies: true } } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
};

const lead = (song: Song, section: string) =>
  song.arrangement[section]!.overrides['Vocal']!.bars!.flatMap((b, bi) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) =>
      (evs ?? [])
        .filter((e) => e.type === 'vocalNote')
        .map((e) => {
          const n = e as { note: number; duration: number; fullWord?: string };
          return { start: bi * 4 + Number.parseFloat(beat), midi: n.note, duration: n.duration, word: n.fullWord };
        }),
    ),
  ).sort((a, b) => a.start - b.start);
const sections = (song: Song, type: string) => song.songStructure.map((s) => s.name).filter((n) => n.replace(/[0-9]+$/u, '') === type);

const written = applyLyricsFirst(orchestrate(PARAMS), LYRICS);
const choruses = sections(written, 'chorus');
const before = lead(written, choruses[0]!);
// a gap of at least half a beat between two notes
const g = before.findIndex((n, k) => before[k + 1] !== undefined && before[k + 1]!.start - (n.start + n.duration) >= 0.5);
const gapAt = before[g]!.start + before[g]!.duration;

describe('addLeadNote', () => {
  it('a note in a gap of a chorus: in every chorus, the other notes keep their places and pitches, the verses stay', () => {
    expect(g).toBeGreaterThanOrEqual(0);
    const song = addLeadNote(written, { section: choruses[0]!, start: gapAt, duration: 0.5, midi: 64 });
    for (const c of choruses) {
      const after = lead(song, c);
      const was = lead(written, c);
      const k = after.findIndex((n) => Math.abs(n.start - gapAt) < 1e-6);
      expect(after[k]).toMatchObject({ start: gapAt, duration: 0.5, midi: 64 });
      expect(after.filter((_, j) => j !== k).map((n) => [n.start, n.duration, n.midi, n.word])).toEqual(was.map((n) => [n.start, n.duration, n.midi, n.word]));
      // a lyrics-first song: the new note holds the syllable before it, every word stays on its note
      expect(after[k]!.word).toBe('-');
    }
    for (const v of sections(written, 'verse')) expect(lead(song, v)).toEqual(lead(written, v));
  });

  it('a word typed on the new note makes it a syllable of its own; moving a note later keeps the held one held', () => {
    const song = addLeadNote(written, { section: choruses[0]!, start: gapAt, duration: 0.5, midi: 64 });
    const moved = setLeadTiming(song, { section: choruses[0]!, start: before[0]!.start, to: before[0]!.start, duration: before[0]!.duration - 0.25 });
    expect(lead(moved, choruses[0]!).find((n) => Math.abs(n.start - gapAt) < 1e-6)!.word).toBe('-');
    const notes = lead(song, choruses[0]!);
    const syllables = notes.map((n) => (Math.abs(n.start - gapAt) < 1e-6 ? 'yeah' : n.word!));
    const typed = editLyricSyllables(song, choruses[0]!, syllables);
    for (const c of choruses) expect(lead(typed, c).find((n) => Math.abs(n.start - gapAt) < 1e-6)?.word?.toLowerCase()).toBe('yeah');
    // the notes stay as they are (the user placed the note), whatever the stress
    for (const c of choruses) expect(lead(typed, c).map((n) => [n.start, n.duration, n.midi])).toEqual(lead(song, c).map((n) => [n.start, n.duration, n.midi]));
    const held = (typed.generator!.params as { params: Record<string, unknown> }).params['heldNotes'] as Record<string, number[]> | undefined;
    for (const c of choruses) expect(held?.[c] ?? []).not.toContain(gapAt);
  });

  it('cut the note sounding through it, and ends where the next one starts', () => {
    const n = before.find((x) => x.duration >= 1)!;
    const song = addLeadNote(written, { section: choruses[0]!, start: n.start + 0.5, duration: 8, midi: 70 });
    const after = lead(song, choruses[0]!);
    const k = after.findIndex((x) => Math.abs(x.start - n.start) < 1e-6);
    expect(after[k]!.duration).toBe(0.5);
    const next = before.find((x) => x.start > n.start)!;
    expect(after[k + 1]).toMatchObject({ start: n.start + 0.5, duration: next.start - (n.start + 0.5), midi: 70 });
  });

  it('on a played section: that section only, the new note without a word, the others keep theirs', () => {
    const notes = before.map(({ start, duration, midi, word }) => ({ start, duration, midi, ...(word ? { word, phonemes: ['ah1'] } : {}) }));
    const gp = written.generator!.params as { params?: Record<string, unknown> };
    const played: Song = { ...written, generator: { ...written.generator!, params: { ...gp, params: { ...gp.params, [PLAYED_MELODY_PARAM]: { [choruses[0]!]: notes } } } } } as Song;
    const song = addLeadNote(played, { section: choruses[0]!, start: gapAt, duration: 0.25, midi: 62 });
    const pm = ((song.generator!.params as { params: Record<string, unknown> }).params[PLAYED_MELODY_PARAM] as Record<string, { start: number; word?: string }[]>)[choruses[0]!]!;
    expect(pm).toHaveLength(notes.length + 1);
    expect(pm.find((n) => n.start === gapAt)!.word).toBeUndefined();
    expect(pm.filter((n) => n.start !== gapAt).map((n) => n.word)).toEqual(notes.map((n) => n.word));
  });

  it('refuses a note on a note, outside the section, of no length, and a pitch that is not a MIDI note', () => {
    const s = choruses[0]!;
    expect(() => addLeadNote(written, { section: s, start: before[0]!.start, duration: 1, midi: 60 })).toThrow(/already has a note/u);
    expect(() => addLeadNote(written, { section: s, start: -1, duration: 1, midi: 60 })).toThrow(/outside/u);
    expect(() => addLeadNote(written, { section: s, start: gapAt, duration: 0, midi: 60 })).toThrow(TrackEditError);
    expect(() => addLeadNote(written, { section: s, start: gapAt, duration: 1, midi: 128 })).toThrow(/MIDI/u);
  });
});
