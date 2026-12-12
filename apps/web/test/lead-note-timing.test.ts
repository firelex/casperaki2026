import { describe, expect, it } from 'vitest';

import { groupTimeShift, notesInSelection, noteTimeShift, pinchZoomed, wordBoxKeeps } from '../src/editor/sequencer/ClipDetail';

// Owner 2026-12-12: "adjust note lengths and adjust the position slightly" in the piano roll, from either end; a note
// may run into its neighbour, which is shortened to fit ("first extend a note and then make the other fit").
describe('a lead note dragged in time or at an edge', () => {
  // notes at 0–1, 2–2.5 and 4–5 of an 8-beat section, on a sixteenth grid (0.25 beats)
  const notes = [
    { start: 0, length: 1 },
    { start: 2, length: 0.5 },
    { start: 4, length: 1 },
  ];
  it('moves on the grid', () => {
    expect(noteTimeShift(notes, 1, 0.3, 'move', 0.25, 8)).toBe(0.25);
    expect(noteTimeShift(notes, 1, -0.6, 'move', 0.25, 8)).toBe(-0.5);
  });
  it('may run into a neighbour, leaving it a grid step; stays in the section', () => {
    expect(noteTimeShift(notes, 1, -3, 'move', 0.25, 8)).toBe(-1.75);
    expect(noteTimeShift(notes, 1, 3, 'move', 0.25, 8)).toBe(2.25);
    expect(noteTimeShift(notes, 2, 9, 'move', 0.25, 8)).toBe(3);
  });
  it('the end edge: longer into the next note (it keeps a step), never shorter than a step', () => {
    expect(noteTimeShift(notes, 1, 0.5, 'end', 0.25, 8)).toBe(0.5);
    expect(noteTimeShift(notes, 1, 5, 'end', 0.25, 8)).toBe(2.25);
    expect(noteTimeShift(notes, 1, -2, 'end', 0.25, 8)).toBe(-0.25);
  });
  it('the start edge: earlier into the note before (it keeps a step), later until a step is left', () => {
    expect(noteTimeShift(notes, 1, -0.5, 'start', 0.25, 8)).toBe(-0.5);
    expect(noteTimeShift(notes, 1, -5, 'start', 0.25, 8)).toBe(-1.75);
    expect(noteTimeShift(notes, 1, 2, 'start', 0.25, 8)).toBe(0.25);
  });
});

// Owner 2026-12-12: "select several notes in the piano roll and move them".
describe('several lead notes selected and dragged together', () => {
  const notes = [
    { start: 0, length: 1 },
    { start: 1, length: 1 },
    { start: 2, length: 0.5 },
    { start: 4, length: 1 },
  ];
  it('the selection takes the notes starting in it', () => {
    expect(notesInSelection(notes, { start: 1, end: 4 })).toEqual([1, 2]);
    expect(notesInSelection(notes, undefined)).toEqual([]);
    // the note at 2–2.5 only grazed by a selection ending at 2.125 is not taken
    expect(notesInSelection(notes, { start: 0.75, end: 2.125 })).toEqual([1]);
  });
  it('the run moves on the grid; the notes around it keep a step; it stays in the section', () => {
    expect(groupTimeShift(notes, 1, 2, 0.3, 0.25, 8)).toBe(0.25);
    expect(groupTimeShift(notes, 1, 2, -3, 0.25, 8)).toBe(-0.75);
    expect(groupTimeShift(notes, 1, 2, 9, 0.25, 8)).toBe(2.25);
    expect(groupTimeShift(notes, 2, 3, 9, 0.25, 8)).toBe(3);
  });
});

// Owner 2026-12-12: "obey zoom mousepad gestures"; "clicking outside a text box should definitely release the text box".
describe('pinch zoom and the word box', () => {
  it('a pinch scales the width of a beat within the limits', () => {
    expect(pinchZoomed(88, 2)).toBe(176);
    expect(pinchZoomed(88, 100)).toBe(480);
    expect(pinchZoomed(88, 0.001)).toBe(6);
    expect(() => pinchZoomed(88, 0)).toThrow();
  });
  it('a press away from the box closes it; on the box, or on a note that opens a word, it stays', () => {
    const box = { contains: (n: unknown) => n === inBox };
    const inBox = { closest: () => null };
    const on = (hit: boolean) => ({ closest: (q: string) => (hit && q.includes('[data-word]') ? {} : null) });
    expect(wordBoxKeeps(inBox as never, box)).toBe(true);
    expect(wordBoxKeeps(on(true) as never, box)).toBe(true);
    expect(wordBoxKeeps(on(false) as never, box)).toBe(false);
    expect(wordBoxKeeps(null, box)).toBe(false);
  });
});
