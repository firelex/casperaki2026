// Rap word alignment (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1): a rap take's words with their times,
// `rapWords` on the take's ace-step-conditioned artifact on the Rap track.

import { describe, expect, it } from 'vitest';

import { parseSong, RAP_TRACK, type AIArtifact, type RapWord } from '../src/index.js';

const base = {
  key: 'C major',
  bpm: 100,
  songStructure: [{ name: 'verse1', bars: [{ chords: ['C'] }, { chords: ['F'] }] }],
  arrangement: {},
};

const rap = (over: Record<string, unknown> = {}): unknown => ({
  id: `ace-step-conditioned:verse1:${RAP_TRACK}:aaaaaaaa`,
  kind: 'ace-step-conditioned',
  modelId: 'ace-step',
  modelVersion: 'repaint',
  output: { uri: `vocal-take:${'a'.repeat(64)}.ogg`, sha256: 'a'.repeat(64), durationSeconds: 6.3 },
  attachedTo: { scope: 'segment', segment: 'verse1', instrument: RAP_TRACK },
  ...over,
});

const words: RapWord[] = [
  { text: 'Saw', startSec: 0.2, endSec: 0.3, line: 0 },
  { text: 'you', startSec: 0.36, endSec: 0.44, line: 0 },
  { text: 'You', startSec: 2.02, endSec: 2.1, line: 1 },
];

const songWith = (...artifacts: unknown[]) => parseSong({ ...base, aiArtifacts: artifacts });
const rapOf = (song: ReturnType<typeof songWith>): AIArtifact => song.aiArtifacts[0]!;

describe('rapWords', () => {
  it('a rap take carries its aligned words, and they survive a round trip', () => {
    const song = songWith(rap({ rapWords: words }));
    expect(rapOf(song).rapWords).toEqual(words);
    expect(parseSong(JSON.parse(JSON.stringify(song)))).toEqual(song);
  });

  it('a take on an older "ACE Rap" track carries them too', () => {
    const song = songWith(rap({ attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'ACE Rap' }, rapWords: words }));
    expect(rapOf(song).rapWords).toEqual(words);
  });

  it('only rap takes carry them', () => {
    expect(() => songWith(rap({ attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'AI Guitar' }, rapWords: words }))).toThrow(/rap take/u);
    expect(() => songWith(rap({ kind: 'soulx-vocal', attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' }, rapWords: words }))).toThrow(/rap take/u);
  });

  it('refuses a word that does not end after it starts', () => {
    expect(() => songWith(rap({ rapWords: [{ text: 'Saw', startSec: 0.3, endSec: 0.3, line: 0 }] }))).toThrow(/ends after/u);
  });

  it('refuses words whose starts go back, or whose lines go back', () => {
    expect(() => songWith(rap({ rapWords: [words[1], words[0]] }))).toThrow(/order/u);
    const back = [words[0], { text: 'x', startSec: 0.5, endSec: 0.6, line: 1 }, { text: 'y', startSec: 0.7, endSec: 0.8, line: 0 }];
    expect(() => songWith(rap({ rapWords: back }))).toThrow(/order/u);
  });

  it('refuses an empty list, an empty word, a negative start and an unknown field', () => {
    expect(() => songWith(rap({ rapWords: [] }))).toThrow();
    expect(() => songWith(rap({ rapWords: [{ ...words[0]!, text: '' }] }))).toThrow();
    expect(() => songWith(rap({ rapWords: [{ ...words[0]!, startSec: -0.1 }] }))).toThrow();
    expect(() => songWith(rap({ rapWords: [{ ...words[0]!, extra: 1 }] }))).toThrow();
    expect(() => songWith(rap({ rapWords: [{ ...words[0]!, line: 0.5 }] }))).toThrow();
  });
});

describe('rapLines', () => {
  it('a rap take keeps the lines it was rapped from', () => {
    const song = songWith(rap({ rapLines: ['saw you first', 'got weak'] }));
    expect(rapOf(song).rapLines).toEqual(['saw you first', 'got weak']);
  });

  it('only rap takes keep them, and never an empty list or line', () => {
    expect(() => songWith(rap({ attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'AI Guitar' }, rapLines: ['a'] }))).toThrow(/rap take/u);
    expect(() => songWith(rap({ rapLines: [] }))).toThrow();
    expect(() => songWith(rap({ rapLines: [''] }))).toThrow();
  });
});
