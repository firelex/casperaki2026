// setLeadTiming: a lead note made longer or shorter and nudged in time in the piano roll (owner 2026-12-12: "I would just
// adjust note lengths and adjust the position slightly"): its pitch and word go with it, every chorus follows.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, orchestrate, setLeadTiming, TrackEditError } from '../src/index.js';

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

describe('setLeadTiming', () => {
  const choruses = sections(written, 'chorus');
  const before = lead(written, choruses[0]!);
  // a note with room after it to grow and to move
  const i = before.findIndex((n, k) => k > 0 && before[k + 1] !== undefined && before[k + 1]!.start - (n.start + n.duration) >= 0.5);
  const n = before[i]!;

  it('a longer note: in every chorus, at the same place, with its pitch and word; the other notes and the verses stay', () => {
    expect(i).toBeGreaterThan(0);
    const longer = setLeadTiming(written, { section: choruses[0]!, start: n.start, to: n.start, duration: n.duration + 0.5 });
    for (const c of choruses) {
      const after = lead(longer, c);
      const was = lead(written, c);
      expect(after.map((x) => [x.start, x.midi, x.word])).toEqual(was.map((x) => [x.start, x.midi, x.word]));
      const changed = after.filter((x, k) => x.duration !== was[k]!.duration);
      expect(changed.length).toBeGreaterThan(0);
      for (const x of changed) expect(x.duration).toBeCloseTo(n.duration + 0.5);
    }
    for (const v of sections(written, 'verse')) expect(lead(longer, v)).toEqual(lead(written, v));
  });

  it('a note nudged later keeps its length, pitch and word', () => {
    const later = setLeadTiming(written, { section: choruses[0]!, start: n.start, to: n.start + 0.25, duration: n.duration });
    const after = lead(later, choruses[0]!);
    expect(after[i]).toEqual({ ...before[i]!, start: n.start + 0.25 });
    expect(after.filter((_, k) => k !== i)).toEqual(before.filter((_, k) => k !== i));
  });

  it('refuses a note that would reach into its neighbour, a length of nothing, and a beat with no note', () => {
    const next = before[i + 1]!;
    expect(() => setLeadTiming(written, { section: choruses[0]!, start: n.start, to: n.start, duration: next.start - n.start + 0.25 })).toThrow(TrackEditError);
    const prev = before[i - 1]!;
    expect(() => setLeadTiming(written, { section: choruses[0]!, start: n.start, to: prev.start, duration: n.duration })).toThrow(/before the note before it ends/u);
    expect(() => setLeadTiming(written, { section: choruses[0]!, start: n.start, to: n.start, duration: 0 })).toThrow(TrackEditError);
    expect(() => setLeadTiming(written, { section: choruses[0]!, start: n.start + 0.1, to: n.start, duration: 1 })).toThrow(/no lead note starting/u);
  });
});
