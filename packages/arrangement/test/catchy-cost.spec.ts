// Scoring a melody by its genre's habits, and the three strategies (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { generatorContext } from '../src/context.js';
import { loadPrecedentBank } from '../src/vocals/precedents.js';
import { melodyCost } from '../src/vocals/catchy/cost.js';
import { bankSamples, buildHabits, habitGroup, type HabitGroup, type SungType } from '../src/vocals/catchy/habits.js';
import { precedentNotes, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { songStrategy, strategiesFor } from '../src/vocals/catchy/strategy.js';

const mean = (xs: readonly number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

describe('melodyCost', () => {
  it('transcribed hits cost less than our saved songs, each judged by its own genre', () => {
    const samples = bankSamples();
    const TYPES: Record<string, SungType> = { Verse: 'verse', 'Pre-chorus': 'preChorus', Prechorus: 'preChorus', Chorus: 'chorus', Bridge: 'bridge' };
    const without = new Map<string, ReturnType<typeof buildHabits>>();
    const hits: number[] = [];
    for (const bank of ['drLuke', 'schlager', 'limitedRange']) {
      for (const p of loadPrecedentBank(bank)) {
        const type = TYPES[p.properties.type ?? ''];
        const song = p.properties.source.title ?? p.properties.name!;
        if (!type) continue;
        // judged by habits learned without that song, so no hit can match itself
        if (!without.has(song)) without.set(song, buildHabits(samples.filter((s) => s.song !== song)));
        const group: HabitGroup = samples.find((s) => s.song === song && s.groups.length > 0)?.groups[0] ?? 'luke';
        const { notes, bars } = precedentNotes(p);
        hits.push(melodyCost({ notes, bars, type, habits: without.get(song)![group].sections[type].measures, strategy: 'between', repairedShare: 0 }));
      }
    }
    const saved = JSON.parse(readFileSync(new URL('./fixtures/catchy/saved-songs.json', import.meta.url), 'utf8')) as { genre: string; sections: Record<SungType, { bars: number; notes: [number, number, number][] }> }[];
    const all = buildHabits(samples);
    const ours = saved.flatMap((s) =>
      Object.entries(s.sections).map(([type, sec]) =>
        melodyCost({
          notes: sec.notes.map(([start, duration, midi]) => ({ start, duration, midi })),
          bars: sec.bars,
          type: type as SungType,
          habits: all[habitGroup(s.genre)].sections[type as SungType].measures,
          strategy: 'between',
          repairedShare: 0,
        }),
      ),
    );
    // 2026-12-04: hits 6.2, ours 10.4
    expect(mean(hits)).toBeLessThan(mean(ours));
  });

  const habits = buildHabits(bankSamples()).luke.sections.verse.measures;
  const verse = (midi: number): MelodyNote[] => Array.from({ length: 32 }, (_, i) => ({ start: i, duration: 1, midi: midi + (i % 2) * 2 - 1 }));
  const cost = (midi: number, extra: object = {}) => melodyCost({ notes: verse(midi), bars: 8, type: 'verse', habits, strategy: 'between', repairedShare: 0, chorus: { mean: 66, peak: 72 }, ...extra });

  it('a verse level with the chorus costs more than one 4 semitones under it', () => {
    expect(cost(66)).toBeGreaterThan(cost(62));
    expect(cost(58)).toBeGreaterThan(cost(62));
  });

  it('a note above the chorus peak, a poor word fit and many repairs all cost', () => {
    expect(cost(62, { chorus: { mean: 66, peak: 62 } })).toBeGreaterThan(cost(62));
    expect(cost(62, { wordFit: 8 })).toBeGreaterThan(cost(62));
    expect(cost(62, { repairedShare: 0.5 })).toBeGreaterThan(cost(62));
  });
});

describe('strategies', () => {
  it('Bright Pop draws all three over 60 seeds; Dance only bubblegum', () => {
    const drawn = (genre: string) => new Set(Array.from({ length: 60 }, (_, i) => songStrategy(generatorContext({ genre, key: 'C', bpm: 120, seed: `s${i}` }))));
    expect([...drawn('brightPop')].sort()).toEqual(['between', 'bubblegum', 'edgy']);
    expect([...drawn('casperakiPop')].sort()).toEqual(['between', 'bubblegum', 'edgy']);
    expect([...drawn('edm')]).toEqual(['bubblegum']);
    expect([...drawn('casperakiPopCandidate')]).toEqual(['edgy']);
  });

  it('refuses a genre without one', () => expect(() => strategiesFor('casperakiTechno')).toThrow(/casperakiTechno/));
});
