import { describe, expect, it } from 'vitest';

import { FOUR_FOUR } from '@casperaki/song-schema';
import { wordsOnAiMelody } from '../src/vocals/ai-melody.js';

// 8 bars of eighth notes, a scale up and down: an AI melody busier than its words.
const busy = { bars: 8, notes: Array.from({ length: 64 }, (_, i) => ({ start: i / 2, duration: 0.5, midi: 60 + (i % 8) })) };
const lines = ['sing it out tonight', 'under city lights', 'sing it out tonight', 'hold me till the end'];

describe('wordsOnAiMelody', () => {
  it('puts one note under each syllable, at the pitch the AI sings there', () => {
    const notes = wordsOnAiMelody(FOUR_FOUR, busy, lines, { bpm: 120 });
    expect(notes.length).toBe(5 + 5 + 5 + 5);
    for (const n of notes) expect(n.midi).toBe(60 + (Math.floor(n.start * 2) % 8));
  });

  it('leaves an odd last bar unsung', () => {
    const nine = { bars: 9, notes: [...busy.notes, { start: 32, duration: 4, midi: 67 }] };
    const notes = wordsOnAiMelody(FOUR_FOUR, nine, lines, { bpm: 120 });
    expect(notes.every((n) => n.start + n.duration <= 32 + 1e-6)).toBe(true);
  });

  it('needs a line per two bars', () => {
    expect(() => wordsOnAiMelody(FOUR_FOUR, busy, lines.slice(0, 3), { bpm: 120 })).toThrow(/3 lines for 8 bars/u);
  });
});

import { AI_MELODY_PARAM, applyLyricsFirst, freshGenerateParams, generatorParams, orchestrate, playedMelodyOf } from '../src/index.js';

describe('Write lyrics on an AI melody', () => {
  it('recuts the new words onto the AI rhythm of every chorus', () => {
    const fresh = freshGenerateParams({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'ai-words' });
    const song = orchestrate(fresh);
    const choruses = song.songStructure.filter((s) => s.name.startsWith('chorus'));
    expect(choruses.length).toBeGreaterThan(0);
    const ai = Object.fromEntries(choruses.map((s) => [s.name, { bars: s.bars.length, notes: busy.notes.filter((n) => n.start < s.bars.length * 4) }]));
    const withAi = orchestrate({ ...fresh, params: { ...(fresh.params ?? {}), [AI_MELODY_PARAM]: ai } });
    const bars = choruses[0]!.bars.length;
    const chorusLines = Array.from({ length: bars / 2 }, (_, i) => lines[i % lines.length]!);
    const out = applyLyricsFirst(withAi, { chorus: chorusLines });
    const played = playedMelodyOf(generatorParams(out).params);
    for (const s of choruses) {
      const want = wordsOnAiMelody(FOUR_FOUR, ai[s.name]!, Array.from({ length: s.bars.length / 2 }, (_, i) => chorusLines[i % chorusLines.length]!), { bpm: 120 });
      expect(played[s.name]!.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi }))).toEqual(want);
      expect(played[s.name]!.every((n) => typeof n.word === 'string')).toBe(true);
      const lead = out.arrangement[s.name]!.overrides['Vocal']!.bars.flatMap((b) => Object.values((b as { notes?: Record<string, unknown[]> }).notes ?? {}).flat());
      expect(lead.length).toBe(want.length);
    }
  });
});
