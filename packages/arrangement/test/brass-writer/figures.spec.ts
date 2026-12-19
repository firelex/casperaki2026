// The brass writer's voicings and figures (docs/superpowers/specs/2026-12-09-brass-writer-design.md): low voicings
// (owner 2026-12-09: "I like the lower stabs better than the higher ones"); short stabs on the Staccato track, long
// stabs, slides, runs and swells on the Legato one.
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { lowVoicing, placeFigure, toBars, type Placed } from '../../src/arrangement-polish/brass-writer/figures.js';

const seeds = Array.from({ length: 200 }, (_, i) => createRng(`v${i}`));
const end = (p: Placed) => p.at + p.duration;

describe('low voicings', () => {
  it('two or three closed notes, the top at most E4, the lowest at least G3, no octave on top', () => {
    for (const rng of seeds) {
      const v = lowVoicing(rng, false);
      expect(v.length === 2 || v.length === 3).toBe(true);
      expect(Math.max(...v)).toBeLessThanOrEqual(4);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(-5);
      for (let i = 1; i < v.length; i++) {
        expect(v[i]! - v[i - 1]!).toBeGreaterThanOrEqual(3);
        expect(v[i]! - v[i - 1]!).toBeLessThanOrEqual(5);
      }
    }
  });
  it('a solo instrument plays one note', () => {
    for (const rng of seeds.slice(0, 20)) expect(lowVoicing(rng, true)).toHaveLength(1);
  });
});

describe('figures', () => {
  const v = [-3, 1, 4];
  it('a short stab: the voicing, half a beat at most, on the stabs track', () => {
    const out = placeFigure({ kind: 'shortStab', at: 6, room: 2 }, v, createRng('s'), '4/4');
    expect(out.map((p) => [p.role, p.at, p.duration, p.distance])).toEqual([['stabs', 6, 0.5, -3], ['stabs', 6, 0.5, 1], ['stabs', 6, 0.5, 4]]);
    expect(placeFigure({ kind: 'shortStab', at: 6, room: 0.5 }, v, createRng('s'), '4/4').every((p) => p.duration === 0.5)).toBe(true);
  });

  it('a long stab: held up to two beats, on the long track, ending in its room', () => {
    expect(placeFigure({ kind: 'longStab', at: 14, room: 1.5 }, v, createRng('l'), '4/4').map((p) => [p.role, p.duration])).toEqual([['long', 1.5], ['long', 1.5], ['long', 1.5]]);
    expect(placeFigure({ kind: 'longStab', at: 14, room: 5 }, v, createRng('l'), '4/4').every((p) => p.duration === 2)).toBe(true);
  });

  it('a slide: two or three rising sixteenths into a long stab, all on the long track, within its room', () => {
    for (const rng of seeds.slice(0, 50)) {
      const out = placeFigure({ kind: 'slide', at: 12, room: 2 }, v, rng, '4/4');
      expect(out.every((p) => p.role === 'long')).toBe(true);
      const run = out.filter((p) => p.step !== undefined && p.step < 0);
      expect(run.length === 2 || run.length === 3).toBe(true);
      run.forEach((p, i) => {
        expect(p.at).toBe(12 + i * 0.25);
        expect(p.duration).toBe(0.25);
        if (i > 0) expect(p.step!).toBeGreaterThan(run[i - 1]!.step!);
      });
      const target = out.filter((p) => !run.includes(p));
      const targetAt = 12 + run.length * 0.25;
      expect(target.every((p) => p.at === targetAt)).toBe(true);
      // the target's top is the run's destination (the chord tone the run climbs to)
      expect(target.some((p) => p.step === 0)).toBe(true);
      expect(Math.max(...out.map(end))).toBeLessThanOrEqual(14);
    }
  });

  it('a slide needs a beat of room', () => {
    expect(() => placeFigure({ kind: 'slide', at: 0, room: 0.75 }, v, createRng('x'), '4/4')).toThrow(/room/u);
  });

  it('a riff: a stab on each onset, each ending before the next, on the stabs track', () => {
    const out = placeFigure({ kind: 'riff', at: 0, room: 8, rhythm: [0, 1.5, 3, 5, 6] }, [1, 4], createRng('r'), '4/4');
    expect([...new Set(out.map((p) => p.at))]).toEqual([0, 1.5, 3, 5, 6]);
    expect(out.every((p) => p.role === 'stabs' && p.duration <= 0.5)).toBe(true);
  });

  it('a run: rising eighths that end where its room ends, on the long track', () => {
    const out = placeFigure({ kind: 'run', at: 30, room: 2 }, v, createRng('u'), '4/4');
    expect(out.every((p) => p.role === 'long' && p.step !== undefined)).toBe(true);
    expect(Math.max(...out.map(end))).toBe(32);
    for (let i = 1; i < out.length; i++) expect(out[i]!.step!).toBeGreaterThan(out[i - 1]!.step!);
  });

  it('a swell: one long voicing over a bar or its whole room', () => {
    const out = placeFigure({ kind: 'swell', at: 12, room: 6 }, v, createRng('w'), '4/4');
    expect(out.every((p) => p.role === 'long' && p.at === 12 && p.duration === 4)).toBe(true);
  });

  it('nothing ends past its room', () => {
    for (const kind of ['shortStab', 'longStab', 'slide', 'run', 'swell'] as const) {
      for (const room of [1, 1.25, 2, 3]) {
        const out = placeFigure({ kind, at: 4, room }, v, createRng(`${kind}${room}`), '4/4');
        expect(Math.max(...out.map(end)), `${kind} ${room}`).toBeLessThanOrEqual(4 + room + 1e-9);
      }
    }
  });
});

describe('to bars', () => {
  const chords = [['C', 'C', 'F', 'F'], ['G', 'G', 'G', 'G']];
  it('each note takes the chord at its own start, across a chord change inside a slide', () => {
    const placed: Placed[] = [
      { role: 'long', at: 1.5, duration: 0.25, step: -3 },
      { role: 'long', at: 1.75, duration: 0.25, step: -1 },
      { role: 'long', at: 2, duration: 2, distance: -3 },
      { role: 'long', at: 2, duration: 2, step: 0 },
      { role: 'stabs', at: 4, duration: 0.5, distance: 1 },
    ];
    const long = toBars(placed, 'long', 2, chords, '4/4');
    expect(Object.entries(long[0]!.notes).map(([k, evs]) => [k, (evs as { chord: string }[]).map((e) => e.chord)])).toEqual([
      ['1.5', ['C']],
      ['1.75', ['C']],
      ['2.0', ['F', 'F']],
    ]);
    expect(long[0]!.notes['1.5']).toEqual([{ type: 'noteRelative', chord: 'C', octave: 4, direction: 'up', note: 2, offset: -3, duration: 0.25 }]);
    expect(long[0]!.notes['2.0']![0]).toEqual({ type: 'noteRelative', chord: 'F', distanceFromMiddleC: -3, duration: 2 });
    expect(long[1]!.notes).toEqual({});
    const stabs = toBars(placed, 'stabs', 2, chords, '4/4');
    expect(stabs[1]!.notes['0.0']).toEqual([{ type: 'noteRelative', chord: 'G', distanceFromMiddleC: 1, duration: 0.5 }]);
  });

  it('a missing chord is an error', () => {
    expect(() => toBars([{ role: 'stabs', at: 9, duration: 0.5, distance: 0 }], 'stabs', 3, chords, '4/4')).toThrow(/bar 3 has no chord/u);
  });
});
