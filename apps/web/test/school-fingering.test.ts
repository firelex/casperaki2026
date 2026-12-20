// The piano school's fingering rules (src/schools/piano/FINGERING.md): each rule catches what it should, and lets
// through what a printed teaching edition does.

import { describe, expect, it } from 'vitest';

import { checkFingering, type FingeredNote } from '../src/schools/piano/fingering';

const n = (pitches: number[], fingers: number[], extra: Partial<FingeredNote> = {}): FingeredNote => ({ pitches, fingers, afterRest: false, legato: false, where: 'bar 1', ...extra });
const right = (notes: FingeredNote[]) => checkFingering('right', 'right hand', notes, { firstNeedsFinger: true, size: 'child' });
const left = (notes: FingeredNote[]) => checkFingering('left', 'left hand', notes, { firstNeedsFinger: true, size: 'child' });

describe('fingering rules', () => {
  it('lets through a C major scale with the thumb passing under after 3, and back over it', () => {
    const up = [60, 62, 64, 65, 67, 69, 71, 72];
    const fingers = [1, 2, 3, 1, 2, 3, 4, 5];
    expect(right([...up.map((p, i) => n([p], [fingers[i]!], { legato: i > 0 })), ...[...up].reverse().slice(1).map((p, i) => n([p], [[4, 3, 2, 1, 3, 2, 1][i]!], { legato: true }))])).toEqual([]);
  });

  it('wants the first note fingered, and leaves sparse notes in between alone', () => {
    expect(right([n([60], []), n([62], [2])])).toEqual(['right hand, bar 1: the first note has no finger']);
    expect(right([n([60], [1]), n([62], []), n([64], []), n([65], [4])])).toEqual([]);
  });

  it('wants every key of a chord fingered, in the hand\'s order and within reach', () => {
    expect(right([n([60, 64, 67], [1, 3, 5])])).toEqual([]);
    expect(left([n([48, 52, 55], [5, 3, 1])])).toEqual([]);
    expect(right([n([60, 64, 67], [5])])[0]).toMatch(/1 finger\(s\) for 3 key\(s\)/u);
    expect(right([n([60, 64], [3, 1])])[0]).toMatch(/run the wrong way/u);
    expect(right([n([60, 67], [2, 3])])[0]).toMatch(/cannot hold keys 7 semitones apart \(at most 4\)/u);
    expect(right([n([60, 64], [2, 2])])[0]).toMatch(/one finger twice/u);
  });

  it('refuses one finger hopping a step, but allows a jump or a new start after a rest', () => {
    expect(right([n([60], [3]), n([62], [3])])[0]).toMatch(/finger 3 plays two keys a step apart/u);
    expect(right([n([60], [3]), n([67], [3])])).toEqual([]);
    expect(right([n([60], [3]), n([62], [3], { afterRest: true })])).toEqual([]);
  });

  it('crosses only with the thumb, not far, and never with the fifth finger', () => {
    expect(right([n([64], [3]), n([65], [1])])).toEqual([]);
    expect(right([n([64], [4]), n([65], [3])])[0]).toMatch(/cross without the thumb/u);
    expect(right([n([60], [3]), n([69], [1], { legato: true })])[0]).toMatch(/thumb crosses 9 semitones smoothly/u);
    // Detached, a move that far is a jump to a new place, not a crossing.
    expect(right([n([62], [1]), n([54], [2])])).toEqual([]);
    expect(right([n([65], [1]), n([64], [5])])[0]).toMatch(/fifth finger crosses/u);
    expect(left([n([53], [3]), n([52], [1])])).toEqual([]);
  });

  it('lets a grown pianist\'s hand reach further (the concert pieces)', () => {
    const adult = (notes: FingeredNote[]) => checkFingering('right', 'right hand', notes, { firstNeedsFinger: true, size: 'adult' });
    expect(right([n([60, 74], [1, 5])])[0]).toMatch(/at most 12/u);
    expect(adult([n([60, 74], [1, 5])])).toEqual([]);
    expect(adult([n([60, 76], [1, 5])])[0]).toMatch(/at most 14/u);
  });

  it('keeps slurred notes within the stretch of their two fingers', () => {
    expect(right([n([60], [1]), n([72], [5], { legato: true })])).toEqual([]);
    expect(right([n([60], [2]), n([67], [3], { legato: true })])[0]).toMatch(/cannot reach 7 semitones smoothly/u);
    expect(right([n([60], [2]), n([67], [3])])).toEqual([]);
  });
});
