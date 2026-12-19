// A word edit changes only its line (owner 2026-12-13: "Teddy" changed to "toy cars" in the chorus's third line
// recut the whole chorus, every line's notes moved, and every chorus's singing went out of date).
import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, lyricLines, orchestrate, setLeadPitch, setLeadTiming, setLyricLines, sungSections } from '../src/index.js';

const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};

type Note = readonly [beat: number, duration: number, midi: number, word: string];
/** The lead's lyric lines in a section: each note as [beat, duration, pitch, syllable]. */
const leadLines = (song: Song, section: string): Note[][] =>
  lyricLines(song.arrangement[section]!.overrides.Vocal!.bars!, '4/4').map((line) => {
    const bars = song.arrangement[section]!.overrides.Vocal!.bars!;
    return line.map((s) => {
      const bar = Math.floor(s.start / 4 + 1e-9);
      const ev = Object.entries(bars[bar]!.notes ?? {})
        .flatMap(([beat, evs]) => (evs ?? []).map((e) => [bar * 4 + Number.parseFloat(beat), e] as const))
        .find(([t, e]) => Math.abs(t - s.start) < 1e-6 && e.type === 'vocalNote')![1] as { duration: number; note: number; fullWord?: string };
      return [s.start, ev.duration, ev.note, ev.fullWord ?? ''] as const;
    });
  });
const words = (song: Song, section: string) => sungSections(song).find((s) => s.name === section)!.words;

describe.each([
  ['a chosen (catchy) melody', { genre: 'schlager', key: 'C', bpm: 120, seed: 'boss', params: { catchyMelodies: true } }],
  ['a generated melody', { genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' }],
] as const)('a changed line that must be recut, on %s', (_name, params) => {
  const written = applyLyricsFirst(orchestrate(params as Parameters<typeof orchestrate>[0]), LYRICS);
  const choruses = sungSections(written).filter((s) => s.type === 'chorus').map((s) => s.name);

  it('recuts that line only: the other lines of every chorus keep their notes, pitches and words', () => {
    const [c1] = choruses as [string];
    const text = [...words(written, c1)];
    // a longer line: it cannot keep its notes
    text[2] = 'Maybe I was terribly wrong about you';
    const out = setLyricLines(written, c1, text);
    for (const c of choruses) {
      const before = leadLines(written, c);
      const after = leadLines(out, c);
      expect(after.length, c).toBe(before.length);
      for (const i of [0, 1, 3]) expect(after[i], `${c} line ${i + 1}`).toEqual(before[i]);
      expect(after[2]!.map((n) => n[3]).join(' '), c).toMatch(/ter-/iu);
    }
    expect(words(out, c1)[2]!.toLowerCase()).toBe(text[2]!.toLowerCase());
  });
});

describe('hand edits in the other lines stay (owner 2026-12-13: the chorus had notes moved by hand)', () => {
  const written = applyLyricsFirst(orchestrate({ genre: 'schlager', key: 'C', bpm: 120, seed: 'boss', params: { catchyMelodies: true } }), LYRICS);
  const choruses = sungSections(written).filter((s) => s.type === 'chorus').map((s) => s.name);
  const [c1] = choruses as [string];
  // line 1: a note a tone higher; line 2: its last note half a beat shorter
  const l = leadLines(written, c1);
  const raised = setLeadPitch(written, { section: c1, start: l[0]![1]![0], midi: l[0]![1]![2] + 2 });
  const last = l[1]!.at(-1)!;
  const edited = setLeadTiming(raised, { section: c1, start: last[0], to: last[0], duration: last[1] - 0.5 });

  it('a recut line leaves them as they were, in every chorus', () => {
    const text = [...words(edited, c1)];
    text[2] = 'Maybe I was terribly wrong about you';
    const out = setLyricLines(edited, c1, text);
    for (const c of choruses) {
      const before = leadLines(edited, c);
      const after = leadLines(out, c);
      for (const i of [0, 1, 3]) expect(after[i], `${c} line ${i + 1}`).toEqual(before[i]);
      expect(after[2]!.map((n) => n[3]).join(' '), c).toMatch(/ter-/iu);
    }
  });
});
