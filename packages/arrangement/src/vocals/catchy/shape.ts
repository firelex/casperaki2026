// The pitch shape of a bank melody, line by line, and laying it on another rhythm: each line's notes are sung in order,
// fitted to as many notes as the words need without losing the line's outline.

import type { Precedent } from '../precedents.js';
import { COMMON_TIME_GRID, notesByCount, notesByLineOn, precedentNotesOn, type MelodyGrid, type MelodyNote } from './measure.js';

export interface ShapeNote {
  readonly midi: number;
  readonly duration: number;
}
/** A melody's pitches in C, per two-bar line. */
export interface Shape {
  readonly id: string;
  readonly bars: number;
  readonly lines: readonly (readonly ShapeNote[])[];
}

export function shapeOf(p: Precedent): Shape {
  return shapeOfOn(COMMON_TIME_GRID, p);
}

/** shapeOf with the grid's bars and lines (a three-four or six-eight bank entry). */
export function shapeOfOn(grid: MelodyGrid, p: Precedent): Shape {
  const { notes, bars } = precedentNotesOn(grid, p);
  return { id: String(p.id), bars, lines: notesByLineOn(grid, notes, bars).map((l) => l.map(({ midi, duration }) => ({ midi, duration }))) };
}

/** The line's pitches for `count` notes. Too many: the inner note goes whose removal leaves the smallest largest step
 *  (the later of equals, so the line's opening stays), never the first, last, highest or lowest while another can.
 *  Too few: the longest note is sung once more. */
export function fitToCount(line: readonly ShapeNote[], count: number): number[] {
  if (line.length === 0 || count < 1) throw new Error(`catchy: cannot fit a line of ${line.length} notes to ${count}`);
  const notes = line.map((n) => ({ ...n }));
  const largest = (xs: readonly ShapeNote[]) => Math.max(0, ...xs.slice(1).map((n, i) => Math.abs(n.midi - xs[i]!.midi)));
  while (notes.length > count) {
    const pitches = notes.map((n) => n.midi);
    const kept = new Set([0, notes.length - 1, pitches.indexOf(Math.max(...pitches)), pitches.indexOf(Math.min(...pitches))]);
    const inner = notes.map((_, i) => i).filter((i) => !kept.has(i));
    // Nothing left but the outline: the highest or lowest goes next, then the last.
    const free = inner.length > 0 ? inner : notes.length > 2 ? notes.map((_, i) => i).slice(1, -1) : [notes.length - 1];
    const cost = (i: number) => largest(notes.filter((_, j) => j !== i));
    notes.splice(free.reduce((best, i) => (cost(i) <= cost(best) ? i : best)), 1);
  }
  while (notes.length < count) {
    const i = notes.reduce((best, n, j) => (n.duration > notes[best]!.duration ? j : best), 0);
    const half = { midi: notes[i]!.midi, duration: notes[i]!.duration / 2 };
    notes.splice(i, 1, half, { ...half });
  }
  return notes.map((n) => n.midi);
}

/** The shape on a rhythm, moved up by `keyOffset`: every rhythm note gets a pitch. A longer section repeats the shape's
 *  lines; a line the shape rests through takes the shape's line before it. `counts`: the notes of each line of words. */
export function layShape(shape: Shape, rhythm: readonly { readonly start: number; readonly duration: number }[], bars: number, keyOffset: number, counts?: readonly number[]): MelodyNote[] {
  return layShapeOn(COMMON_TIME_GRID, shape, rhythm, bars, keyOffset, counts);
}

/** layShape on the grid's lines. */
export function layShapeOn(grid: MelodyGrid, shape: Shape, rhythm: readonly { readonly start: number; readonly duration: number }[], bars: number, keyOffset: number, counts?: readonly number[]): MelodyNote[] {
  const sung = shape.lines.filter((l) => l.length > 0);
  if (sung.length === 0) throw new Error(`catchy: the shape "${shape.id}" has no notes`);
  const notes = rhythm.map((r) => ({ ...r, midi: 0 }));
  return (counts ? notesByCount(notes, counts) : notesByLineOn(grid, notes, bars)).flatMap((line, i) => {
    if (line.length === 0) return [];
    let at = i % shape.lines.length;
    while (at > 0 && shape.lines[at]!.length === 0) at--;
    const source = shape.lines[at]!.length > 0 ? shape.lines[at]! : sung[0]!;
    const pitches = fitToCount(source, line.length);
    return line.map((r, k) => ({ start: r.start, duration: r.duration, midi: pitches[k]! + keyOffset }));
  });
}

/** Per line, the earlier line it repeats: at least half the pitches equal, in order. */
export function repeatedLines(shape: Shape): readonly (number | undefined)[] {
  return shape.lines.map((line, i) => {
    const at = shape.lines.slice(0, i).findIndex((l) => l.length > 0 && line.length > 0 && l.filter((n, k) => n.midi === line[k]?.midi).length >= Math.max(l.length, line.length) / 2);
    return at < 0 ? undefined : at;
  });
}

