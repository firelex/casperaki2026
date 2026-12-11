// setLeadPitch: a lead note moved up or down keeps everything else (owner 2026-12-11: "Moving notes vertically should be
// allowed without invalidating anything").
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, orchestrate, setLeadMelody, setLeadPitch, TrackEditError } from '../src/index.js';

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
          const n = e as { note: number; duration: number; fullWord?: string; vocaloidPhonemes?: string[] };
          return { start: bi * 4 + Number.parseFloat(beat), midi: n.note, duration: n.duration, word: n.fullWord, phonemes: n.vocaloidPhonemes };
        }),
    ),
  ).sort((a, b) => a.start - b.start);
const sections = (song: Song, type: string) => song.songStructure.map((s) => s.name).filter((n) => n.replace(/[0-9]+$/u, '') === type);

const written = applyLyricsFirst(orchestrate(PARAMS), LYRICS);

describe('setLeadPitch', () => {
  it('moves one note of a chosen melody in every section singing it; words, rhythm and the rest stay', () => {
    const choruses = sections(written, 'chorus');
    expect(choruses.length).toBeGreaterThan(1);
    const before = lead(written, choruses[0]!);
    const n = before[2]!;
    const moved = setLeadPitch(written, { section: choruses[0]!, start: n.start, midi: n.midi + 2 });
    for (const c of choruses) {
      const after = lead(moved, c);
      const was = lead(written, c);
      expect(after.map((x) => [x.start, x.duration, x.word, x.phonemes])).toEqual(was.map((x) => [x.start, x.duration, x.word, x.phonemes]));
      expect(after.filter((x, i) => x.midi !== was[i]!.midi).map((x) => [x.start % 32, x.midi])).toEqual(
        was.filter((x) => x.start % 32 === n.start % 32).map((x) => [x.start % 32, n.midi + 2]),
      );
    }
    // the verses are untouched
    for (const v of sections(written, 'verse')) expect(lead(moved, v)).toEqual(lead(written, v));
  });

  it('moves a played note in its section only', () => {
    const [c1, c2] = sections(written, 'chorus');
    const played = setLeadMelody(written, { sections: [c1!, c2!], notes: [{ start: 0, duration: 1, midi: 64 }, { start: 1, duration: 1, midi: 65 }] });
    const moved = setLeadPitch(played, { section: c1!, start: 1, midi: 67 });
    expect(lead(moved, c1!).map((x) => x.midi)).toEqual([64, 67]);
    expect(lead(moved, c2!).map((x) => x.midi)).toEqual([64, 65]);
  });

  it('refuses a beat without a note and a pitch that is not a MIDI note', () => {
    const c = sections(written, 'chorus')[0]!;
    expect(() => setLeadPitch(written, { section: c, start: 0.123, midi: 60 })).toThrow(TrackEditError);
    expect(() => setLeadPitch(written, { section: c, start: lead(written, c)[0]!.start, midi: 128 })).toThrow(TrackEditError);
  });
});
