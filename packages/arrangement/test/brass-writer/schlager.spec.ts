// Schlager brass from the brass writer (docs/superpowers/specs/2026-12-09-brass-writer-design.md). Owner 2026-12-09:
// "Think of it as bar 4 and bar 8 – those could have a slide or a longer stab. And in the rest (say 2 and 6) it's
// shorter."
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { BRASS_STYLES, brassStyleFor, keyNotes, pickVariant } from '../../src/arrangement-polish/brass-writer/styles.js';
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
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, timeSignature: '4/4', sectionType: 'chorus', solo: false, rng, songRng: rng.fork('song') });
      expect(barsWithNotes(out.stabs)).toEqual([1, 5]);
      expect(barsWithNotes(out.long)).toEqual([3, 7]);
    }
  });

  /** Each bar's stab onsets (beats within the bar). */
  const onsets = (bars: readonly BarPattern[]) => bars.map((b) => Object.keys(b.notes).map(Number).sort((x, y) => x - y));
  const write = (leadBars: ReturnType<typeof lead>, bars: number, seed: string, sectionType: 'verse' | 'chorus' = 'verse', songSeed?: string) => {
    const rng = createRng(seed);
    return writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars, chords: chords(bars), lead: leadBars, timeSignature: '4/4', sectionType, solo: false, rng, songRng: createRng(songSeed ?? `${seed}-song`) });
  };

  /** Lines sung in half-beat notes (a melody a double or triple can echo). */
  const chop = (spans: [number, number][]): [number, number][] =>
    spans.flatMap(([s, e]) => Array.from({ length: Math.ceil((e - s) / 0.5) }, (_, i) => [s + i * 0.5, Math.min(e, s + i * 0.5 + 0.5)] as [number, number]));

  it('in a chorus, short answers build through each 8 bars: first 4 bars single then double, next 4 double then triple; the next 8 repeat', () => {
    // lines end half a beat into bars 2, 6, 10, 14 and a beat into bars 3, 7, 11, 15; each second line starts on beat
    // 2.5 of the bar before, so both answers have room for an echo a beat apart (a triple: three beats); bars 4, 8, 12,
    // 16 sung through
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 16; bar++) {
      if (bar % 4 === 0) spans.push([bar * 4, bar * 4 + 4]);
      if (bar % 4 === 1) spans.push([bar * 4, bar * 4 + 0.5]);
      if (bar % 4 === 2) spans.push([bar * 4 - 1.5, bar * 4 + 1]);
    }
    spans.push(...[3, 7, 11, 15].map((bar) => [bar * 4, bar * 4 + 4] as [number, number]));
    const leadBars = lead(16, chop(spans.sort((x, y) => x[0] - y[0])));
    for (let i = 0; i < 10; i++) {
      const hits = onsets(write(leadBars, 16, `b${i}`, 'chorus').stabs).map((o) => o.length);
      expect(hits).toEqual([0, 1, 2, 0, 0, 2, 3, 0, 0, 1, 2, 0, 0, 2, 3, 0]);
    }
  });

  it('in a chorus, an answer has only as many hits as fit before the next line', () => {
    // as above, but the lines in bars 3 and 7 end on beat 2 (two beats of room): bar 7's echoed triple does not fit, a
    // double does
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) spans.push([bar * 4, bar * 4 + (bar % 4 === 0 || bar % 4 === 3 ? 4 : bar % 4 === 2 ? 2 : 1)]);
    const out = onsets(write(lead(8, chop(spans)), 8, 'room', 'chorus').stabs).map((o) => o.length);
    expect(out).toEqual([0, 1, 2, 0, 0, 2, 2, 0]);
    // half a beat of room: a single
    const tight: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) tight.push([bar * 4, bar * 4 + (bar % 4 === 0 || bar % 4 === 3 ? 4 : 3.5)]);
    expect(onsets(write(lead(8, chop(tight)), 8, 'tight').stabs).every((o) => o.length <= 1)).toBe(true);
  });

  it("in a chorus, a double or triple echoes the rhythm of the line's last notes, shifted by whole beats to after the line", () => {
    // bar 1 (index 1): notes on beats 0, 0.5 and 1.5, the line ends on beat 2; bar 2's line ends on beat 2 too
    const notes = (bar: number): [number, number][] => [[bar * 4, bar * 4 + 0.5], [bar * 4 + 0.5, bar * 4 + 1], [bar * 4 + 1.5, bar * 4 + 2]];
    const leadBars = lead(8, [[0, 4], ...notes(1), ...notes(2), [12, 16], [16, 20], ...notes(5), ...notes(6), [28, 32]]);
    for (const type of ['chorus'] as const) {
      const out = onsets(write(leadBars, 8, `echo-${type}`, type).stabs);
      // bar 2: a double, the line's last two notes (0.5 and 1.5, a beat apart) two beats later
      expect(out[2], type).toEqual([2.5, 3.5]);
      // bar 6 would be a triple, but the line's notes a beat apart are only two (0.5 and 1.5): a double
      expect(out[6], type).toEqual([2.5, 3.5]);
    }
  });

  it("a double's or triple's hits are never closer than a beat", () => {
    for (let i = 0; i < 30; i++) {
      for (const type of ['verse', 'chorus'] as const) {
        for (const hits of onsets(write(fourLines, 8, `gap${i}`, type).stabs)) hits.slice(1).forEach((h, j) => expect(h - hits[j]!).toBeGreaterThanOrEqual(1));
      }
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
      const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: fourLines, timeSignature: '4/4', sectionType: 'verse', solo: false, rng, songRng: rng.fork('song') });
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
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 2, chords: chords(2), lead: dense, timeSignature: '4/4', sectionType: 'verse', solo: false, rng: createRng('d'), songRng: createRng('ds') });
    expect([...spansOf(out.stabs), ...spansOf(out.long)]).toEqual([]);
  });

  it('a solo instrument plays one note at a time', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), lead: fourLines, timeSignature: '4/4', sectionType: 'chorus', solo: true, rng: createRng('solo'), songRng: createRng('ss') });
    for (const b of [...out.stabs, ...out.long]) for (const evs of Object.values(b.notes)) expect((evs as unknown[]).length).toBe(1);
  });
});

describe('Schlager verse answers (owner 2026-12-10)', () => {
  /** A verse's stab onsets per bar (beats within the bar). */
  const verse = (notes: [number, number][], seed = 'k') => {
    const rng = createRng(seed);
    const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: lead(8, notes), timeSignature: '4/4', sectionType: 'verse', solo: false, rng, songRng: createRng(`${seed}-song`) });
    return out.stabs.map((b) => Object.keys(b.notes).map(Number).sort((x, y) => x - y));
  };
  /** A line in bar `bar`: eighths from its downbeat, landing on beat `land` (within the bar) for `held` beats. */
  const line = (bar: number, land: number, held: number): [number, number][] => [
    ...Array.from({ length: land * 2 }, (_, i) => [bar * 4 + i * 0.5, bar * 4 + i * 0.5 + 0.5] as [number, number]),
    [bar * 4 + land, bar * 4 + land + held],
  ];
  const sungThrough = (bar: number): [number, number][] => [[bar * 4, bar * 4 + 4]];

  it("a line's key notes: those on beat 1 or 3, those a beat or longer, and the landing", () => {
    const notes = [{ at: 4, duration: 0.5 }, { at: 4.5, duration: 0.5 }, { at: 5.5, duration: 0.5 }, { at: 6, duration: 1 }];
    expect(keyNotes(notes, '4/4')).toEqual([4, 6]);
    expect(keyNotes([{ at: 8.5, duration: 0.5 }, { at: 9, duration: 0.5 }, { at: 9.5, duration: 1.5 }], '4/4')).toEqual([9.5]);
    expect(keyNotes([{ at: 1, duration: 1 }, { at: 2.5, duration: 0.5 }, { at: 3, duration: 0.5 }], '4/4')).toEqual([1, 3]);
  });

  it('a verse answers as a chorus does (owner 2026-12-10: "use the chorus rule in the verse")', () => {
    const spans: [number, number][] = [];
    for (let bar = 0; bar < 8; bar++) {
      if (bar % 4 === 0 || bar % 4 === 3) spans.push([bar * 4, bar * 4 + 4]);
      // no line repeats (a verse repeats a repeated line's answer; a chorus does not)
      if (bar % 4 === 1) spans.push(...line(bar, bar < 4 ? 1.5 : 1, 0.5));
      if (bar % 4 === 2) spans.push(...line(bar, bar < 4 ? 2 : 2.5, 0.5));
    }
    for (let i = 0; i < 10; i++) {
      const rng = createRng(`same${i}`);
      const write = (sectionType: 'verse' | 'chorus') =>
        writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: lead(8, spans), timeSignature: '4/4', sectionType, solo: false, rng: rng.fork('s'), songRng: createRng(`same${i}-song`) });
      expect(write('verse').stabs).toEqual(write('chorus').stabs);
    }
  });

  /** A groove: kick on beats 1, 3 and the "and" of 3, snare on 2 and 4, every bar. */
  const groove = (bars: number): BarPattern[] =>
    Array.from({ length: bars }, () => ({
      notes: { '0.0': [{ type: 'note', note: 36 }], '1': [{ type: 'note', note: 38 }], '2': [{ type: 'note', note: 36 }], '2.5': [{ type: 'note', note: 36 }], '3': [{ type: 'note', note: 38 }] },
    }) as unknown as BarPattern);
  const withDrums = (notes: [number, number][], seed: string, drums: BarPattern[] | null = groove(8)) => {
    const rng = createRng(seed);
    const out = writeBrassSection({ style: schlager, variant: pickVariant(schlager, rng.fork('v')), bars: 8, chords: chords(8), lead: lead(8, notes), timeSignature: '4/4', sectionType: 'verse', solo: false, ...(drums ? { drums } : {}), rng, songRng: createRng(`${seed}-song`) });
    return out.stabs.map((b) => Object.keys(b.notes).map(Number).sort((x, y) => x - y));
  };

  it('a verse single plays with the snare (owner 2026-12-10: "align with the drums")', () => {
    // bar 2 (index 1): the line ends on beat 3 (2); the snare's next hit in the breath is beat 4 (3)
    const notes: [number, number][] = [...sungThrough(0), [4, 6], ...sungThrough(2), ...sungThrough(3), ...sungThrough(4), ...sungThrough(5), ...sungThrough(6), ...sungThrough(7)];
    for (let i = 0; i < 5; i++) expect(withDrums(notes, `sn${i}`)[1]).toEqual([3]);
  });

  it('a verse double is the snare and the kick after it, half a beat apart at least', () => {
    // bar 5 (index 4, the second phrase's first answer: a double): the line ends on beat 2 (1); next line on bar 6
    const notes: [number, number][] = [...sungThrough(0), ...sungThrough(1), ...sungThrough(2), ...sungThrough(3), [16, 17], ...sungThrough(5), ...sungThrough(6), ...sungThrough(7)];
    for (let i = 0; i < 5; i++) expect(withDrums(notes, `kd${i}`)[4]).toEqual([1, 2]);
  });

  it('on a four-on-the-floor groove (kick and clap on every beat) a verse single still takes the backbeat, 2 or 4', () => {
    const floor = Array.from({ length: 8 }, () => ({
      notes: Object.fromEntries(['0.0', '1', '2', '3'].map((k) => [k, [{ type: 'note', note: 36 }, { type: 'note', note: 39 }]])),
    }) as unknown as BarPattern);
    // bar 2 (index 1): the line ends on beat 1 (0.5 → the breath from 0.5): beat 2 (1) is the first backbeat
    const early: [number, number][] = [...sungThrough(0), [4, 4.5], ...sungThrough(2), ...sungThrough(3), ...sungThrough(4), ...sungThrough(5), ...sungThrough(6), ...sungThrough(7)];
    expect(withDrums(early, 'fl1', floor)[1]).toEqual([1]);
    // the line ends on beat 3 (2): not beat 3, the backbeat 4 (3)
    const late: [number, number][] = [...sungThrough(0), [4, 6], ...sungThrough(2), ...sungThrough(3), ...sungThrough(4), ...sungThrough(5), ...sungThrough(6), ...sungThrough(7)];
    expect(withDrums(late, 'fl2', floor)[1]).toEqual([3]);
  });

  it('a verse with no drums in the section answers by the chorus rule', () => {
    const notes: [number, number][] = [...sungThrough(0), [4, 6], ...sungThrough(2), ...sungThrough(3), ...sungThrough(4), ...sungThrough(5), ...sungThrough(6), ...sungThrough(7)];
    expect(withDrums(notes, 'nd', null)[1]).toEqual([2]);
  });

  it('a repeated line gets the same answer as the first time, even where the build would add hits', () => {
    // bars 2 and 3 (index 1, 2) sing the same line: the second would be a double, it repeats the first's single (on
    // the beat after the line, as in a chorus)
    const out = verse([...sungThrough(0), ...line(1, 2, 1), ...line(2, 2, 1), ...sungThrough(3), ...sungThrough(4), ...sungThrough(5), ...sungThrough(6), ...sungThrough(7)]);
    expect(out[1]).toEqual([3]);
    expect(out[2]).toEqual([3]);
  });
});

describe('Schlager brass where nobody sings', () => {
  it('a short answer in each middle bar (syncopated outside the chorus), a long figure in the phrase-end bars', () => {
    const out = writeBrassSection({ style: schlager, variant: schlager.variants[0]!, bars: 8, chords: chords(8), timeSignature: '4/4', sectionType: 'intro', solo: false, rng: createRng('u'), songRng: createRng('us') });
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
