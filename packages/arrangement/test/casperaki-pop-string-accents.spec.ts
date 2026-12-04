// Casperaki Pop's chorus string accents (owner 2026-12-04, "Hold Me Now 2": "the strings should add accents but not
// another pattern"; no strings at the end of each half of the chorus).
import { describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { ACCENT_RHYTHMS } from '../src/arrangement-polish/string-accents.js';

type Bars = { notes: Record<string, { duration?: number; distanceFromMiddleC?: number }[]> }[];
const SEEDS = ['hmn-a', 'hmn-b', 'hmn-c', 'hmn-d', 'hmn-e', 'hmn-f', 'hmn-g', 'hmn-h', 'hmn-i', 'hmn-j'];
const stringsOf = (song: ReturnType<typeof orchestrate>) => song.instrumentDefinitions.find((d) => d.name === 'PopStrings');

describe('Casperaki Pop chorus string accents', () => {
  it('some new songs get them, only in the choruses, as sparse short stabs resting at the end of each 4 bars', () => {
    let withStrings = 0;
    for (const seed of SEEDS) {
      const song = orchestrate(freshGenerateParams({ genre: 'casperakiPop', key: 'A', bpm: 120, seed }));
      if (!stringsOf(song)) continue;
      withStrings++;
      const allowed = new Set(ACCENT_RHYTHMS.flatMap((r) => r.bars.flat()).map(String));
      for (const [name, seg] of Object.entries(song.arrangement)) {
        const part = seg.overrides['PopStrings'] as { bars: Bars } | undefined;
        if (!name.startsWith('chorus')) {
          expect(seg.instruments['PopStrings'] ?? false, `${seed} ${name}`).toBe(false);
          continue;
        }
        expect(part, `${seed} ${name}`).toBeDefined();
        part!.bars.forEach((bar, b) => {
          const beats = Object.keys(bar.notes);
          if ((b + 1) % 4 === 0) expect(beats, `${seed} ${name} bar ${b + 1}`).toEqual([]);
          else expect(beats.length).toBeGreaterThan(0);
          expect(beats.length).toBeLessThanOrEqual(3);
          for (const k of beats) {
            expect(allowed.has(String(Number.parseFloat(k)))).toBe(true);
            for (const e of bar.notes[k]!) {
              expect(e.duration).toBe(0.25);
              expect(e.distanceFromMiddleC!).toBeGreaterThan(-20);
            }
          }
        });
      }
    }
    expect(withStrings).toBeGreaterThan(0);
    expect(withStrings).toBeLessThan(SEEDS.length);
  });

  it('songs made before the lessons never get them', () => {
    for (const seed of SEEDS.slice(0, 4)) {
      expect(stringsOf(orchestrate({ genre: 'casperakiPop', key: 'A', bpm: 120, seed }))).toBeUndefined();
    }
  });
});
