// Copy melody to other verses (owner 2026-12-12): one section's pitches given to the others of its kind, each keeping
// its own rhythm and words.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, copyLeadMelody, orchestrate, pitchAt, TrackEditError } from '../src/index.js';

const PARAMS = { genre: 'schlager', key: 'C', bpm: 120, seed: 'pitch', params: { catchyMelodies: true } } as const;
const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
};
type Part = { bars: number; notes: { start: number; duration: number; midi: number }[] };
const chosen = (song: Song) => (song.generator!.params as { params: { chosenMelodies: Record<string, Part> } }).params.chosenMelodies;
const withChosen = (song: Song, parts: Record<string, Part>): Song => {
  const g = song.generator!;
  return { ...song, generator: { ...g, params: { ...(g.params as object), params: { ...(g.params as { params: object }).params, chosenMelodies: parts } } } } as Song;
};
const lead = (song: Song, section: string) =>
  song.arrangement[section]!.overrides['Vocal']!.bars!.flatMap((b, bi) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) =>
      (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => {
        const n = e as { note: number; duration: number; fullWord?: string };
        return { start: bi * 4 + Number.parseFloat(beat), midi: n.note, duration: n.duration, word: n.fullWord };
      }),
    ),
  ).sort((a, b) => a.start - b.start);
const verses = (song: Song) => song.songStructure.map((s) => s.name).filter((n) => n.startsWith('verse'));

const written = applyLyricsFirst(orchestrate(PARAMS), LYRICS);

describe('pitchAt', () => {
  const notes = [{ start: 0, duration: 1, midi: 60 }, { start: 2, duration: 1, midi: 64 }, { start: 4, duration: 2, midi: 67 }];
  it('the note sounding at the beat', () => {
    expect(pitchAt(notes, 0.5)).toBe(60);
    expect(pitchAt(notes, 5)).toBe(67);
  });
  it('over a rest, the nearest note; on a tie the one after (a pickup leads into it)', () => {
    expect(pitchAt(notes, 1.2)).toBe(60);
    expect(pitchAt(notes, 1.8)).toBe(64);
    expect(pitchAt(notes, 1.5)).toBe(64);
    expect(pitchAt(notes, 7)).toBe(67);
  });
});

describe('copyLeadMelody', () => {
  // verse 1 and verse 2 with parts of their own: verse 2 a different rhythm (every note half a beat later, shorter)
  // and different pitches
  const [v1, v2] = verses(written);
  const verse = chosen(written)['verse']!;
  const v2part: Part = { ...verse, notes: verse.notes.map((n) => ({ ...n, start: n.start + 0.5, duration: Math.max(0.25, n.duration - 0.5), midi: n.midi - 3 })) };
  const parts: Record<string, Part> = { ...chosen(written), [v1!]: verse, [v2!]: v2part };
  delete parts['verse'];
  const split = withChosen(written, parts);

  it("gives verse 2 verse 1's pitch at each of its own notes; its rhythm stays", () => {
    const copied = copyLeadMelody(split, { section: v1! });
    const got = chosen(copied)[v2!]!;
    expect(got.notes.map((n) => [n.start, n.duration])).toEqual(v2part.notes.map((n) => [n.start, n.duration]));
    expect(got.notes.map((n) => n.midi)).toEqual(v2part.notes.map((n) => pitchAt(verse.notes.map((x) => ({ ...x })), n.start)));
    expect(chosen(copied)[v1!]).toEqual(verse);
    // the vocal track of verse 2 sings it, with words on its notes
    const sungV2 = lead(copied, v2!).filter((n) => n.start < got.bars * 4);
    expect(sungV2.map((n) => [n.start, n.midi])).toEqual(got.notes.map((n) => [n.start, n.midi]));
    expect(sungV2.every((n) => n.word !== undefined)).toBe(true);
  });

  it('refuses when no other section of the kind has a melody of its own, or nothing would change', () => {
    // every verse sings the one verse part
    expect(() => copyLeadMelody(written, { section: v1! })).toThrow(TrackEditError);
    const copied = copyLeadMelody(split, { section: v1! });
    expect(() => copyLeadMelody(copied, { section: v1! })).toThrow(/already follow/u);
    expect(() => copyLeadMelody(split, { section: 'nowhere' })).toThrow(TrackEditError);
  });
});
