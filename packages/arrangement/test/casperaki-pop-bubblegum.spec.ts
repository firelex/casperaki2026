// Casperaki Pop – Bubblegum (owner 2026-12-02): a genre recipe measured from Kim Petras' "Heart to Break"
// (docs/70-casperaki-pop-bubblegum.md): its structure, one chord loop, four-on-the-floor drums with chorus-only hats, a
// pushed sub bass, a sidechain pump, no guitars.
import { describe, expect, it } from 'vitest';
import { parseChord } from '@casperaki/music-theory';

import { orchestrate } from '../src/index.js';
import { pumpPoints } from '../src/arrangement-polish/sidechain-pump.js';

const GENRE = 'casperakiPopBubblegum';
const songs = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'].map((seed, i) => orchestrate({ genre: GENRE, key: i % 2 ? 'Am' : 'B', bpm: 109, seed }));
type Bars = { notes: Record<string, { type: string; note?: number; duration?: number }[]> }[];
const bars = (song: (typeof songs)[number], section: string, lane: string) => (song.arrangement[section]!.overrides[lane] as { bars: Bars } | undefined)?.bars;
const notes = (bar: Bars[number]) => Object.entries(bar.notes).flatMap(([k, es]) => es.map((e) => ({ beat: Number(k), ...e })));
const KICK = 36;
const HAT = 42;

describe('Casperaki Pop – Bubblegum', () => {
  it('has the reference song\'s sections', () => {
    for (const song of songs) {
      expect(song.songStructure.map((s) => `${s.name}:${s.bars.length}`)).toEqual([
        'intro1:2', 'verse1:8', 'preChorus1:8', 'chorus1:16', 'verse2:8', 'preChorus2:8', 'chorus2:16',
        'bridge1:8', 'break1:4', 'preChorus3:8', 'chorus3:16', 'outro1:4',
      ]);
    }
  });

  it('plays IV–V–I–vi everywhere, the verses on the I; a minor song plays its relative major\'s loop', () => {
    const b = songs[0]!;
    expect(b.songStructure.find((s) => s.name === 'chorus1')!.bars.slice(0, 4).map((x) => x.chords[0])).toEqual(['E', 'F#', 'B', 'G#m']);
    expect(new Set(b.songStructure.find((s) => s.name === 'verse1')!.bars.flatMap((x) => x.chords))).toEqual(new Set(['B']));
    const am = songs[1]!;
    expect(am.songStructure.find((s) => s.name === 'preChorus1')!.bars.slice(0, 4).map((x) => x.chords[0])).toEqual(['F', 'G', 'C', 'Am']);
  });

  it('the sung melody\'s held notes sit on the loop\'s chords', () => {
    for (const song of songs) {
      const vocal = song.instrumentDefinitions.find((d) => d.name === 'Vocal');
      if (!vocal) continue;
      for (const s of song.songStructure) {
        const lead = bars(song, s.name, 'Vocal');
        if (!lead) continue;
        lead.forEach((bar, i) =>
          notes(bar).forEach((n) => {
            if ((n.duration ?? 0) < 1) return;
            const chord = parseChord(s.bars[i]!.chords[Math.min(3, Math.floor(n.beat))]!);
            const tones = chord.intervals.map((iv) => (chord.root + iv) % 12);
            expect(tones, `${s.name} bar ${i} beat ${n.beat}`).toContain(n.note! % 12);
          }),
        );
      }
    }
  });

  it('drums: a kick on every beat and the backbeat everywhere; hats only in the chorus, drop and outro; none in the break', () => {
    for (const song of songs) {
      for (const s of song.songStructure) {
        const drums = bars(song, s.name, 'Drums');
        if (s.name.startsWith('break')) {
          expect(drums, s.name).toBeUndefined();
          continue;
        }
        expect(drums, s.name).toBeDefined();
        const stopBar = s.name === 'preChorus3' ? drums!.length - 1 : -1;
        drums!.forEach((bar, i) => {
          const ns = notes(bar);
          if (i !== stopBar) expect(ns.filter((n) => n.note === KICK).map((n) => n.beat), `${s.name} bar ${i}`).toEqual([0, 1, 2, 3]);
          const hats = ns.some((n) => n.note === HAT);
          expect(hats, `${s.name} hats`).toBe(/^(chorus|bridge|outro)/.test(s.name));
        });
      }
    }
  });

  it('only the build before the last chorus stops', () => {
    for (const song of songs) {
      for (const name of ['preChorus1', 'preChorus2', 'preChorus3']) {
        const last = bars(song, name, 'Drums')!.at(-1)!;
        expect(notes(last).some((n) => n.note === KICK), name).toBe(name !== 'preChorus3');
      }
    }
  });

  it('the bass is a sub note a bar on the chord root, pushed in a 16th after beat 4 of the bar before', () => {
    for (const song of songs) {
      const s = song.songStructure.find((x) => x.name === 'chorus1')!;
      const bass = bars(song, 'chorus1', 'Bass')!;
      expect(notes(bass[0]!).map((n) => n.beat)).toEqual([0, 3.25]);
      for (let i = 0; i + 1 < bass.length; i++) {
        const pushed = notes(bass[i]!).find((n) => n.beat === 3.25)!;
        expect(pushed.note! % 12).toBe(parseChord(s.bars[i + 1]!.chords[0]!).root % 12);
        expect(pushed.note!).toBeGreaterThanOrEqual(24);
        expect(pushed.note!).toBeLessThan(36);
        expect(pushed.duration).toBe(2.5);
      }
      expect(notes(bass.at(-1)!).map((n) => n.beat)).toEqual([]);
    }
  });

  it('the bass and synths pump on every beat wherever the drums play; nothing pumps in the break', () => {
    for (const song of songs) {
      const lanes = new Map(song.instrumentDefinitions.map((d) => [d.name, String(d.type ?? '')]));
      const chorus = song.arrangement['chorus1']!.signalProcessors as Record<string, { volume?: { value: number }[] }>;
      expect(chorus['Bass']?.volume?.length).toBe(16 * 4 * 7);
      expect(Math.min(...chorus['Bass']!.volume!.map((p) => p.value))).toBe(-12);
      const synthPumps = Object.entries(chorus).filter(([l, b]) => l !== 'Bass' && b.volume);
      expect(synthPumps.length, JSON.stringify([...lanes])).toBeGreaterThan(0);
      for (const [, b] of synthPumps) expect(Math.min(...b.volume!.map((p) => p.value))).toBe(-6);
      const brk = song.arrangement['break1']!.signalProcessors as Record<string, { volume?: unknown[] }>;
      expect(Object.values(brk).some((b) => b.volume)).toBe(false);
    }
  });

  it('pump points: a duck on every beat at the tempo', () => {
    const p = pumpPoints(1, 120, 12, '4/4');
    expect(p).toHaveLength(28);
    expect(p[2]).toEqual({ pointIn32ndNotes: 1, pointInSeconds: 0.0625, value: -12 });
    expect(p.at(-1)!.pointInSeconds).toBeCloseTo(3.8 * 0.5);
  });

  it('no guitars; the break is the pad alone; the verse drums, bass and pad', () => {
    for (const song of songs) {
      expect(song.instrumentDefinitions.filter((d) => /guitar/i.test(String(d.lowLevelType)))).toEqual([]);
      expect(Object.keys(song.arrangement['break1']!.overrides).filter((l) => !/Vocal|Backing/.test(l))).toEqual(['Pad']);
      expect(Object.keys(song.arrangement['verse1']!.overrides).filter((l) => !/Vocal|Backing/.test(l)).sort()).toEqual(['Bass', 'Drums', 'Pad']);
    }
  });
});
