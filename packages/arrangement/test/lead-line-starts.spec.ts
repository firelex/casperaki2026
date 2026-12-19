// An upbeat that opens a lyric line, dragged earlier (owner 2026-12-12: "I tried to change the beginning (an upbeat) of
// the third line" and got: line 2 "does not fit its 11 notes"): the upbeat stays in the line it opens, its word with it.
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { applyLyricsFirst, lyricLines, orchestrate, setLeadTiming } from '../src/index.js';

const LYRICS = {
  verse: ['Saw your phone light up again', 'And a name I do not know', 'You said it was nothing at all', 'But I could see it show'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
};

const leadBars = (song: Song, section: string) => song.arrangement[section]!.overrides['Vocal']!.bars!;
const linesOf = (song: Song, section: string) =>
  lyricLines(leadBars(song, section), '4/4').map((line) => line.map((s) => s.start));
const wordsOf = (song: Song, section: string) =>
  leadBars(song, section).flatMap((b, bi) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) =>
      (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => ({ start: bi * 4 + Number.parseFloat(beat), word: (e as { fullWord?: string }).fullWord })),
    ),
  ).sort((a, b) => a.start - b.start);

describe('a line-opening upbeat moved in time keeps its line', () => {
  // a song whose verse has a line opening on an upbeat in the bars of the line before
  const found = Array.from({ length: 40 }, (_, i) => `pickup-${i}`).flatMap((seed) => {
    // songs whose sections want other line counts are passed over
    let song: Song;
    try {
      song = applyLyricsFirst(orchestrate({ genre: 'schlager', key: 'C', bpm: 120, seed, params: { catchyMelodies: true } }), LYRICS);
    } catch {
      return [];
    }
    return song.songStructure.map((s) => s.name).filter((n) => /^(verse|chorus)[0-9]+$/u.test(n)).flatMap((section) => {
      const lines = linesOf(song, section);
      const k = lines.findIndex((l, i) => i > 0 && l[0]! % 8 >= 6 && l[0]! - lines[i - 1]!.at(-1)! >= 0.5);
      return k > 0 ? [{ song, section, k }] : [];
    });
  })[0];

  it('dragging its start a beat earlier: it lengthens, stays first in its line, and every word stays on its note', () => {
    expect(found).toBeDefined();
    const { song, section, k } = found!;
    const lines = linesOf(song, section);
    const at = lines[k]![0]!;
    const n = wordsOf(song, section).find((x) => x.start === at)!;
    const before = leadBars(song, section);
    const dur = (() => {
      for (const [bi, b] of before.entries()) for (const [beat, evs] of Object.entries(b.notes ?? {})) for (const e of evs ?? []) if (e.type === 'vocalNote' && bi * 4 + Number.parseFloat(beat) === at) return (e as { duration: number }).duration;
      throw new Error('no note');
    })();
    const prevEnd = lines[k - 1]!.at(-1)!;
    const to = Math.max(prevEnd + 0.25, at - 1.5);
    const moved = setLeadTiming(song, { section, start: at, to, duration: dur + (at - to) });
    const after = linesOf(moved, section);
    expect(after.length).toBe(lines.length);
    expect(after[k]![0]).toBe(to);
    expect(after.map((l) => l.length)).toEqual(lines.map((l) => l.length));
    expect(wordsOf(moved, section).map((x) => x.word)).toEqual(wordsOf(song, section).map((x) => x.word));
    expect(wordsOf(moved, section).find((x) => x.start === to)!.word).toBe(n.word);
  });
});
