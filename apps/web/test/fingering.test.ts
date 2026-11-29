// Right-hand piano fingering (the learn view): fingers 1 (thumb) to 5 chosen so the hand moves as little as possible,
// checked against the fingerings piano books give.

import { describe, expect, it } from 'vitest';

import { fingerRightHand } from '../src/editor/sequencer/fingering';

const line = (...pitches: number[]) => pitches.map((pitch, i) => ({ pitch, start: i * 0.5, length: 0.5 }));

describe('right-hand fingering', () => {
  it('five notes in a row: one finger each', () => {
    expect(fingerRightHand(line(60, 62, 64, 65, 67))).toEqual([1, 2, 3, 4, 5]);
  });

  it('the C major scale up: the thumb passes under after E', () => {
    expect(fingerRightHand(line(60, 62, 64, 65, 67, 69, 71, 72))).toEqual([1, 2, 3, 1, 2, 3, 4, 5]);
  });

  it('the C major scale down: the third finger crosses over the thumb', () => {
    expect(fingerRightHand(line(72, 71, 69, 67, 65, 64, 62, 60))).toEqual([5, 4, 3, 2, 1, 3, 2, 1]);
  });

  it('a triad: thumb, middle and little finger', () => {
    const chord = [60, 64, 67].map((pitch) => ({ pitch, start: 0, length: 1 }));
    expect(fingerRightHand(chord)).toEqual([1, 3, 5]);
  });

  it('answers in the order the notes came, chords low to high', () => {
    const notes = [
      { pitch: 67, start: 0, length: 1 },
      { pitch: 60, start: 0, length: 1 },
      { pitch: 64, start: 0, length: 1 },
    ];
    expect(fingerRightHand(notes)).toEqual([5, 1, 3]);
  });

  it('a repeated note keeps its finger', () => {
    const f = fingerRightHand(line(64, 64, 64));
    expect(new Set(f).size).toBe(1);
  });

  it('more than five notes at once: the top five get fingers', () => {
    const chord = [48, 52, 55, 60, 64, 67].map((pitch) => ({ pitch, start: 0, length: 1 }));
    expect(fingerRightHand(chord)).toEqual([undefined, 1, 2, 3, 4, 5]);
  });

  it('no notes, no fingers', () => {
    expect(fingerRightHand([])).toEqual([]);
  });

  // Owner 2026-11-29 ("Then I check" had 1 2 3): "a third should never get two adjacent fingers".
  it('a third is never played with two neighbouring fingers', () => {
    for (const pitches of [
      [60, 64, 67],
      [67, 71, 74],
      [64, 67, 64, 60],
      [62, 65, 69, 72],
      [72, 69, 65, 62],
      [60, 62, 64, 67, 64, 62, 60],
    ]) {
      const f = fingerRightHand(line(...pitches));
      for (let i = 1; i < pitches.length; i++) {
        const d = Math.abs(pitches[i]! - pitches[i - 1]!);
        if (d === 3 || d === 4) expect(Math.abs(f[i]! - f[i - 1]!), `${pitches.join(' ')} -> ${f.join(' ')}`).not.toBe(1);
      }
    }
  });

  it('an arpeggio up a triad: 1 3 5', () => {
    expect(fingerRightHand(line(60, 64, 67))).toEqual([1, 3, 5]);
  });
});
