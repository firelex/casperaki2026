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
        // (a finger crossing over the thumb on the way down may land a third below it: the owner's own 3 2 1 2)
        const overThumb = f[i - 1] === 1 && pitches[i]! < pitches[i - 1]!;
        if ((d === 3 || d === 4) && !overThumb) expect(Math.abs(f[i]! - f[i - 1]!), `${pitches.join(' ')} -> ${f.join(' ')}`).not.toBe(1);
      }
    }
  });

  it('an arpeggio up a triad: 1 3 5', () => {
    expect(fingerRightHand(line(60, 64, 67))).toEqual([1, 3, 5]);
  });

  // Owner 2026-11-29 on "Casper Pop" (E major), chorus: "on 'did you notice me yet' a piano player would play 3 2 1 2 1 1
  // (Übersetzen)", and "the second line would start like the first, because 1 2 3 is easier to play than 4 5 6, and
  // the Übersetzen can happen later".
  const CHORUS = [{"pitch": 64, "start": 0, "length": 0.5}, {"pitch": 66, "start": 0.5, "length": 0.5}, {"pitch": 68, "start": 1, "length": 1}, {"pitch": 66, "start": 2.5, "length": 0.5}, {"pitch": 64, "start": 3, "length": 0.5}, {"pitch": 64, "start": 3.5, "length": 1.5}, {"pitch": 68, "start": 5, "length": 0.5}, {"pitch": 71, "start": 5.5, "length": 0.5}, {"pitch": 71, "start": 6, "length": 1}, {"pitch": 64, "start": 8, "length": 0.5}, {"pitch": 66, "start": 8.5, "length": 0.5}, {"pitch": 66, "start": 9, "length": 0.5}, {"pitch": 68, "start": 9.5, "length": 0.5}, {"pitch": 68, "start": 11, "length": 0.5}, {"pitch": 66, "start": 11.5, "length": 0.5}, {"pitch": 64, "start": 12, "length": 0.5}, {"pitch": 61, "start": 12.5, "length": 0.5}, {"pitch": 61, "start": 13, "length": 1}, {"pitch": 61, "start": 14, "length": 1}, {"pitch": 64, "start": 16, "length": 0.5}, {"pitch": 66, "start": 16.5, "length": 0.5}, {"pitch": 68, "start": 17, "length": 1}, {"pitch": 66, "start": 18.5, "length": 0.5}, {"pitch": 64, "start": 19, "length": 1}, {"pitch": 64, "start": 20.5, "length": 0.5}, {"pitch": 57, "start": 21, "length": 0.5}, {"pitch": 61, "start": 21.5, "length": 0.5}, {"pitch": 61, "start": 22, "length": 1}, {"pitch": 69, "start": 24, "length": 0.5}, {"pitch": 69, "start": 24.5, "length": 0.5}, {"pitch": 69, "start": 25, "length": 0.5}, {"pitch": 69, "start": 25.5, "length": 0.5}, {"pitch": 69, "start": 27, "length": 0.5}, {"pitch": 69, "start": 27.5, "length": 0.5}, {"pitch": 66, "start": 28, "length": 0.5}, {"pitch": 66, "start": 28.5, "length": 0.5}, {"pitch": 66, "start": 29, "length": 1}, {"pitch": 63, "start": 30, "length": 1}];
  const at = (f: (number | undefined)[], from: number, to: number) => f.slice(CHORUS.findIndex((n) => n.start === from), CHORUS.findIndex((n) => n.start === to) + 1);

  it('crosses over the thumb rather than starting on the weak fingers: did you notice me yet = 3 2 1 2 1 1', () => {
    const f = at(fingerRightHand(CHORUS), 11, 14);
    expect(f.slice(0, 4)).toEqual([3, 2, 1, 2]);
    // the repeated C#: kept on the finger that crossed, or taken over by the thumb (the owner's 1 1)
    expect([[2, 2], [1, 1]]).toContainEqual(f.slice(4));
  });

  it('a phrase that opens like an earlier one is fingered like it: Casper Pop I go = Casper Pop I hit', () => {
    const f = fingerRightHand(CHORUS);
    expect(at(f, 16, 19)).toEqual(at(f, 0, 3));
    expect(at(f, 0, 3)).toEqual([1, 2, 3, 2, 1]);
  });

  // Owner 2026-11-29: "did you type back should not get 1 ... I have 3 before and 5 after so almost any finger would be
  // preferable": a repeated note is no harder on a weak finger, so the six A's keep the finger they come to.
  it('did you type back, did you: one finger, not the thumb', () => {
    const f = at(fingerRightHand(CHORUS), 24, 27.5);
    expect(new Set(f).size).toBe(1);
    expect(f[0]).not.toBe(1);
  });
});
