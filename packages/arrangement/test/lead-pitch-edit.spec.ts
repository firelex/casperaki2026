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

  it('carries a move to the other sections of its kind with parts of their own, where they sang the same pitch there (2026-12-11)', () => {
    const chosen = (song: Song) => (song.generator!.params as { params: { chosenMelodies: Record<string, { bars: number; notes: { start: number; midi: number }[] }> } }).params.chosenMelodies;
    const verse = chosen(written)['verse']!;
    const [v1, v2] = sections(written, 'verse');
    const n = verse.notes[2]!;
    const other = verse.notes[3]!;
    // verse 2 sings the same melody but one note differs (as verses with their own words do)
    const v2notes = verse.notes.map((x) => (x === other ? { ...x, midi: x.midi + 1 } : x));
    const own = { ...chosen(written), [v1!]: verse, [v2!]: { ...verse, notes: v2notes } };
    delete (own as Record<string, unknown>)['verse'];
    const g = written.generator!;
    const split = { ...written, generator: { ...g, params: { ...(g.params as object), params: { ...(g.params as { params: object }).params, chosenMelodies: own } } } } as Song;
    const moved = setLeadPitch(split, { section: v1!, start: n.start, midi: n.midi + 2 });
    expect(chosen(moved)[v2!]!.notes.find((x) => x.start === n.start)!.midi).toBe(n.midi + 2);
    // a note verse 2 sings at another pitch stays its own
    const again = setLeadPitch(split, { section: v1!, start: other.start, midi: other.midi + 3 });
    expect(chosen(again)[v1!]!.notes.find((x) => x.start === other.start)!.midi).toBe(other.midi + 3);
    expect(chosen(again)[v2!]!.notes.find((x) => x.start === other.start)!.midi).toBe(other.midi + 1);
    expect(lead(moved, v2!).find((x) => x.start % 64 === n.start)?.midi).toBe(n.midi + 2);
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
