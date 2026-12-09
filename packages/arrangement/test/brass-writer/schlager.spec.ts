// Schlager brass from the brass writer (docs/superpowers/specs/2026-12-09-brass-writer-design.md). Owner 2026-12-09:
// "Think of it as bar 4 and bar 8 – those could have a slide or a longer stab. And in the rest (say 2 and 6) it's
// shorter."
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { BRASS_STYLES, brassStyleFor, pickVariant } from '../../src/arrangement-polish/brass-writer/styles.js';
import { writeBrassSection } from '../../src/arrangement-polish/brass-writer/write.js';
import type { BarPattern } from '../../src/patterns/types.js';
import type { VocalBar } from '../../src/vocals/types.js';

export const lead = (bars: number, spans: [number, number][]): VocalBar[] => {
  const out: VocalBar[] = Array.from({ length: bars }, () => ({ notes: {} }) as VocalBar);
  for (const [s, e] of spans) {
    const b = Math.floor(s / 4);
    const at = s - b * 4;
    (out[b]!.notes as Record<string, unknown[]>)[at === 0 ? '0.0' : String(at)] = [{ type: 'vocalNote', note: 60, duration: e - s, fullWord: 'la' }];
  }
  return out;
};
const chords = (bars: number) => Array.from({ length: bars }, () => ['C', 'C', 'F', 'F']);
/** Every note as [start, end] in beats from the section's start. */
export const spansOf = (bars: readonly BarPattern[]) =>
  bars.flatMap((b, i) => Object.entries(b.notes).flatMap(([k, evs]) => (evs as { duration: number }[]).map((e) => [i * 4 + Number(k), i * 4 + Number(k) + e.duration] as const)));
const barsWithNotes = (bars: readonly BarPattern[]) => bars.flatMap((b, i) => (Object.keys(b.notes).length > 0 ? [i] : []));
const schlager = BRASS_STYLES['schlager']!;

/** Lines end on beat 3 of bars 2, 4, 6 and 8 and start again on the next bar's downbeat. */
const fourLines = lead(8, [[0, 6], [8, 14], [16, 22], [24, 30]]);

describe('Schlager brass in a sung section', () => {
  it('short stabs answer the breaths in bars 2 and 6, long figures those in bars 4 and 8', () => {
    for (let i = 0; i < 30; i++) {
      const rng = createRng(`s${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, sectionType: 'chorus', solo: false, rng });
      expect(barsWithNotes(out.stabs)).toEqual([1, 5]);
      expect(barsWithNotes(out.long)).toEqual([3, 7]);
    }
  });

  it('never sounds while the lead sings', () => {
    const sung = spansOf(fourLines.map((b) => ({ notes: b.notes }) as unknown as BarPattern));
    for (let i = 0; i < 30; i++) {
      const rng = createRng(`o${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, sectionType: 'verse', solo: false, rng });
      for (const [s, e] of [...spansOf(out.stabs), ...spansOf(out.long)]) {
        for (const [vs, ve] of sung) expect(vs < e - 1e-9 && ve > s + 1e-9, `brass ${s}-${e} vs vocal ${vs}-${ve}`).toBe(false);
      }
    }
  });

  it('a dense lead with no breath of a beat leaves the brass silent', () => {
    const dense = lead(2, [[0, 1.5], [2, 3.5], [4, 5.5], [6, 8]]);
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 2, chords: chords(2), lead: dense, sectionType: 'verse', solo: false, rng: createRng('d') });
    expect([...spansOf(out.stabs), ...spansOf(out.long)]).toEqual([]);
  });

  it('a solo instrument plays one note at a time', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), lead: fourLines, sectionType: 'chorus', solo: true, rng: createRng('solo') });
    for (const b of [...out.stabs, ...out.long]) for (const evs of Object.values(b.notes)) expect((evs as unknown[]).length).toBe(1);
  });
});

describe('Schlager brass where nobody sings', () => {
  it('a short stab on beat 1 of the middle bars, a long figure in the phrase-end bars', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), sectionType: 'intro', solo: false, rng: createRng('u') });
    expect(barsWithNotes(out.stabs)).toEqual([0, 1, 2, 4, 5, 6]);
    expect(out.stabs.every((b, i) => [3, 7].includes(i) || Object.keys(b.notes)[0] === '0.0')).toBe(true);
    expect(barsWithNotes(out.long)).toEqual([3, 7]);
  });
});

describe('styles', () => {
  it('genres without a brass style write Schlager brass', () => {
    expect(brassStyleFor('brightPop')).toBe(schlager);
    expect(brassStyleFor('schlager')).toBe(schlager);
  });
  it('Schlager brass plays in every chorus', () => {
    expect(schlager.sections.chorus).toBe(1);
    expect(schlager.odds).toBe(0.75);
  });
});
