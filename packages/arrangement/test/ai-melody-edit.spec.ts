import { describe, expect, it } from 'vitest';

import { FOUR_FOUR } from '@casperaki/song-schema';
import { applyAiMelody, applyHummedMelody, applyLyricsFirst, fitAiSection, freshGenerateParams, generatorParams, orchestrate, playedMelodyOf, tileNotes, writeMelody, AI_MELODY_PARAM } from '../src/index.js';

const bar = (c: string) => [c, c, c, c];
const ai = {
  chords: [bar('F'), bar('G'), bar('Am'), bar('C')],
  vocal: Array.from({ length: 32 }, (_, i) => ({ start: i / 2, duration: 0.5, midi: 64 + (i % 5) })),
};

describe('fitAiSection', () => {
  it('cuts a longer AI section at the end and repeats a shorter one from its start', () => {
    expect(fitAiSection(FOUR_FOUR, ai, 2).chords).toEqual([bar('F'), bar('G')]);
    expect(fitAiSection(FOUR_FOUR, ai, 2).vocal.every((n) => n.start < 8)).toBe(true);
    const eight = fitAiSection(FOUR_FOUR, ai, 8);
    expect(eight.chords.map((b) => b[0])).toEqual(['F', 'G', 'Am', 'C', 'F', 'G', 'Am', 'C']);
    expect(eight.vocal.length).toBe(64);
    expect(eight.vocal[32]).toEqual({ start: 16, duration: 0.5, midi: 64 + 0 });
  });

  it('tiles a hummed 8 bars to 16, and cuts them to 4', () => {
    const hum = [{ start: 0, duration: 2, midi: 60 }, { start: 30, duration: 4, midi: 62 }];
    expect(tileNotes(FOUR_FOUR, hum, 8, 16)).toEqual([hum[0], { start: 30, duration: 2, midi: 62 }, { start: 32, duration: 2, midi: 60 }, { start: 62, duration: 2, midi: 62 }]);
    expect(tileNotes(FOUR_FOUR, hum, 8, 4)).toEqual([hum[0]]);
  });
});

// A bright pop song with its melody shown and words in every chorus.
function songWithWords() {
  const song = writeMelody(orchestrate(freshGenerateParams({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'ai-edit' })));
  const chorus = song.songStructure.find((s) => s.name.startsWith('chorus'))!;
  const lines = Array.from({ length: chorus.bars.length / 2 }, (_, i) => ['sing it out tonight', 'under city lights'][i % 2]!);
  return { song: applyLyricsFirst(song, { chorus: lines }), bars: chorus.bars.length };
}

describe('applyAiMelody', () => {
  it("gives every chorus the AI's chords and melody with its words, and leaves the verses alone", () => {
    const { song, bars } = songWithWords();
    const verse = song.songStructure.find((s) => s.name.startsWith('verse'))!;
    const out = applyAiMelody(song, { types: ['chorus'], sections: { chorus: ai } });
    const want = fitAiSection(FOUR_FOUR, ai, bars).chords;
    for (const s of out.songStructure.filter((x) => x.name.startsWith('chorus'))) {
      expect(s.bars.map((b) => b.chords)).toEqual(want);
      const played = playedMelodyOf(generatorParams(out).params)[s.name]!;
      expect(played.length).toBeGreaterThan(0);
      expect(played.every((n) => typeof n.word === 'string')).toBe(true);
      expect(played.every((n) => n.midi >= 64 && n.midi <= 68)).toBe(true);
    }
    expect(out.songStructure.find((s) => s.name === verse.name)!.bars).toEqual(verse.bars);
    expect(out.arrangement[verse.name]!.overrides['Vocal']).toEqual(song.arrangement[verse.name]!.overrides['Vocal']);
    expect(Object.keys((generatorParams(out).params ?? {})[AI_MELODY_PARAM] as object).every((n) => n.startsWith('chorus'))).toBe(true);
  });

  it('names a kind the AI did not write', () => {
    const { song } = songWithWords();
    expect(() => applyAiMelody(song, { types: ['chorus'], sections: { verse: ai } })).toThrow(/The AI wrote no chorus/u);
  });
});

describe('applyHummedMelody', () => {
  it('puts the hum into every chorus, its words on the notes', () => {
    const { song, bars } = songWithWords();
    const hum = { bars: 8, notes: Array.from({ length: 40 }, (_, i) => ({ start: i * 0.75, duration: 0.5, midi: 67 })) };
    const out = applyHummedMelody(song, 'chorus', hum);
    for (const s of out.songStructure.filter((x) => x.name.startsWith('chorus'))) {
      const played = playedMelodyOf(generatorParams(out).params)[s.name]!;
      expect(played.map((n) => n.start)).toEqual(tileNotes(FOUR_FOUR, hum.notes, 8, bars).map((n) => n.start));
      expect(played.some((n) => typeof n.word === 'string')).toBe(true);
    }
  });
  it('refuses a song in 3/4 or 6/8 (a hum is common time): 400 hum_metre, before the song is read', () => {
    for (const ts of ['3/4', '6/8'] as const) {
      const song = orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 96, seed: `hum-${ts}`, timeSignature: ts, allowAnyMetre: true }));
      const hum = { bars: 8, notes: [{ start: 0, duration: 1, midi: 67 }] };
      expect(() => applyHummedMelody(song, 'chorus', hum)).toThrow(expect.objectContaining({ status: 400, code: 'hum_metre', message: `A hummed melody is in 4/4 (8 bars of four beats), but this song is in ${ts}. Hum a melody for a 4/4 song.` }));
    }
  });
});
