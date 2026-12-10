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

  /** Each bar's stab onsets (beats within the bar). */
  const onsets = (bars: readonly BarPattern[]) => bars.map((b) => Object.keys(b.notes).map(Number).sort((x, y) => x - y));
  const write = (leadBars: ReturnType<typeof lead>, bars: number, seed: string) => {
    const rng = createRng(seed);
    return writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars, chords: chords(bars), lead: leadBars, sectionType: 'verse', solo: false, rng, songRng: rng.fork('song') });
  };

  it('short answers build through each 8 bars: first 4 bars single then double, next 4 double then triple; the next 8 repeat', () => {
    // lines end on beat 2 of bars 1, 2, 5, 6, 9, 10, 13, 14 (two beats of room each); bars 4, 8, 12, 16 sung through
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 16; bar++) if (bar % 4 !== 3) spans.push([bar * 4, bar * 4 + (bar % 4 === 0 ? 4 : 2)]);
    spans.push(...[3, 7, 11, 15].map((bar) => [bar * 4, bar * 4 + 4] as [number, number]));
    const leadBars = lead(16, spans.sort((x, y) => x[0] - y[0]));
    for (let i = 0; i < 10; i++) {
      const hits = onsets(write(leadBars, 16, `b${i}`).stabs).map((o) => o.length);
      expect(hits).toEqual([0, 1, 2, 0, 0, 2, 3, 0, 0, 1, 2, 0, 0, 2, 3, 0]);
    }
  });

  it("a double's and a triple's hits are half a beat apart", () => {
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) spans.push([bar * 4, bar * 4 + (bar % 4 === 0 || bar % 4 === 3 ? 4 : 2)]);
    const out = onsets(write(lead(8, spans), 8, 'gap').stabs);
    expect(out[2]).toEqual([2, 2.5]);
    expect(out[6]).toEqual([2, 2.5, 3]);
  });

  it('an answer has only as many hits as its room holds: a double needs a beat, a triple a beat and a half', () => {
    // as above, but the lines in bars 2 and 6 end on beat 3 (one beat of room): bar 6's triple becomes a double
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) spans.push([bar * 4, bar * 4 + (bar % 4 === 0 || bar % 4 === 3 ? 4 : bar % 4 === 2 ? 3 : 2)]);
    const out = onsets(write(lead(8, spans), 8, 'room').stabs).map((o) => o.length);
    expect(out).toEqual([0, 1, 2, 0, 0, 2, 2, 0]);
    // half a beat of room: a single
    const tight: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) tight.push([bar * 4, bar * 4 + (bar % 4 === 0 || bar % 4 === 3 ? 4 : 3.5)]);
    expect(onsets(write(lead(8, tight), 8, 'tight').stabs).every((o) => o.length <= 1)).toBe(true);
  });

  it("a phrase end's long figure comes in as soon as the line ends, on the half beat (not the next whole beat)", () => {
    // the line in bar 8 ends on beat 3.5 (index 7, beat 2.5 from the bar's start), then nothing until the section ends
    const leadBars = lead(8, [[0, 28], [28, 30.5]]);
    for (let i = 0; i < 10; i++) {
      const long = write(leadBars, 8, `late${i}`).long;
      expect(Math.min(...Object.keys(long[7]!.notes).map(Number))).toBe(2.5);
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
