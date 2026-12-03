// Casperaki Pop – Candidate (owner 2026-12-03: "a new casperaki-pop-candidate style ... If we like it, we keep it"),
// measured from Kim Petras' "Blow It All": half-time groove with a busy two-bar kick, no bass in the verses, a held 808
// under the choruses, intro and outro on hats and synths, a breakdown without hats or bass.
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '../src/index.js';

const songs = Array.from({ length: 6 }, (_, i) => orchestrate(freshGenerateParams({ genre: 'casperakiPopCandidate', key: 'C#m', bpm: 82, seed: `cand-${i}` })));
type Bar = { notes: Record<string, { note?: number; duration?: number }[]> };
const bars = (song: (typeof songs)[number], sec: string, lane: string) => (song.arrangement[sec]!.overrides[lane] as { bars: Bar[] } | undefined)?.bars;
const beatsOf = (bar: Bar, note: number) => Object.entries(bar.notes).filter(([, es]) => es.some((e) => e.note === note)).map(([b]) => Number(b)).sort((a, b) => a - b);
const KICK = 36;
const HAT = 42;

describe('Casperaki Pop – Candidate', () => {
  it('draws one of the two forms, chorus first or verse first', () => {
    const firsts = new Set(songs.map((s) => s.songStructure[1]!.name));
    expect(firsts).toEqual(new Set(['chorus1', 'verse1']));
  });

  it('verses, intros and outros have no bass; choruses do', () => {
    for (const song of songs) {
      for (const s of song.songStructure) {
        const a = song.arrangement[s.name]!;
        const active = (a as { activeLanes?: string[] }).activeLanes ?? Object.keys(a.overrides);
        if (/^(verse|intro|outro|break)/.test(s.name)) expect(active).not.toContain('Bass');
        if (s.name.startsWith('chorus')) expect(active).toContain('Bass');
      }
    }
  });

  it('plays the measured half-time kick; the intro has hats and no kick', () => {
    for (const song of songs) {
      const chorus = bars(song, 'chorus1', 'Drums')!;
      expect(beatsOf(chorus[0]!, KICK)).toEqual([0, 1.5, 1.75, 2.5]);
      expect(beatsOf(chorus[0]!, HAT).length).toBeGreaterThanOrEqual(16);
      const intro = bars(song, 'intro1', 'Drums')!;
      expect(intro.every((b) => beatsOf(b, KICK).length === 0 && beatsOf(b, HAT).length >= 16)).toBe(true);
    }
  });

  it('the bass is an 808 or sub, held a bar under most choruses', () => {
    let held = 0;
    for (const song of songs) {
      expect(['bassesSynth808', 'bassesSynthSub']).toContain(song.instrumentDefinitions.find((d) => d.name === 'Bass')!.lowLevelType);
      const b = bars(song, 'chorus1', 'Bass')!;
      if (b.every((bar) => Object.values(bar.notes).flat().every((e) => e.duration === 4))) held++;
    }
    expect(held).toBeGreaterThan(0);
  });
});
