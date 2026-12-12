import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, newMelody, newRhythm, orchestrate, sungSections, writeMelody } from '../src/index.js';
import { SIXTEENTHS_PARAM } from '../src/vocals/recut.js';
import { rhythmPool } from '../src/vocals/precedents.js';
import { recutRhythm } from '../src/vocals/recut.js';
import { splitMarks, SUB_PHRASES_PARAM, withMarks } from '../src/vocals/sub-phrases.js';

/** Notes (by index in the line) held 1.5 beats or more, or followed by half a beat or more of rest, but the last. */
function heldOrRested(notes: readonly { start: number; duration: number }[]): number[] {
  return notes.flatMap((n, i) => {
    const next = notes[i + 1];
    if (!next) return [];
    return n.duration >= 1.5 || next.start - (n.start + n.duration) >= 0.5 ? [i] : [];
  });
}

describe('splitMarks', () => {
  it('takes the marks out and says after which words they were', () => {
    expect(splitMarks('I was wrong / a thousand ways')).toEqual({ text: 'I was wrong a thousand ways', breaks: [2] });
    expect(splitMarks('Hold me closer')).toEqual({ text: 'Hold me closer', breaks: [] });
    expect(splitMarks('Oh / the night / is young')).toEqual({ text: 'Oh the night is young', breaks: [0, 2] });
  });
  it('refuses a mark at the start or the end of a line, and two in a row', () => {
    expect(() => splitMarks('/ hello there')).toThrow();
    expect(() => splitMarks('hello there /')).toThrow();
    expect(() => splitMarks('hello / / there')).toThrow();
  });
});

describe('withMarks', () => {
  it('writes the marks back in, splitMarks the other way round', () => {
    expect(withMarks("I was wrong a thousand ways", [2])).toBe("I was wrong / a thousand ways");
    expect(splitMarks(withMarks("We'd get the big stuff done", [1, 4]))).toEqual({ text: "We'd get the big stuff done", breaks: [1, 4] });
    expect(withMarks('no marks here', [])).toBe('no marks here');
  });
  it('throws on marks that do not fit the line', () => {
    expect(() => withMarks('two words', [1])).toThrow(/sub-phrases: the line "two words \/" ends with/u);
    expect(() => withMarks('two words', [5])).toThrow(/do not fit/u);
  });
});

describe('a recut with sub-phrases', () => {
  it('holds a note or rests only at the end of a sub-phrase', () => {
    const lines = ['I was wrong a thousand ways', 'Hold me closer', 'Your name is on my lips again', 'We danced until the morning came'];
    const pool = rhythmPool({ desiredPatternLength: 8, segmentType: 'verse', genre: 'brightPop', tempo: 110 }).slice(0, 12);
    expect(pool.length).toBe(12);
    for (const p of pool) {
      const r = recutRhythm(p, lines, { bpm: 110, bars: 8, phrasing: { runs: [true, true, true, true], sixteenths: true, subPhrases: [[2], [], [], [1]] } });
      const first = r.notes.slice(0, 7);
      const second = r.notes.slice(7, 11);
      expect(heldOrRested(first).filter((i) => i !== 2), `${p.id} line 1`).toEqual([]);
      expect(heldOrRested(second), `${p.id} line 2`).toEqual([]);
    }
  });
});

const LINES = ['I was wrong / a thousand ways', 'The city sleeps / but I am wide awake', 'Your name is on my lips again', 'We danced / until the morning came'];
const make = (seed: string, phrasing = true) => {
  const p = freshGenerateParams({ genre: 'organicVibes', key: 'E', bpm: 104, seed });
  if (!phrasing) delete (p.params as Record<string, unknown>).phrasing;
  return orchestrate(p);
};
const marked = (song: Song) => Object.fromEntries(lyricsFirstParts(generatorParams(song)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => LINES[i % 4]!)]));
/** The words stored in the song, every line of every part. */
const storedWords = (song: Song) => JSON.stringify(generatorParams(song).params ?? {}).replace(/"subPhrases":\{.*?\}\]?\}/u, '');

describe('a recut with sub-phrases, review fixes', () => {
  const pool = rhythmPool({ desiredPatternLength: 8, segmentType: 'chorus', genre: 'brightPop', tempo: 110 }).slice(0, 12);

  it('sings a repeated line to its first rhythm even when only the first is marked', () => {
    const lines = ['I was wrong a thousand ways', 'Hold me closer', 'I was wrong a thousand ways', 'Hold me tight tonight'];
    for (const p of pool) {
      const r = recutRhythm(p, lines, { bpm: 110, bars: 8, repeatLines: true, phrasing: { runs: [true, false, true, false], sixteenths: true, subPhrases: [[2], [], [], []] } });
      const line = (k: number) => r.notes.slice(k === 0 ? 0 : 11, k === 0 ? 7 : 18).map((n) => [n.start - (k === 0 ? 0 : 16), n.duration]);
      expect(line(2), String(p.id)).toEqual(line(0));
    }
  });

  it('welcomes a breath or a held note at a mark', () => {
    let atMark = 0;
    for (const p of pool) {
      const r = recutRhythm(p, ['I was quick to judge your ways', 'Hold me closer', 'Your name is on my lips again', 'We danced until the morning came'], { bpm: 110, bars: 8, phrasing: { runs: [true, true, true, true], sixteenths: true, subPhrases: [[2], [], [], [1]] } });
      if (heldOrRested(r.notes.slice(0, 7)).includes(2)) atMark++;
    }
    // 8 of the 12 before a sixteenth had to end on its vowel (2026-12-05): "was" no longer fits one, so "I was quick"
    // takes more time and leaves less for a hold at the mark; 5 now.
    expect(atMark).toBeGreaterThanOrEqual(5);
  });

  it('has no sixteenths when the song was made without them', () => {
    for (const p of pool) {
      const r = recutRhythm(p, ['I was wrong a thousand ways', 'Hold me closer', 'Your name is on my lips again', 'We danced until the morning came'], { bpm: 110, bars: 8, phrasing: { runs: [true, true, true, true], sixteenths: false } });
      for (const n of r.notes) expect((n.start * 2) % 1 + (n.duration * 2) % 1, String(p.id)).toBeCloseTo(0);
    }
  });
});

describe('songs with sub-phrases', () => {
  it('record whether sixteenths were allowed when they were made', () => {
    expect(freshGenerateParams({ genre: 'organicVibes', key: 'E', bpm: 104, seed: 'x' }).params?.[SIXTEENTHS_PARAM]).toBe(true);
  });

  it('take no marks from earlier words for new lyrics, and Write melody drops them', () => {
    const song = applyLyricsFirst(make('sp5'), marked(make('sp5')));
    const plain = Object.fromEntries(Object.entries(marked(make('sp5'))).map(([part, lines]) => [part, lines.map((l) => splitMarks(l).text)]));
    const again = applyLyricsFirst(song, plain);
    const marks = generatorParams(again).params?.[SUB_PHRASES_PARAM] as Record<string, { words: number; breaks: number[] }[]>;
    for (const lines of Object.values(marks)) for (const m of lines) expect(m.breaks).toEqual([]);
    expect(generatorParams(writeMelody(song)).params?.[SUB_PHRASES_PARAM]).toBeUndefined();
  });

  it('keep the marks apart from the words', () => {
    const song = applyLyricsFirst(make('sp1'), marked(make('sp1')));
    expect(storedWords(song)).not.toContain(' / ');
    const marks = generatorParams(song).params?.[SUB_PHRASES_PARAM] as Record<string, { words: number; breaks: number[] }[]>;
    expect(Object.values(marks)[0]![0]).toEqual({ words: 6, breaks: [2] });
  });

  it('hold notes and rest only at sub-phrase ends, after Change melody and New rhythm too', () => {
    const song = applyLyricsFirst(make('sp2'), marked(make('sp2')));
    const verse = (s: Song) => {
      const sec = sungSections(s).find((x) => x.type === 'verse')!;
      const bars = s.arrangement[sec.name]!.overrides['Vocal']!.bars!;
      return bars.flatMap((b, k) => Object.entries(b.notes ?? {}).map(([at, n]) => ({ start: k * 4 + Number(at), duration: n![0]!.duration }))).sort((a, b) => a.start - b.start);
    };
    for (const s of [song, newMelody(song, 'verse').song, newRhythm(song, 'verse')]) {
      const notes = verse(s);
      // Line 1 "I was wrong / a thousand ways": 7 syllables, a break after the 3rd.
      expect(heldOrRested(notes.slice(0, 7)).filter((i) => i !== 2)).toEqual([]);
    }
  });

  it('are refused on a song made before phrasing', () => {
    const old = make('sp3', false);
    expect(() => applyLyricsFirst(old, marked(old))).toThrow(/phrasing/u);
  });

  it('keep a line\'s marks through a word edit, and lose them when its word count changes', () => {
    const song = applyLyricsFirst(make('sp4'), marked(make('sp4')));
    const plain = Object.fromEntries(Object.entries(marked(make('sp4'))).map(([part, lines]) => [part, lines.map((l, i) => (i === 0 ? 'I was so wrong in a thousand ways' : splitMarks(l).text))]));
    const again = applyLyricsFirst(song, plain, { keepMelody: true });
    const marks = generatorParams(again).params?.[SUB_PHRASES_PARAM] as Record<string, { words: number; breaks: number[] }[]>;
    const first = Object.values(marks)[0]!;
    expect(first[0]).toEqual({ words: 8, breaks: [] });
    expect(first[1]).toEqual({ words: 8, breaks: [2] });
  });
});
