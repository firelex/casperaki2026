// More tunes for a children's song in three-four or six-eight (task 20 of
// docs/superpowers/plans/2026-12-19-three-four-six-eight): the owner's nursery tunes in those metres are a handful per
// type (data/vocals/precedents/metre), too few for New melody and Write melody to find another tune that differs from
// the one a song has, and most leap more than the toddler rules allow (children-rules.ts). So each tune's lines also
// make new tunes: its lines from another line on (rotated), mirrored on the scale (a rising step falls), one tune's
// first half followed by another's second half, its lines following their own rises and falls a step at a time
// (stepped), and its lines walked by steps from their first note to their last (sung only when no other tune keeps the
// rules, choose.ts). The chooser weighs them as it weighs the real tunes.

import type { Shape, ShapeNote } from './shape.js';

/** C major, the key a shape's pitches are written in. */
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** A pitch's place on the C major scale (a note between two steps counts as the lower one, plus its offset). */
function degreeOf(midi: number): { degree: number; offset: number } {
  const octave = Math.floor(midi / 12);
  const pc = midi - octave * 12;
  let step = MAJOR.length - 1;
  while (MAJOR[step]! > pc) step--;
  return { degree: octave * MAJOR.length + step, offset: pc - MAJOR[step]! };
}

function midiOf(degree: number, offset: number): number {
  const octave = Math.floor(degree / MAJOR.length);
  return octave * 12 + MAJOR[degree - octave * MAJOR.length]! + offset;
}

/** The lines mirrored on the scale around the tune's first note: a step up becomes a step down. */
function mirrored(lines: readonly (readonly ShapeNote[])[]): ShapeNote[][] {
  const first = lines.flat()[0];
  if (!first) throw new Error('children tunes: a tune without notes cannot be mirrored');
  const axis = degreeOf(first.midi).degree;
  return lines.map((l) => l.map((n) => {
    const d = degreeOf(n.midi);
    return { ...n, midi: midiOf(2 * axis - d.degree, d.offset) };
  }));
}

const mean = (lines: readonly (readonly ShapeNote[])[]): number => {
  const all = lines.flat();
  return all.reduce((a, n) => a + n.midi, 0) / all.length;
};

/** Lines moved by whole octaves to sit nearest `to` (two tunes' halves joined in one register). */
function nearest(lines: readonly (readonly ShapeNote[])[], to: number): ShapeNote[][] {
  const octaves = Math.round((to - mean(lines)) / 12);
  return lines.map((l) => l.map((n) => ({ ...n, midi: n.midi + 12 * octaves })));
}

/** Whether a shape id is one of the tunes made here (the owner's tunes' ids are their bank ids, with neither mark). */
export const isDerivedTune = (id: string): boolean => /[~+]/u.test(id);

/** The end of a walked tune's id. */
export const WALK = '~walk';

/** A line as a walk by steps of the scale from its first note to its last (a line that ends where it starts steps up
 *  and back): a rhythm of few notes sings it without a leap, where the line's own notes, thinned to fit, would leap. */
function walked(line: readonly ShapeNote[]): ShapeNote[] {
  const from = degreeOf(line[0]!.midi).degree;
  const to = degreeOf(line.at(-1)!.midi).degree;
  const degrees = from === to ? [from, from + 1, from] : Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + Math.sign(to - from) * i);
  const total = line.reduce((a, n) => a + n.duration, 0);
  return degrees.map((d) => ({ midi: midiOf(d, 0), duration: total / degrees.length }));
}

/** The end of a stepped tune's id. */
export const STEPPED = '~steps';

/** A line that keeps its own rises and falls, one step of the scale each: every move goes the way the original's move
 *  went (a repeated note stays), a step at a time, and the line is then moved on the scale so that its last note is the
 *  original's last (its cadence). Degrees 0, 4, 3 (a leap up, a step down) become 3, 4, 3. */
export function steppedLine(line: readonly ShapeNote[]): ShapeNote[] {
  if (line.length === 0) throw new Error('children tunes: an empty line cannot be stepped');
  const degrees = line.map((n) => degreeOf(n.midi).degree);
  const walkedDegrees = degrees.reduce<number[]>((out, d, i) => [...out, i === 0 ? d : out[i - 1]! + Math.sign(d - degrees[i - 1]!)], []);
  const shift = degrees.at(-1)! - walkedDegrees.at(-1)!;
  return line.map((n, i) => ({ ...n, midi: midiOf(walkedDegrees[i]! + shift, 0) }));
}

/** The tunes made from the real tunes' lines (in order: rotations, mirrors, joined halves, stepped lines, then walks), each with its own
 *  id. A tune of one line gives no rotation and no halves. */
export function childrenLineShapes(real: readonly Shape[]): Shape[] {
  const sung = real.filter((s) => s.lines.some((l) => l.length > 0));
  const out: Shape[] = [];
  for (const s of sung) {
    for (let k = 1; k < s.lines.length; k++) {
      const lines = [...s.lines.slice(k), ...s.lines.slice(0, k)];
      if (lines[0]!.length > 0) out.push({ id: `${s.id}~from${k}`, bars: s.bars, lines });
    }
  }
  for (const s of sung) out.push({ id: `${s.id}~mirror`, bars: s.bars, lines: mirrored(s.lines) });
  for (const a of sung) {
    for (const b of sung) {
      if (a === b || a.lines.length < 2 || b.lines.length !== a.lines.length) continue;
      const half = Math.floor(a.lines.length / 2);
      const head = a.lines.slice(0, half);
      out.push({ id: `${a.id}+${b.id}`, bars: a.bars, lines: [...head, ...nearest(b.lines.slice(half), mean(head))] });
    }
  }
  for (const s of sung) out.push({ id: `${s.id}${STEPPED}`, bars: s.bars, lines: s.lines.map((l) => (l.length > 0 ? steppedLine(l) : [])) });
  for (const s of sung) out.push({ id: `${s.id}${WALK}`, bars: s.bars, lines: s.lines.map((l) => (l.length > 0 ? walked(l) : [])) });
  return out;
}
