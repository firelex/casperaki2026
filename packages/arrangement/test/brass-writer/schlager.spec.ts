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
  const write = (leadBars: ReturnType<typeof lead>, bars: number, seed: string, sectionType: 'verse' | 'chorus' = 'verse', songSeed?: string) => {
    const rng = createRng(seed);
    return writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars, chords: chords(bars), lead: leadBars, sectionType, solo: false, rng, songRng: createRng(songSeed ?? `${seed}-song`) });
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

  it("in a chorus, a double's and a triple's hits are half a beat apart, from the beat after the line", () => {
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) spans.push([bar * 4, bar * 4 + (bar % 4 === 0 || bar % 4 === 3 ? 4 : 2)]);
    const out = onsets(write(lead(8, spans), 8, 'gap', 'chorus').stabs);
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

  /** Lines end on beat 2 of bars 1, 2, 5, 6 (and 9, 10, 13, 14): two beats of room; the other bars sung through. */
  const answering = (bars: number) => {
    const spans: [number, number][] = [];
    for (let bar = 0; bar < bars; bar++) spans.push([bar * 4, bar * 4 + (bar % 4 === 1 || bar % 4 === 2 ? 2 : 4)]);
    return lead(bars, spans);
  };

  it('outside the chorus the answers are syncopated: most start off the beat, and no double or triple is evenly spaced', () => {
    let offBeat = 0;
    let answers = 0;
    for (let i = 0; i < 20; i++) {
      for (const hits of onsets(write(answering(8), 8, `sync${i}`).stabs).filter((o) => o.length > 0)) {
        answers++;
        if (hits[0]! % 1 !== 0) offBeat++;
        const gaps = hits.slice(1).map((h, j) => h - hits[j]!);
        if (gaps.length === 1) expect(gaps[0]).not.toBe(0.5);
        if (gaps.length === 2) expect(gaps[0]).not.toBe(gaps[1]);
      }
    }
    expect(offBeat / answers).toBeGreaterThan(0.5);
  });

  it("consecutive answers have different rhythms; the next 8 bars and the song's other verses repeat them", () => {
    for (let i = 0; i < 10; i++) {
      const rhythm = (o: number[]) => o.map((h) => h - Math.floor(h)).join(',');
      const first = onsets(write(answering(16), 16, `rep${i}-a`, 'verse', `song${i}`).stabs);
      const other = onsets(write(answering(16), 16, `rep${i}-b`, 'verse', `song${i}`).stabs);
      const answers = first.filter((o) => o.length > 0).map(rhythm);
      for (let j = 1; j < answers.length / 2; j++) expect(answers[j]).not.toBe(answers[j - 1]);
      expect(answers.slice(answers.length / 2)).toEqual(answers.slice(0, answers.length / 2));
      expect(other.map(rhythm)).toEqual(first.map(rhythm));
    }
  });

  it('neighbouring answers differ in rhythm even when their rooms differ', () => {
    // If I was boss's verse: answers in bars 1, 2, 3 and 6 with 1, 1, 3.5 and 1.5 beats of room (bars 4–5, 7–8 sung)
    const leadBars = lead(8, [[0, 3], [4, 7], [8, 10], [13.5, 16], [16, 20], [20, 22], [23.5, 24], [24, 28], [28, 32]]);
    for (let i = 0; i < 40; i++) {
      const answers = onsets(write(leadBars, 8, `nb${i}`, 'verse', `nbs${i}`).stabs).filter((o) => o.length > 0).map((o) => o.map((h) => h % 1).join(','));
      for (let j = 1; j < answers.length; j++) expect(answers[j], answers.join(' | ')).not.toBe(answers[j - 1]);
    }
  });

  it('a phrase that ends on a held note gets its long figure under the held note, a beat after the note starts', () => {
    // bar 8 holds a note from its downbeat for 2.5 beats (the line ends on beat 3.5); nothing after it
    const leadBars = lead(8, [[0, 28], [28, 30.5]]);
    for (let i = 0; i < 10; i++) {
      const long = write(leadBars, 8, `held${i}`).long;
      expect(Math.min(...Object.keys(long[7]!.notes).map(Number))).toBe(1);
    }
  });

  it('a held note shorter than a beat and a half keeps the brass out until the line ends', () => {
    // bar 8 holds from beat 2 for a beat (line ends on beat 3): the long figure comes in on beat 3
    const leadBars = lead(8, [[0, 28], [28, 29], [29, 30]]);
    for (let i = 0; i < 10; i++) expect(Math.min(...Object.keys(write(leadBars, 8, `short${i}`).long[7]!.notes).map(Number))).toBe(2);
  });

  it("a phrase end's long figure comes in as soon as the line ends, on the half beat (not the next whole beat)", () => {
    // the line in bar 8 ends on beat 3.5 (index 7, beat 2.5 from the bar's start) after short notes, then nothing
    const leadBars = lead(8, [[0, 28], [28, 29], [29, 30], [30, 30.5]]);
    for (let i = 0; i < 10; i++) {
      const long = write(leadBars, 8, `late${i}`).long;
      expect(Math.min(...Object.keys(long[7]!.notes).map(Number))).toBe(2.5);
    }
  });

  it('never sounds while the lead sings, except a long figure under the last two beats of a held note', () => {
    const sung = spansOf(fourLines.map((b) => ({ notes: b.notes }) as unknown as BarPattern));
    for (let i = 0; i < 30; i++) {
      const rng = createRng(`o${i}`);
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, sectionType: 'verse', solo: false, rng, songRng: rng.fork('song') });
      for (const [s, e] of spansOf(out.stabs)) {
        for (const [vs, ve] of sung) expect(vs < e - 1e-9 && ve > s + 1e-9, `stab ${s}-${e} vs vocal ${vs}-${ve}`).toBe(false);
      }
      for (const [s, e] of spansOf(out.long)) {
        for (const [vs, ve] of sung) {
          if (!(vs < e - 1e-9 && ve > s + 1e-9)) continue;
          // fourLines' notes are held 6 beats: the figure comes in a beat after the note starts, over its last 2 beats
          expect(ve - vs).toBeGreaterThanOrEqual(1.5);
          expect(s).toBeGreaterThanOrEqual(Math.max(vs + 1, ve - 2) - 1e-9);
        }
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
  it('a short answer in each middle bar (syncopated outside the chorus), a long figure in the phrase-end bars', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), sectionType: 'intro', solo: false, rng: createRng('u'), songRng: createRng('us') });
    expect(barsWithNotes(out.stabs)).toEqual([0, 1, 2, 4, 5, 6]);
    expect(out.stabs.every((b, i) => [3, 7].includes(i) || Object.keys(b.notes).map(Number).every((k) => k < 2))).toBe(true);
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
