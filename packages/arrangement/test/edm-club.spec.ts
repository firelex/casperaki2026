// EDM ("Dance"), club form (owner 2026-12-02: "make EDM more varied, more club-like", after David Guetta & OneRepublic's
// "I Don't Wanna Wait"; docs/71-edm-club.md). EDM keeps its genre; its own recipe (BASE_GENRE_RECIPES.edm) sets the form.
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';

import { orchestrate } from '../src/index.js';

const songs = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'].map((seed) => orchestrate({ genre: 'edm', key: 'A', bpm: 128, seed }));
type Bars = { notes: Record<string, { type: string; note?: number; duration?: number }[]> }[];
const bars = (song: (typeof songs)[number], section: string, lane: string) => (song.arrangement[section]!.overrides[lane] as { bars: Bars } | undefined)?.bars;
const notes = (bar: Bars[number]) => Object.entries(bar.notes).flatMap(([k, es]) => es.map((e) => ({ beat: Number(k), ...e })));
const lanesOf = (song: (typeof songs)[number], section: string) => Object.keys(song.arrangement[section]!.overrides).filter((l) => !/Vocal|Backing/.test(l));
const familyOf = (song: (typeof songs)[number], lane: string) => String(song.instrumentDefinitions.find((d) => d.name === lane)?.lowLevelType ?? '');

describe('EDM, club form', () => {
  it('stays the edm genre and draws its form from three: a drumless sung chorus, then the drop (the bridge)', () => {
    const forms = new Set(songs.map((s) => s.songStructure.map((x) => `${x.name}:${x.bars.length}`).join(' ')));
    expect(forms.size).toBeGreaterThan(1);
    for (const song of songs) {
      expect(song.genre).toBe('edm');
      const names = song.songStructure.map((s) => s.name);
      expect(names[0]).toBe('intro1');
      expect(names.at(-1)).toBe('outro1');
      expect(names[names.indexOf('chorus1') + 1]).toBe('bridge1');
    }
  });

  it('no drums in the intro, sung chorus and outro; no guitars, pop strings or brass', () => {
    for (const song of songs) {
      for (const s of song.songStructure.filter((x) => /^(intro|chorus|outro)/.test(x.name))) expect(lanesOf(song, s.name), s.name).not.toContain('Drums');
      expect(song.instrumentDefinitions.map((d) => String(d.lowLevelType)).filter((t) => /[Gg]uitar|popHigh|popLow|popStrings|popBrass/.test(t))).toEqual([]);
    }
  });

  it('every section plays one four-chord loop', () => {
    for (const song of songs) {
      const firsts = new Set(song.songStructure.map((s) => s.bars.slice(0, 4).map((b) => b.chords[0]).join(' ')));
      expect(firsts.size, [...firsts].join(' | ')).toBe(1);
    }
  });

  it('the drop: kick on every beat, clap on 2 and 4, open hats on the &; the bass a club line; the leads chord stabs', () => {
    for (const song of songs) {
      const drums = bars(song, 'bridge1', 'Drums')!;
      const first = notes(drums[0]!);
      expect(first.filter((n) => n.note === 36).map((n) => n.beat)).toEqual([0, 1, 2, 3]);
      expect(first.filter((n) => n.note === 39).map((n) => n.beat)).toEqual([1, 3]);
      expect(first.filter((n) => n.note === 46).map((n) => n.beat)).toEqual([0.5, 1.5, 2.5, 3.5]);
      const bass = bars(song, 'bridge1', 'Bass')!;
      expect(notes(bass[0]!).some((n) => n.beat % 1 === 0), 'the bass leaves the beat to the kick').toBe(false);
      for (const n of notes(bass[1]!)) expect(n.note!).toBeLessThan(52);
      const s = song.songStructure.find((x) => x.name === 'bridge1')!;
      const leads = lanesOf(song, 'bridge1').filter((l) => /^(Synths|PluckedSynths)/.test(l));
      expect(leads.length).toBeGreaterThan(0);
      for (const lane of leads) {
        for (const n of notes(bars(song, 'bridge1', lane)![0]!)) {
          const chord = parseChord(s.bars[0]!.chords[Math.floor(n.beat)]!);
          expect(chord.intervals.map((iv) => (chord.root + iv) % 12), `${lane} ${n.beat}`).toContain(n.note! % 12);
          expect(n.duration).toBe(0.25);
        }
      }
    }
  });

  it('the bass and synths pump in the drop; the build stops before the chorus', () => {
    for (const song of songs) {
      const sp = song.arrangement['bridge1']!.signalProcessors as Record<string, { volume?: { value: number }[] }>;
      expect(Math.min(...sp['Bass']!.volume!.map((p) => p.value))).toBe(-8);
      const pre = bars(song, 'preChorus1', 'Drums')!;
      expect(notes(pre.at(-1)!).filter((n) => n.note === 36)).toEqual([]);
    }
  });
});
