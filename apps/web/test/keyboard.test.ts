import { describe, expect, it } from 'vitest';

import { isBlackKey, keyboardRange, keysOf, middleCKeyboardRange, soundingAt, wideKeyboardRange } from '../src/editor/sequencer/keyboard';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Keyboard } from '../src/editor/sequencer/LearnView';

describe('the learn view keyboard', () => {
  it('spans whole octaves (C to B) around the notes, at least two', () => {
    expect(keyboardRange([62, 67])).toEqual({ low: 48, high: 71 }); // D4, G4 -> C3..B4
    expect(keyboardRange([40, 76])).toEqual({ low: 36, high: 83 });
    expect(() => keyboardRange([])).toThrow(/no notes/u);
  });

  it('knows the black keys', () => {
    expect([60, 61, 62, 63, 64, 65, 66].map(isBlackKey)).toEqual([false, true, false, true, false, false, true]);
  });

  it('lays white keys side by side and black keys between them', () => {
    const keys = keysOf({ low: 60, high: 71 });
    expect(keys.filter((k) => !k.black).map((k) => k.x)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(keys.find((k) => k.midi === 61)!.x).toBeCloseTo(0.65, 9); // C# sits over the C/D line
    expect(keys.find((k) => k.midi === 60)!.label).toBe('C4');
  });

  it('the keys sounding at a beat', () => {
    const notes = [
      { pitch: 60, start: 0, length: 1 },
      { pitch: 64, start: 0.5, length: 1 },
      { pitch: 67, start: 2, length: 1 },
    ];
    expect([...soundingAt(notes, 0.75)].sort()).toEqual([60, 64]);
    expect([...soundingAt(notes, 1)]).toEqual([64]); // a note ends where the next beat starts
    expect([...soundingAt(notes, undefined)]).toEqual([]);
  });

  it('a note played again right away goes dark for a moment between the two', () => {
    const notes = [
      { pitch: 60, start: 0, length: 1 },
      { pitch: 60, start: 1, length: 1 },
    ];
    expect([...soundingAt(notes, 0.5, 0.1)]).toEqual([60]);
    expect([...soundingAt(notes, 0.95, 0.1)]).toEqual([]); // the release before the repeat
    expect([...soundingAt(notes, 1.02, 0.1)]).toEqual([60]);
    expect([...soundingAt(notes, 1.95, 0.1)]).toEqual([60]); // the last note holds to its end
  });

  it('the 3D keyboard: an octave more either side, at least four octaves, within a real piano', () => {
    expect(wideKeyboardRange([62, 67])).toEqual({ low: 48, high: 95 }); // C3..B6: four octaves around the notes' C4 octave
    expect(wideKeyboardRange([40, 88])).toEqual({ low: 24, high: 107 });
    expect(wideKeyboardRange([22, 30])).toEqual({ low: 21, high: 71 }); // the piano starts at A0
  });

  it('the piano school’s range: middle C in the centre, as many octaves each side, wide enough for the notes', () => {
    // volume 1 (F3..G4): two octaves each side, C2..C6
    expect(middleCKeyboardRange([53, 60, 67])).toEqual({ low: 36, high: 84 });
    // a note an octave and more away: three octaves each side
    expect(middleCKeyboardRange([45, 60])).toEqual({ low: 24, high: 96 });
    expect(middleCKeyboardRange([60, 76])).toEqual({ low: 24, high: 96 });
    // middle C is the middle white key
    const whites = keysOf(middleCKeyboardRange([53, 67])).filter((k) => !k.black);
    expect(whites.findIndex((k) => k.midi === 60)).toBe((whites.length - 1) / 2);
    expect(() => middleCKeyboardRange([])).toThrow(/no notes/u);
    expect(() => middleCKeyboardRange([20, 60])).toThrow(/real piano/u);
  });

  it('the flat keyboard centred on middle C when asked (the piano school), as before otherwise', () => {
    const notes = [{ pitch: 62, start: 0, length: 1 }];
    const centred = renderToStaticMarkup(createElement(Keyboard, { notes, beat: undefined, bpm: 60, middleC: true }));
    const width = Number(/width="([\d.]+)"/u.exec(centred)![1]);
    // the C4 label sits at the centre of its key, which is the keyboard's centre
    const c4 = /<text x="([\d.]+)"[^>]*>C4<\/text>/u.exec(centred)!;
    expect(Number(c4[1])).toBeCloseTo(width / 2, 6);
    const plain = renderToStaticMarkup(createElement(Keyboard, { notes, beat: undefined, bpm: 60 }));
    // without it: the wide range around the notes (C3..B6), not centred
    expect(plain).toContain('>C3<');
    expect(plain).not.toContain('>C2<');
  });
});
