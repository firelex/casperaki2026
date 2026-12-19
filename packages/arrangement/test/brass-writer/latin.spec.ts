// Latin brass (docs/superpowers/specs/2026-12-09-brass-writer-design.md): brass is a main colour; its stabs sit on the
// song's drum accents (horns against the drums' clave sound wrong) and their anticipations.
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { latinAccentsOf } from '../../src/arrangement-polish/brass-writer/latin-accents.js';
import { BRASS_STYLES, pickVariant } from '../../src/arrangement-polish/brass-writer/styles.js';
import { writeBrassSection } from '../../src/arrangement-polish/brass-writer/write.js';
import type { BarPattern } from '../../src/patterns/types.js';
import { lead, spansOf } from './helpers.js';

/** Two drum bars: kicks on every beat, closed hats on every eighth, `accents` (beats 0–8) on the snare/clap. */
const drums = (accents: readonly number[], accentNote = 38): BarPattern[] =>
  [0, 1].map((bar) => {
    const notes: Record<string, { type: string; note: number }[]> = {};
    const add = (beat: number, note: number) => (notes[beat === 0 ? '0.0' : String(beat)] ??= []).push({ type: 'note', note });
    for (let b = 0; b < 4; b++) add(b, 36);
    for (let b = 0; b < 4; b += 0.5) add(b, 42);
    for (const a of accents) if (Math.floor(a / 4) === bar) add(a - bar * 4, accentNote);
    return { notes } as BarPattern;
  });

const RHYTHMS = [
  [0, 1, 2.5, 3.5, 4.5, 6, 7], // partido alto
  [0, 1.5, 3, 5, 6], // son clave
  [0, 1.5, 3.5, 5, 6], // rumba clave
  [0, 1.5, 3, 3.5, 5, 6, 7.5], // bell
  [1, 2, 4, 5.5, 7], // reverse son clave
];
const latin = BRASS_STYLES['latin']!;
const chords = (bars: number) => Array.from({ length: bars }, () => ['C', 'C', 'G', 'G']);

describe("the drums' accents", () => {
  it('are where the snare, rim, clap and snap hit in the first two bars, whatever rhythm the drums play', () => {
    for (const r of RHYTHMS) expect(latinAccentsOf(drums(r), '4/4')).toEqual(r);
    expect(latinAccentsOf(drums([1, 3, 5, 7], 39), '4/4')).toEqual([1, 3, 5, 7]);
    // a rim shot (a library groove's accent)
    expect(latinAccentsOf(drums([1.5, 3.5, 5.5, 7.5], 37), '4/4')).toEqual([1.5, 3.5, 5.5, 7.5]);
  });
  it('a one-bar drum part repeats', () => {
    expect(latinAccentsOf(drums([1, 3]).slice(0, 1), '4/4')).toEqual([1, 3, 5, 7]);
  });
  it('drums with no snare, clap or snap are an error', () => {
    expect(() => latinAccentsOf(drums([]), '4/4')).toThrow(/no accents/u);
  });
});

describe('Latin brass', () => {
  const onAccents = (beat: number, accents: readonly number[]) => accents.some((a) => Math.abs(((beat % 8) - a + 8) % 8) < 1e-9 || Math.abs(((beat % 8) - (a - 0.5) + 8) % 8) < 1e-9);

  it('where nobody sings, every stab is on an accent or its anticipation', () => {
    for (const r of RHYTHMS) {
      for (let i = 0; i < 10; i++) {
        const rng = createRng(`l${i}`);
        const out = writeBrassSection({ style: latin, variant: pickVariant(latin, rng.fork('v')), bars: 8, chords: chords(8), timeSignature: '4/4', sectionType: 'intro', solo: false, accents: r, rng, songRng: rng.fork('song') });
        const starts = [...spansOf(out.stabs), ...spansOf(out.long)].map(([s]) => s);
        expect(starts.length).toBeGreaterThan(0);
        for (const s of starts) expect(onAccents(s, r), `${s} on ${r.join(',')}`).toBe(true);
      }
    }
  });

  it('a run into the chorus ends exactly where the section ends', () => {
    const rng = createRng('run');
    const out = writeBrassSection({ style: latin, variant: latin.variants[0]!, bars: 4, chords: chords(4), timeSignature: '4/4', sectionType: 'verse', solo: false, accents: RHYTHMS[1]!, nextIsChorus: true, rng, songRng: rng.fork('song') });
    const long = spansOf(out.long);
    expect(Math.max(...long.map(([, e]) => e))).toBe(16);
    expect(long.filter(([s]) => s >= 14).length).toBeGreaterThanOrEqual(2);
  });

  it('never sounds while the lead sings', () => {
    const sung = lead(8, [[0, 5], [8, 13.5], [16, 22], [24, 31]]);
    const vocal = spansOf(sung as unknown as BarPattern[]);
    for (let i = 0; i < 20; i++) {
      const rng = createRng(`ls${i}`);
      const out = writeBrassSection({ style: latin, variant: pickVariant(latin, rng.fork('v')), bars: 8, chords: chords(8), lead: sung, timeSignature: '4/4', sectionType: 'chorus', solo: false, accents: RHYTHMS[i % 5]!, rng, songRng: rng.fork('song') });
      for (const [s, e] of [...spansOf(out.stabs), ...spansOf(out.long)]) {
        for (const [vs, ve] of vocal) expect(vs < e - 1e-9 && ve > s + 1e-9, `brass ${s}-${e} vs vocal ${vs}-${ve}`).toBe(false);
      }
    }
  });

  it('every song and most sections have brass; a run into every chorus', () => {
    expect(latin.odds).toBe(1);
    expect(latin.sections(createRng('x'), new Set(['chorus'] as const))).toMatchObject({ chorus: 1, intro: 1, outro: 1, verse: 0.5 });
    expect(latin.variants.map((v) => v.name).sort()).toEqual(['mambo', 'punches', 'riff']);
    expect(latin.variants.every((v) => v.runIntoChorus)).toBe(true);
  });
});
