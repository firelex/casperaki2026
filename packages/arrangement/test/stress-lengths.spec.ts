import { describe, expect, it } from 'vitest';

import { stressGetsTheLength, type WordNote } from '../src/vocals/stress-lengths.js';

// Notes as the lead sings them: beats from the section start, the syllable's text and its dictionary sounds.
const n = (start: number, duration: number, word: string, phonemes: string[]): WordNote => ({ start, duration, word, phonemes });
const lengths = (notes: readonly WordNote[]) => notes.map((x) => `${x.word}@${x.start}:${x.duration}`).join(' ');

describe('stressGetsTheLength (owner 2026-12-06: "The speakers hum" sounded rushed)', () => {
  it('gives the stressed syllable the length of the longer small word before it, the small words moving up', () => {
    // "and the SPEA-kers hum": "and" held a beat, the stressed "Spea-" an eighth.
    const line = [
      n(2.5, 1, 'And', ['ah0', 'n', 'd']),
      n(3.5, 0.5, 'The', ['dh', 'ah0']),
      n(4, 0.5, 'Spea-', ['s', 'p', 'iy1']),
      n(4.5, 0.5, 'kers', ['k', 'er0', 'z']),
      n(5, 1.5, 'Hum', ['hh', 'ah1', 'm']),
    ];
    expect(lengths(stressGetsTheLength(line, '4/4'))).toBe('And@2.5:0.5 The@3:0.5 Spea-@3.5:1 kers@4.5:0.5 Hum@5:1.5');
  });

  it('swaps a small word held longer than the stressed syllable straight after it ("is GON-na")', () => {
    const line = [n(0, 1, 'Is', ['ih1', 'z']), n(1, 0.5, 'Gon-', ['g', 'aa1']), n(1.5, 0.5, 'na', ['n', 'ah0'])];
    expect(lengths(stressGetsTheLength(line, '4/4'))).toBe('Is@0:0.5 Gon-@0.5:1 na@1.5:0.5');
  });

  it('leaves a small word before another small word ("like it was")', () => {
    const line = [n(0, 0.75, 'It', ['ih1', 't']), n(0.75, 0.5, 'Was', ['w', 'aa1', 'z'])];
    expect(stressGetsTheLength(line, '4/4')).toEqual(line);
  });

  it('leaves a small word that is no longer than the stressed syllable', () => {
    const line = [n(0, 0.5, 'The', ['dh', 'ah0']), n(0.5, 0.5, 'Night', ['n', 'ay1', 't'])];
    expect(stressGetsTheLength(line, '4/4')).toEqual(line);
  });

  it('leaves a small word with a rest after it (a pickup on its own)', () => {
    const line = [n(0, 1, 'So', ['s', 'ow1']), n(1.5, 0.5, 'Late', ['l', 'ey1', 't'])];
    expect(stressGetsTheLength(line, '4/4')).toEqual(line);
  });

  it('leaves an unstressed syllable of a longer word after a small word ("the a-WAY")', () => {
    const line = [n(0, 1, 'The', ['dh', 'ah0']), n(1, 0.5, 'a-', ['ah0']), n(1.5, 0.5, 'way', ['w', 'ey1'])];
    expect(stressGetsTheLength(line, '4/4')).toEqual(line);
  });

  it('never moves a note after the stressed syllable', () => {
    const line = [n(0, 1.5, 'And', ['ah0', 'n', 'd']), n(1.5, 0.5, 'Run', ['r', 'ah1', 'n']), n(2, 1, 'Home', ['hh', 'ow1', 'm'])];
    expect(lengths(stressGetsTheLength(line, '4/4'))).toBe('And@0:0.5 Run@0.5:1.5 Home@2:1');
  });

  it('never takes the length of a line\'s last note ("Stepping OUT | HOLD me now", Hold Me Now 2)', () => {
    // Line 1 ends on "Out" held 2 beats (bar 2), line 2 starts on "Hold" at bar 3.
    const line = [
      n(6, 0.5, 'Step-', ['s', 't', 'eh1', 'p']),
      n(6.5, 0.5, 'ping', ['ih0', 'ng']),
      n(7, 1, 'Out', ['aw1', 't']),
      n(8, 0.5, 'Hold', ['hh', 'ow1', 'l', 'd']),
      n(8.5, 0.5, 'Me', ['m', 'iy1']),
    ];
    expect(stressGetsTheLength(line, '4/4')).toEqual(line);
  });
});
