// moveLeadNotes: several lead notes selected in the piano roll and moved together (owner 2026-12-12).
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, moveLeadNotes, orchestrate, TrackEditError } from '../src/index.js';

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

describe('moveLeadNotes', () => {
  const choruses = sections(written, 'chorus');
  const before = lead(written, choruses[0]!);
  // three notes in a row with room after them
  const i = before.findIndex((_, k) => k > 0 && before[k + 3] !== undefined && before[k + 3]!.start - (before[k + 2]!.start + before[k + 2]!.duration) >= 0.25);
  const group = before.slice(i, i + 3);

  it('up two semitones: those notes in every chorus, nothing else', () => {
    expect(i).toBeGreaterThan(0);
    const up = moveLeadNotes(written, { section: choruses[0]!, starts: group.map((n) => n.start), rows: 2, shift: 0 });
    for (const c of choruses) {
      const after = lead(up, c);
      expect(after.slice(i, i + 3).map((n) => n.midi)).toEqual(group.map((n) => n.midi + 2));
      expect(after.map((n) => [n.start, n.duration, n.word])).toEqual(before.map((n) => [n.start, n.duration, n.word]));
    }
    expect(lead(up, choruses[0]!).filter((_, k) => k < i || k >= i + 3)).toEqual(before.filter((_, k) => k < i || k >= i + 3));
  });

  it('later by a quarter beat: the group keeps its pitches and words, the note before stays, the one after shortens if reached', () => {
    const later = moveLeadNotes(written, { section: choruses[0]!, starts: group.map((n) => n.start), rows: 0, shift: 0.25 });
    const after = lead(later, choruses[0]!);
    expect(after.slice(i, i + 3)).toEqual(group.map((n) => ({ ...n, start: n.start + 0.25 })));
    expect(after.slice(0, i)).toEqual(before.slice(0, i));
  });

  it('refused: notes with a gap between them moved in time, and both ways at once', () => {
    const gap = [before[i]!.start, before[i + 2]!.start];
    expect(() => moveLeadNotes(written, { section: choruses[0]!, starts: gap, rows: 0, shift: 0.25 })).toThrow(TrackEditError);
    expect(() => moveLeadNotes(written, { section: choruses[0]!, starts: gap, rows: 1, shift: 0.25 })).toThrow(TrackEditError);
  });

  it('refused: a group moved more than two beats before the section start (a fresh song\'s pickup: recut.ts sectionPickups)', () => {
    const first = before.slice(0, 2).map((n) => n.start);
    expect(() => moveLeadNotes(written, { section: choruses[0]!, starts: first, rows: 0, shift: -before[0]!.start - 2.5 })).toThrow(/outside/);
  });
  it('a group moved a beat before the section start becomes its pickup, its words with it', () => {
    const first = before.slice(0, 2).map((n) => n.start);
    const out = moveLeadNotes(written, { section: choruses[0]!, starts: first, rows: 0, shift: -before[0]!.start - 1 });
    const bar0 = out.arrangement[choruses[0]!]!.overrides['Vocal']!.bars![0]!.notes ?? {};
    expect((bar0['-1.0']![0] as { fullWord?: string }).fullWord).toBeDefined();
  });
});
