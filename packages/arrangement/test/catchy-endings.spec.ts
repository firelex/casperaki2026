// How notes sit on their chords, leap and fall in time, as the precedents do it
// (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md).
import { describe, expect, it } from 'vitest';

import { SUNG_TYPES } from '../src/vocals/catchy/habits.js';
import { lineEndings, NOTE_KINDS, noteKind, type ChordShape } from '../src/vocals/catchy/measure.js';
import { loadPhrasing, PITCH_SOURCES, rhythmHabits } from '../src/vocals/catchy/phrasing-habits.js';

const C: ChordShape = { root: 0, intervals: [4, 7] };
const G: ChordShape = { root: 7, intervals: [4, 7] };
const n = (start: number, duration: number, midi: number) => ({ start, duration, midi });

describe('a note against its chord', () => {
  it('is a chord note, or off the chord as the precedents do it', () => {
    const on = (midi: number, chord: ChordShape) => noteKind([n(0, 2, midi)], 0, () => chord, 0);
    expect(on(64, C)).toEqual({ kind: 'third', degree: '3' });
    expect(on(74, G)).toEqual({ kind: 'fifth', degree: '2' });
    expect(on(65, { root: 7, intervals: [4, 7, 10] })).toEqual({ kind: 'otherChord', degree: '4' });
    // D held over C, nothing after it: a colour note.
    expect(on(62, C).kind).toBe('colour');
    // F held over C, then a step to E: leaning.
    expect(noteKind([n(0, 2, 65), n(2, 1, 64)], 0, () => C, 0).kind).toBe('leaning');
    // B held from C into G: early.
    expect(noteKind([n(3, 2, 71)], 0, (b) => (b < 4 ? C : G), 0).kind).toBe('early');
    // A minor read in C major: its tonic is degree 6.
    expect(noteKind([n(0, 2, 69)], 0, () => ({ root: 9, intervals: [3, 7] }), 0)).toEqual({ kind: 'root', degree: '6' });
  });
});

describe('where a line ends', () => {
  it('is its last note before a breath, or its longest note without one, never a pickup into the next section', () => {
    const notes = [n(0, 1, 60), n(1, 1, 62), n(2, 2, 64), n(4.5, 0.5, 65), n(7.5, 0.5, 67), n(8, 1, 67), n(9, 3, 69), n(12, 4, 71)];
    expect(lineEndings(notes, 4).map((e) => [e.line, e.note.midi])).toEqual([[0, 65], [1, 71]]);
    expect(lineEndings([n(0, 1, 60), n(1, 3, 62), n(4, 1, 64), n(5, 2.5, 65), n(7.5, 0.5, 67), n(8, 2, 60)], 4).map((e) => e.note.midi)).toEqual([62, 60]);
    expect(lineEndings([n(0, 4, 60), n(8, 3, 64), n(11.5, 0.5, 67)], 3).map((e) => e.note.midi)).toEqual([60, 64]);
  });
});

describe('the measured habits', () => {
  it('cover every source and section type, as shares', () => {
    const { pitch } = loadPhrasing();
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, x) => a + x, 0);
    for (const source of PITCH_SOURCES) {
      for (const type of SUNG_TYPES) {
        const e = pitch[source].endings[type];
        for (const lines of [e.last, e.other]) {
          expect(sum(lines.kind)).toBeCloseTo(1, 9);
          expect(sum(lines.degree)).toBeCloseTo(1, 9);
          expect(Object.keys(lines.kind)).toEqual([...NOTE_KINDS]);
        }
        expect(sum(pitch[source].held[type].kind)).toBeCloseTo(1, 9);
        if (type === 'bridge') expect(e.from).toBe('all');
        if (e.from === 'own') expect(e.n).toBeGreaterThanOrEqual(40);
      }
      expect(pitch[source].steps.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 3);
    }
  });

  it('give rhythm habits near the song tempo, density only where enough songs are near it', () => {
    const near = rhythmHabits('schlager', 124);
    expect(near.songs).toBeGreaterThanOrEqual(5);
    expect(near.measures.notesPerBar).toBeDefined();
    const far = rhythmHabits('schlager', 90);
    expect(far.measures.notesPerBar).toBeUndefined();
    expect(far.measures.eighthRuns).toBeDefined();
    expect(() => rhythmHabits('nowhere', 100)).toThrow(/no rhythm precedents/);
  });
});
