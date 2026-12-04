// Pitch shapes laid on rhythms, repaired until they can be sung, and never a copy of a transcribed song
// (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).
import { createRng, parseChord } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { copiedSong } from '../src/vocals/catchy/copy-check.js';
import { precedentNotes, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { repairMelody } from '../src/vocals/catchy/repair.js';
import { fitToCount, layShape, repeatedLines, shapeOf } from '../src/vocals/catchy/shape.js';
import { loadPrecedentBank } from '../src/vocals/precedents.js';
import { heardStress } from '../src/vocals/stress.js';

const n = (start: number, midi: number, duration = 1): MelodyNote => ({ start, duration, midi });
const C_MAJOR = new Set([0, 2, 4, 5, 7, 9, 11]);
const repair = (notes: readonly MelodyNote[], bars = 2, repeats: readonly (number | undefined)[] = []) =>
  repairMelody({ notes, bars, chordAt: () => 'C', scale: C_MAJOR, low: 55, high: 76, repeats });
const changed = (a: readonly MelodyNote[], b: readonly MelodyNote[]) => a.filter((x, i) => x.midi !== b[i]!.midi).length;

describe('fitToCount', () => {
  it.each([4, 11])('a line of %i syllables keeps the first, last, highest and lowest note', (count) => {
    const line = [60, 62, 67, 64, 59, 62, 60].map((midi) => ({ midi, duration: 1 }));
    const out = fitToCount(line, count);
    expect(out).toHaveLength(count);
    expect([out[0], out.at(-1), Math.max(...out), Math.min(...out)]).toEqual([60, 60, 67, 59]);
  });

  it('even one syllable gets a note', () => expect(fitToCount([{ midi: 60, duration: 1 }, { midi: 64, duration: 1 }], 1)).toEqual([60]));
});

describe('repairMelody', () => {
  it('a leap away and straight back is smoothed, changing one note', () => {
    const notes = [n(0, 60, 0.5), n(0.5, 60, 0.5), n(1, 69, 0.5), n(1.5, 60, 0.5), n(2, 60, 0.5)];
    const out = repair(notes)!;
    expect(changed(notes, out.notes)).toBe(1);
    expect(Math.abs(out.notes[2]!.midi - 60)).toBeLessThanOrEqual(5);
    expect(out.repairedShare).toBeCloseTo(0.2);
  });

  it('a held note outside its chord moves onto it, a short one stays', () => {
    const held = repair([n(0, 64, 0.5), n(0.5, 65, 2)])!;
    expect([64, 67]).toContain(held.notes[1]!.midi);
    const short = repair([n(0, 64, 0.5), n(0.5, 65, 0.5), n(1, 64, 2)])!;
    expect(short.notes.map((x) => x.midi)).toEqual([64, 65, 64]);
  });

  it('a line that repeats in the shape repeats after the words changed its length', () => {
    const line = (at: number, pitches: readonly number[]) => pitches.map((p, i) => n(at + i * 0.5, p, 0.5));
    const notes = [...line(0, [60, 62, 64, 65, 64, 62, 60]), ...line(8, [67, 65, 64]), ...line(16, [67, 69, 67, 65, 64, 62])];
    const out = repair(notes, 6, [undefined, undefined, 0])!.notes;
    const first = out.filter((x) => x.start < 8).map((x) => x.midi);
    const third = out.filter((x) => x.start >= 16).map((x) => x.midi);
    expect(third.slice(0, 3)).toEqual(first.slice(0, 3));
    expect(third.slice(0, 4).every((p) => first.includes(p))).toBe(true);
  });

  it('gives up rather than sing outside the range', () => {
    expect(repairMelody({ notes: [n(0, 90)], bars: 2, chordAt: () => 'C', scale: C_MAJOR, low: 55, high: 76, repeats: [] })).toBeUndefined();
  });

  it('over 500 random shape and rhythm pairs, every repaired melody obeys every rule', () => {
    const shapes = [...loadPrecedentBank('drLuke'), ...loadPrecedentBank('schlager'), ...loadPrecedentBank('hooks')].filter((p) => p.properties.end - p.properties.start === 8);
    const rhythms = loadPrecedentBank('rhythmic-dance').filter((p) => p.properties.end - p.properties.start === 8);
    const chords = ['C', 'C', 'G', 'G', 'Am', 'Am', 'F', 'F'];
    const chordAt = (beat: number) => chords[Math.floor(beat / 4) % 8]!;
    const rng = createRng('repair');
    let made = 0;
    for (let k = 0; k < 500; k++) {
      const shape = shapeOf(rng.pick(shapes));
      const laid = layShape(shape, precedentNotes(rng.pick(rhythms)).notes, 8, 0);
      const shift = 12 * Math.floor((76 - Math.max(...laid.map((x) => x.midi))) / 12);
      const out = repairMelody({ notes: laid.map((x) => ({ ...x, midi: x.midi + shift })), bars: 8, chordAt, scale: C_MAJOR, low: 55, high: 76, repeats: repeatedLines(shape) });
      if (!out) continue;
      made++;
      const notes = out.notes;
      notes.forEach((x, i) => {
        expect(x.midi).toBeGreaterThanOrEqual(55);
        expect(x.midi).toBeLessThanOrEqual(76);
        const chord = parseChord(chordAt(x.start));
        const tones = new Set(chord.intervals.map((iv) => (chord.root + iv) % 12));
        if (x.duration >= 1) expect(tones.has(x.midi % 12)).toBe(true);
        else expect(C_MAJOR.has(x.midi % 12) || tones.has(x.midi % 12)).toBe(true);
        const before = notes[i - 1];
        if (!before) return;
        const step = x.midi - before.midi;
        if (Math.floor(before.start / 8) !== Math.floor(x.start / 8)) return expect(Math.abs(step)).toBeLessThanOrEqual(12);
        expect(Math.abs(step)).toBeLessThanOrEqual(9);
        if (Math.abs(step) <= 5) return;
        expect(heardStress(x.start % 4, x.duration, before.duration, notes[i + 1]?.duration)).not.toBe('-');
        const next = notes[i + 1];
        if (!next || Math.floor(next.start / 8) !== Math.floor(x.start / 8)) return;
        expect(Math.sign(next.midi - x.midi)).toBe(-Math.sign(step));
        expect(Math.abs(next.midi - x.midi)).toBeLessThanOrEqual(2);
      });
    }
    expect(made).toBeGreaterThan(400);
  });
});

describe('copiedSong', () => {
  const chorus = () => precedentNotes(loadPrecedentBank('drLuke').find((p) => p.properties.type === 'Chorus')!).notes;

  it('a transcribed chorus is recognised in any key; eight equal notes are not a copy', () => {
    expect(copiedSong(chorus().map((x) => ({ ...x, midi: x.midi + 5 })))).toBeDefined();
    expect(copiedSong(Array.from({ length: 8 }, (_, i) => n(i * 0.5, 60, 0.5)))).toBeUndefined();
  });

  it('seven notes in a row are not yet a copy, and neither is its tune on another rhythm', () => {
    expect(copiedSong(chorus().slice(0, 7))).toBeUndefined();
    expect(copiedSong(chorus().map((x, i) => ({ ...x, start: i * 1.5 })))).toBeUndefined();
  });
});
