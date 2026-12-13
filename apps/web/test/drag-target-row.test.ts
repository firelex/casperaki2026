// Owner 2026-12-13: a note dragged up or down (or drawn) marks the row it goes to, across the roll and on its key.
import { describe, expect, it } from 'vitest';

import { dragTargetPitch } from '../src/editor/sequencer/ClipDetail';

const notes = [{ pitch: 60 }, { pitch: 64 }];

describe('the row a dragged note goes to', () => {
  it('is the note’s pitch moved by the rows dragged, only while it moves in pitch', () => {
    expect(dragTargetPitch(notes, { i: 1, axis: 'pitch', rows: -2 }, undefined)).toBe(62);
    expect(dragTargetPitch(notes, { i: 1, axis: 'time', rows: 0 }, undefined)).toBeUndefined();
    expect(dragTargetPitch(notes, { i: 1, rows: 0 }, undefined)).toBeUndefined();
  });

  it('is a drawn note’s pitch while it is drawn; nothing once let go', () => {
    expect(dragTargetPitch(notes, undefined, { pitch: 67 })).toBe(67);
    expect(dragTargetPitch(notes, undefined, { pitch: 67, held: 'k' })).toBeUndefined();
    expect(dragTargetPitch(notes, { i: 0, axis: 'pitch', rows: 3, held: 'k' }, undefined)).toBeUndefined();
  });
});
