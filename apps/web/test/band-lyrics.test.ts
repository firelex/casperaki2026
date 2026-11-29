import { describe, expect, it } from 'vitest';

import { lyricLines } from '../src/editor/bandView/lyrics';

const sung = (...words: [string, number, number][]) => words.map(([label, start, length]) => ({ label, start, length }));

describe('band view lyrics', () => {
  it('lines end at a rest of a beat or more; syllables join into words ("Ca-" + "sper")', () => {
    const lines = lyricLines(sung(['Ca-', 0, 0.5], ['sper', 0.5, 0.5], ['Pop', 1, 1], ['Did', 4, 0.5], ['You', 4.5, 0.5]));
    expect(lines.map((l) => l.words.map((w) => w.text).join(' '))).toEqual(['Casper Pop', 'Did You']);
    expect(lines[0]!.words[0]).toMatchObject({ start: 0, end: 1 });
    expect(lines[0]).toMatchObject({ start: 0, end: 2 });
  });
  it('notes without words are left out', () => {
    expect(lyricLines([{ start: 0, length: 1 }, { label: 'la', start: 1, length: 1 }]).map((l) => l.words.length)).toEqual([1]);
  });
});
