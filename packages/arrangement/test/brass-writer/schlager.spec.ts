// Schlager brass from the brass writer (docs/superpowers/specs/2026-12-09-brass-writer-design.md). Owner 2026-12-09:
// "Think of it as bar 4 and bar 8 – those could have a slide or a longer stab. And in the rest (say 2 and 6) it's
// shorter."
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { BRASS_STYLES, brassStyleFor, pickVariant } from '../../src/arrangement-polish/brass-writer/styles.js';
import { writeBrassSection } from '../../src/arrangement-polish/brass-writer/write.js';
import type { BarPattern } from '../../src/patterns/types.js';
import { lead, spansOf } from './helpers.js';

const chords = (bars: number) => Array.from({ length: bars }, () => ['C', 'C', 'F', 'F']);
const barsWithNotes = (bars: readonly BarPattern[]) => bars.flatMap((b, i) => (Object.keys(b.notes).length > 0 ? [i] : []));
const schlager = BRASS_STYLES['schlager']!;

/** Lines end on beat 3 of bars 2, 4, 6 and 8 and start again on the next bar's downbeat. */
const fourLines = lead(8, [[0, 6], [8, 14], [16, 22], [24, 30]]);

describe('Schlager brass in a sung section', () => {
  it('short stabs answer the breaths in bars 2 and 6, long figures those in bars 4 and 8', () => {
    for (let i = 0; i < 30; i++) {
      const rng = createRng(`s${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, sectionType: 'chorus', solo: false, rng, songRng: rng.fork('song') });
      expect(barsWithNotes(out.stabs)).toEqual([1, 5]);
      expect(barsWithNotes(out.long)).toEqual([3, 7]);
    }
  });

  it('some short answers are doubles (two stabs half a beat apart), the others single, where there is a beat of room', () => {
    let doubles = 0;
    let singles = 0;
    for (let i = 0; i < 40; i++) {
      const rng = createRng(`dbl${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, sectionType: 'chorus', solo: false, rng, songRng: rng.fork('song') });
      for (const b of [1, 5]) {
        const onsets = Object.keys(out.stabs[b]!.notes).map(Number).sort((x, y) => x - y);
        if (onsets.length === 2) {
          doubles++;
          expect(onsets[1]! - onsets[0]!).toBe(0.5);
        } else {
          singles++;
          expect(onsets.length).toBe(1);
        }
      }
    }
    expect(doubles).toBeGreaterThan(20);
    expect(singles).toBeGreaterThan(20);
  });

  it('a breath of less than a beat of room gets a single stab, never a squeezed double', () => {
    // lines end on beat 3.5 of bar 1 and start on the next downbeat: half a beat of room
    const tight = lead(4, [[0, 7.5], [8, 15]]);
    for (let i = 0; i < 20; i++) {
      const rng = createRng(`t${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 4, chords: chords(4), lead: tight, sectionType: 'verse', solo: false, rng, songRng: rng.fork('song') });
      for (const b of out.stabs) expect(Object.keys(b.notes).length).toBeLessThanOrEqual(1);
    }
  });

  it('never sounds while the lead sings', () => {
    const sung = spansOf(fourLines.map((b) => ({ notes: b.notes }) as unknown as BarPattern));
    for (let i = 0; i < 30; i++) {
      const rng = createRng(`o${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, sectionType: 'verse', solo: false, rng, songRng: rng.fork('song') });
      for (const [s, e] of [...spansOf(out.stabs), ...spansOf(out.long)]) {
        for (const [vs, ve] of sung) expect(vs < e - 1e-9 && ve > s + 1e-9, `brass ${s}-${e} vs vocal ${vs}-${ve}`).toBe(false);
      }
    }
  });

  it('a dense lead with no breath of a beat leaves the brass silent', () => {
    const dense = lead(2, [[0, 1.5], [2, 3.5], [4, 5.5], [6, 8]]);
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 2, chords: chords(2), lead: dense, sectionType: 'verse', solo: false, rng: createRng('d'), songRng: createRng('ds') });
    expect([...spansOf(out.stabs), ...spansOf(out.long)]).toEqual([]);
  });

  it('a solo instrument plays one note at a time', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), lead: fourLines, sectionType: 'chorus', solo: true, rng: createRng('solo'), songRng: createRng('ss') });
    for (const b of [...out.stabs, ...out.long]) for (const evs of Object.values(b.notes)) expect((evs as unknown[]).length).toBe(1);
  });
});

describe('Schlager brass where nobody sings', () => {
  it('a short stab on beat 1 of the middle bars, a long figure in the phrase-end bars', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), sectionType: 'intro', solo: false, rng: createRng('u'), songRng: createRng('us') });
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
    expect(schlager.sections(createRng('x'), new Set(['chorus'] as const)).chorus).toBe(1);
    expect(schlager.odds).toBe(0.75);
  });
});
