import { describe, expect, it } from 'vitest';

import {
  applyTake, droppedSyllables, gridStep, loopTakeEvents, matchingSections, scaleSnap, snapBeat, stepBackspace, stepInsert, takeNotes,
} from '../src/editor/sequencer/noteEntry';

const n = (start: number, duration: number, midi: number) => ({ start, duration, midi });

describe('note entry', () => {
  it('gridStep and snapBeat', () => {
    expect(gridStep(16)).toBe(0.25);
    expect(snapBeat(1.13, 16, false, 16)).toBe(1.25);
    expect(snapBeat(1.13, 16, true, 16)).toBe(1.13);
    expect(snapBeat(20, 16, false, 16)).toBe(16);
    expect(snapBeat(-1, 16, true, 16)).toBe(0);
  });
  it('stepInsert takes the highest pitch, replaces and cuts', () => {
    expect(stepInsert([], 2, [60, 64], 8, 16)).toEqual({ notes: [n(2, 0.5, 64)], cursor: 2.5 });
    expect(stepInsert([], 15.75, [60], 8, 16)).toEqual({ notes: [n(15.75, 0.25, 60)], cursor: 16 });
    const r = stepInsert([n(1, 2, 60), n(2, 1, 62)], 2, [67], 8, 16);
    expect(r.notes).toEqual([n(1, 1, 60), n(2, 0.5, 67)]);
  });
  it('stepBackspace', () => {
    expect(stepBackspace([n(2, 0.5, 64), n(0, 1, 60)], 2.5, 8)).toEqual({ notes: [n(0, 1, 60)], cursor: 2 });
    expect(stepBackspace([n(0, 1, 60)], 0, 8)).toEqual({ notes: [n(0, 1, 60)], cursor: 0 });
  });
  it('takeNotes pairs, snaps, cuts overlaps, clips and drops open notes', () => {
    const ev = [
      { beat: 0, midi: 60, on: true }, { beat: 1, midi: 62, on: true },
      { beat: 1.2, midi: 60, on: false }, { beat: 2, midi: 62, on: false },
    ];
    expect(takeNotes(ev, 16, 16)).toEqual([n(0, 1, 60), n(1, 1, 62)]);
    expect(takeNotes([{ beat: 15, midi: 60, on: true }, { beat: 18, midi: 60, on: false }], 16, 16)).toEqual([n(15, 1, 60)]);
    expect(takeNotes([{ beat: 0, midi: 60, on: true }, { beat: 1, midi: 62, on: true }, { beat: 1.1, midi: 62, on: false }], 16, 16))
      .toEqual([n(1, 0.25, 62)]);
  });
  it('applyTake replaces or overdubs', () => {
    const old = [n(0, 1, 60), n(3, 2, 62), n(5, 1, 64), n(9, 1, 65)];
    const take = [n(5, 1, 70)];
    expect(applyTake(old, take, { start: 4, end: 8 }, false)).toEqual([n(0, 1, 60), n(3, 1, 62), n(5, 1, 70), n(9, 1, 65)]);
    expect(applyTake(old, take, { start: 4, end: 8 }, true)).toEqual([n(0, 1, 60), n(3, 2, 62), n(5, 1, 70), n(9, 1, 65)]);
  });
  it('loopTakeEvents keeps the last full pass shifted into the range', () => {
    const ev = [
      { beat: 4, midi: 60, on: true }, { beat: 5, midi: 60, on: false },
      { beat: 8, midi: 62, on: true }, { beat: 9, midi: 62, on: false },
      { beat: 12.5, midi: 64, on: true },
    ];
    expect(loopTakeEvents(ev, { start: 4, end: 8 }, 12.5)).toEqual([{ beat: 4, midi: 62, on: true }, { beat: 5, midi: 62, on: false }]);
  });
  it('loopTakeEvents uses the stop beat, so a pass ending in silence still counts', () => {
    const ev = [
      { beat: 4, midi: 60, on: true }, { beat: 5, midi: 60, on: false },
      { beat: 8, midi: 62, on: true }, { beat: 8.5, midi: 62, on: false },
    ];
    // The last event is at 8.5, but recording ran to 12: two full passes, the last is 8-12.
    expect(loopTakeEvents(ev, { start: 4, end: 8 }, 12)).toEqual([{ beat: 4, midi: 62, on: true }, { beat: 4.5, midi: 62, on: false }]);
  });
  it('scaleSnap', () => {
    expect(scaleSnap(66, 'C')).toBe(67);
    expect(scaleSnap(68, 'Am')).toBe(69);
    expect(scaleSnap(63, 'Am')).toBe(64);
    expect(() => scaleSnap(60, 'nonsense')).toThrow(/parseKey: cannot parse/);
  });
  it('matchingSections', () => {
    const a = [n(0, 1, 60)];
    const s = [
      { name: 'Chorus 1', type: 'chorus', lead: a, beats: 16 },
      { name: 'Chorus 2', type: 'chorus', lead: [n(0, 1, 60)], beats: 16 },
      { name: 'Chorus 3', type: 'chorus', lead: [n(0, 1, 61)], beats: 16 },
      { name: 'Verse 1', type: 'verse', lead: a, beats: 16 },
    ];
    expect(matchingSections(s, 'Chorus 1')).toEqual({ same: ['Chorus 2'], differ: ['Chorus 3'] });
  });
  it('droppedSyllables', () => {
    expect(droppedSyllables(5, 3)).toBe(2);
    expect(droppedSyllables(3, 5)).toBe(0);
  });
});
