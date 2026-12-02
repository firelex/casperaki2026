// Chords given for sections (params.chords) stay through every step, sung sections included (owner 2026-12-02: "Leave
// melody just copy it and redo with a casperaki pop vibe": a song's arrangement made again on its own chords).
import { describe, expect, it } from 'vitest';

import { orchestrate } from '../src/index.js';

describe('explicit chords', () => {
  const base = { genre: 'casperakiPop', key: 'E', bpm: 120, seed: 'chords-kept' } as const;
  const plain = orchestrate(base);
  const chorus = plain.songStructure.find((s) => s.name.startsWith('chorus'))!;
  const given = chorus.bars.map((_, i) => (i % 2 === 0 ? ['C#m', 'C#m', 'C#m', 'C#m'] : ['A', 'A', 'A', 'A']));

  it('a sung section plays the chords it was given, the other sections theirs', () => {
    const song = orchestrate({ ...base, params: { chords: { [chorus.name]: given } } });
    expect(song.songStructure.find((s) => s.name === chorus.name)!.bars.map((b) => b.chords)).toEqual(given);
    const verse = song.songStructure.find((s) => s.name === 'verse1')!;
    expect(verse.bars.map((b) => b.chords)).toEqual(plain.songStructure.find((s) => s.name === 'verse1')!.bars.map((b) => b.chords));
  });

  it('throws for a section the song does not have, or the wrong number of bars', () => {
    expect(() => orchestrate({ ...base, params: { chords: { solo9: given } } })).toThrow(/no section "solo9"/);
    expect(() => orchestrate({ ...base, params: { chords: { [chorus.name]: given.slice(1) } } })).toThrow(/bars of chords expected/);
  });
});
