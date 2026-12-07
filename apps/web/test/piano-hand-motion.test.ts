// The hand's motion over the keys (the learn view): where it is, and which fingers press how far.

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { Keyboard } from '../src/editor/sequencer/LearnView';

import { handTimeline, handXAt, keyCenter, leadHandAt, notesOfHand, pressAt, restingHandAt, WHITE_W, type FingeredNote , cameraAimZ, cameraDistance, DEPTH_HALF, KEY_DEPTH } from '../src/editor/sequencer/pianoHandMotion';

const RANGE = { low: 60, high: 83 };

describe('the piano hand', () => {
  it('knows where each key sits (white keys side by side, black keys over the lines)', () => {
    expect(keyCenter(60, RANGE)).toEqual({ x: 0.5 * WHITE_W, black: false });
    expect(keyCenter(62, RANGE).x).toBeCloseTo(1.5 * WHITE_W, 9);
    expect(keyCenter(61, RANGE)).toEqual({ x: (0.65 + 0.3) * WHITE_W, black: true });
    expect(() => keyCenter(59, RANGE)).toThrow(/outside/u);
  });

  const tips = { 1: 0, 2: WHITE_W, 3: 2 * WHITE_W, 4: 3 * WHITE_W, 5: 4 * WHITE_W };
  const notes = [
    { pitch: 60, start: 0, length: 1, finger: 1 }, // C4 with the thumb
    { pitch: 69, start: 1, length: 1, finger: 1 }, // A4 with the thumb: the hand moves five white keys up
  ];

  it('sits so the finger of the note playing is over its key', () => {
    expect(handXAt(notes, 0.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
    expect(handXAt(notes, 1.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(69, RANGE).x, 9);
  });

  it('glides to the next position just before it is needed', () => {
    const mid = handXAt(notes, 0.875, RANGE, tips, 0.25);
    expect(mid).toBeGreaterThan(keyCenter(60, RANGE).x);
    expect(mid).toBeLessThan(keyCenter(69, RANGE).x);
    expect(handXAt(notes, 0.7, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
  });

  it('waits over the first notes before they play and stays over the last after', () => {
    expect(handXAt(notes, -2, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
    expect(handXAt(notes, 9, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(69, RANGE).x, 9);
  });

  it('a chord puts the hand where its fingers fit best', () => {
    const chord = [60, 64, 67].map((pitch, i) => ({ pitch, start: 0, length: 1, finger: [1, 3, 5][i]! }));
    // C, E, G with 1, 3, 5 fit the hand as it is: over C
    expect(handXAt(chord, 0.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x, 9);
    // C, F, A with 1, 3, 5: the hand sits at the average of where each finger would put it
    const wide = [60, 65, 69].map((pitch, i) => ({ pitch, start: 0, length: 1, finger: [1, 3, 5][i]! }));
    expect(handXAt(wide, 0.5, RANGE, tips, 0.25)).toBeCloseTo(keyCenter(60, RANGE).x + (2 * WHITE_W) / 3, 9);
  });

  it('presses the playing fingers down, quickly, and lets go before a repeat', () => {
    const rep = [
      { pitch: 64, start: 0, length: 1, finger: 3 },
      { pitch: 64, start: 1, length: 1, finger: 3 },
    ];
    expect(pressAt(rep, 0.5, 0.1, 0.05).get(3)).toEqual({ amount: 1, pitch: 64 });
    expect(pressAt(rep, 0.025, 0.1, 0.05).get(3)!.amount).toBeCloseTo(0.5, 9);
    expect(pressAt(rep, 0.95, 0.1, 0.05).get(3)).toBeUndefined();
    expect(pressAt(rep, 0.5, 0.1, 0.05).has(1)).toBe(false);
    expect(pressAt(rep, undefined, 0.1, 0.05).size).toBe(0);
  });
});

describe('two hands (the piano school: the hands take turns around middle C)', () => {
  const WIDE = { low: 48, high: 83 };
  // The left hand is the right one mirrored: its fingertips sit to the left of the thumb.
  const leftTips = { 1: 0, 2: -WHITE_W, 3: -2 * WHITE_W, 4: -3 * WHITE_W, 5: -4 * WHITE_W };
  const both: FingeredNote[] = [
    { hand: 'right', pitch: 60, start: 0, length: 1, finger: 1 }, // right thumb on middle C
    { hand: 'right', pitch: 62, start: 1, length: 1, finger: 2 },
    { hand: 'left', pitch: 60, start: 4, length: 1, finger: 1 }, // left thumb on middle C
    { hand: 'left', pitch: 59, start: 5, length: 1, finger: 2 }, // B with the left index
    { hand: 'left', pitch: 57, start: 6, length: 2, finger: 3 }, // A with the left middle finger
  ];

  it('a note without a hand is the right hand\'s, so one-hand parts are unchanged', () => {
    const plain = [{ pitch: 60, start: 0, length: 1, finger: 1 }];
    expect(notesOfHand(plain, 'right')).toEqual(plain);
    expect(notesOfHand(plain, 'left')).toEqual([]);
    expect(notesOfHand(both, 'left').map((n) => n.pitch)).toEqual([60, 59, 57]);
  });

  it('the left hand sits by its own (mirrored) fingertips: its thumb over C, the index over B, the middle over A', () => {
    const left = notesOfHand(both, 'left');
    // B with finger 2 and A with finger 3 keep the left hand where it was for C with the thumb
    expect(handXAt(left, 4.5, WIDE, leftTips, 0.25)).toBeCloseTo(keyCenter(60, WIDE).x, 9);
    expect(handXAt(left, 5.5, WIDE, leftTips, 0.25)).toBeCloseTo(keyCenter(60, WIDE).x, 9);
    expect(handXAt(left, 7, WIDE, leftTips, 0.25)).toBeCloseTo(keyCenter(60, WIDE).x, 9);
    // and it waits there, on its keys, while the right hand plays first
    expect(handXAt(left, 0.5, WIDE, leftTips, 0.25)).toBeCloseTo(keyCenter(60, WIDE).x, 9);
  });

  it('each hand presses only its own notes', () => {
    expect(pressAt(notesOfHand(both, 'right'), 0.5, 0.1, 0.05).get(1)).toEqual({ amount: 1, pitch: 60 });
    expect(pressAt(notesOfHand(both, 'left'), 0.5, 0.1, 0.05).size).toBe(0);
    expect(pressAt(notesOfHand(both, 'left'), 5.5, 0.1, 0.05).get(2)).toEqual({ amount: 1, pitch: 59 });
    expect(pressAt(notesOfHand(both, 'right'), 5.5, 0.1, 0.05).size).toBe(0);
  });

  it('the hand that played last has the keys (taken over just before the other hand starts)', () => {
    const t = handTimeline(both);
    expect(leadHandAt(t, -1, 0.25)).toBe('right'); // before anything: the hand that starts
    expect(leadHandAt(t, 1.5, 0.25)).toBe('right');
    expect(leadHandAt(t, 3.7, 0.25)).toBe('right');
    expect(leadHandAt(t, 3.8, 0.25)).toBe('left'); // the left hand starts at 4: it takes the keys a moment before
    expect(leadHandAt(t, 9, 0.25)).toBe('left');
    expect(() => handTimeline([{ pitch: 60, start: 0, length: 1 }])).toThrow(/no fingered notes/u);
  });

  it('only a hand that is truly idle makes room; a hand that sounds or is about to play stays on its keys', () => {
    const t = handTimeline(both);
    expect(restingHandAt(t, 0.5, 0.25)).toBe('left'); // the right hand plays, the left waits
    expect(restingHandAt(t, 3, 0.25)).toBe('left'); // both idle: the right played last, so the left gives way
    expect(restingHandAt(t, 3.8, 0.25)).toBe('right'); // the left is about to start: the right gives way
    expect(restingHandAt(t, 5.5, 0.25)).toBe('right');
  });

  it('two hands starting together: the right hand has the keys (a deliberate tie-break), and neither moves while both sound', () => {
    const together: FingeredNote[] = [
      { hand: 'left', pitch: 57, start: 0, length: 1, finger: 3 },
      { hand: 'right', pitch: 64, start: 0, length: 1, finger: 3 },
    ];
    const t = handTimeline(together);
    expect(leadHandAt(t, 0.5, 0.25)).toBe('right');
    expect(leadHandAt(handTimeline([...together].reverse()), 0.5, 0.25)).toBe('right'); // not decided by the notes' order
    expect(restingHandAt(t, 0.5, 0.25)).toBeUndefined();
    expect(restingHandAt(t, 2, 0.25)).toBe('left');
  });

  it('a hand still holding its note while the other starts is never pushed aside', () => {
    const holding: FingeredNote[] = [
      { hand: 'left', pitch: 60, start: 0, length: 4, finger: 1 }, // the left thumb holds C for a whole bar
      { hand: 'right', pitch: 64, start: 2, length: 1, finger: 3 }, // the right hand plays E in the middle of it
    ];
    const t = handTimeline(holding);
    expect(restingHandAt(t, 1, 0.25)).toBe('right');
    expect(restingHandAt(t, 1.8, 0.25)).toBeUndefined(); // the right is about to play: it comes back, the left holds
    expect(restingHandAt(t, 2.5, 0.25)).toBeUndefined(); // both sound: neither moves
    expect(restingHandAt(t, 3.5, 0.25)).toBe('right'); // the right let go, the left still holds
    expect(restingHandAt(t, 5, 0.25)).toBe('left'); // both idle: the right played last
  });

  it('a long rest before a hand plays again: it waits aside, on its last keys, and comes back just before', () => {
    const rest: FingeredNote[] = [
      { hand: 'right', pitch: 62, start: 0, length: 1, finger: 2 },
      { hand: 'left', pitch: 59, start: 2, length: 1, finger: 2 },
      { hand: 'right', pitch: 64, start: 20, length: 1, finger: 3 },
    ];
    const t = handTimeline(rest);
    expect(restingHandAt(t, 10, 0.25)).toBe('right');
    expect(handXAt(notesOfHand(rest, 'right'), 10, WIDE, { 1: 0, 2: WHITE_W, 3: 2 * WHITE_W, 4: 3 * WHITE_W, 5: 4 * WHITE_W }, 0.25)).toBeCloseTo(keyCenter(60, WIDE).x, 9);
    expect(restingHandAt(t, 19.9, 0.25)).toBe('left');
  });
});

describe('the flat keyboard with two hands', () => {
  const both = [
    { hand: 'right' as const, pitch: 60, start: 0, length: 1, finger: 1 },
    { hand: 'right' as const, pitch: 64, start: 1, length: 1, finger: 3 },
    { hand: 'left' as const, pitch: 59, start: 2, length: 1, finger: 2 },
    { hand: 'left' as const, pitch: 57, start: 3, length: 1, finger: 3 },
  ];
  // The bold finger numbers on the lit keys.
  const fingersShown = (beat: number) => [...renderToStaticMarkup(createElement(Keyboard, { notes: both, beat, bpm: 60 })).matchAll(/font-weight="700"[^>]*>(\d)</gu)].map((m) => m[1]);

  it('the same key in both hands: the finger of the hand that struck it last; struck together with different fingers is an error', () => {
    const shared = [
      { hand: 'left' as const, pitch: 60, start: 0, length: 4, finger: 1 },
      { hand: 'right' as const, pitch: 60, start: 1, length: 1, finger: 2 },
    ];
    const at = (notes: typeof shared, beat: number) => [...renderToStaticMarkup(createElement(Keyboard, { notes, beat, bpm: 60 })).matchAll(/font-weight="700"[^>]*>(\d)</gu)].map((m) => m[1]);
    expect(at(shared, 0.5)).toEqual(['1']);
    expect(at(shared, 1.5)).toEqual(['2']); // the right hand struck C last
    expect(at([...shared].reverse(), 1.5)).toEqual(['2']); // not decided by the notes' order
    expect(at(shared, 2.5)).toEqual(['1']);
    const clash = [shared[0]!, { ...shared[1]!, start: 0 }];
    expect(() => at(clash, 0.5)).toThrow(/both hands/u);
  });

  it('shows the finger of whichever hand presses the key', () => {
    expect(fingersShown(1.5)).toEqual(['3']); // the right hand's 3 on E
    expect(fingersShown(2.5)).toEqual(['2']); // the left hand's 2 on B
    expect(fingersShown(3.5)).toEqual(['3']); // the left hand's 3 on A
  });
});


describe('how far the 3D camera stands back', () => {
  const at = (aspect: number) => cameraDistance({ whiteKeys: 28, aspect, fovDeg: 28 });
  it('fits the keyboard to the width of an ordinary box, as before', () => {
    const width = 28 * WHITE_W;
    const hfov = 2 * Math.atan(Math.tan((14 * Math.PI) / 180) * 2.2);
    expect(at(2.2)).toBeCloseTo(((width + 0.12) * 0.55) / Math.tan(hfov / 2), 6);
  });
  it('stands back further in a wide, short box (full screen), so the hands do not grow out of it', () => {
    const wide = at(5);
    const widthOnly = ((28 * WHITE_W + 0.12) * 0.55) / (Math.tan((14 * Math.PI) / 180) * 5);
    expect(wide).toBeGreaterThan(widthOnly);
    expect(wide).toBeCloseTo(DEPTH_HALF / Math.tan((14 * Math.PI) / 180), 6);
  });
});

describe('where the 3D camera aims', () => {
  it('puts the back of the keys at the top of the view, however tall the box', () => {
    const tan = Math.tan((14 * Math.PI) / 180);
    for (const aspect of [1.2, 1.6, 3, 5]) {
      const d = cameraDistance({ whiteKeys: 28, aspect, fovDeg: 28 });
      const z = cameraAimZ(d, 28);
      // the top edge of the view at the keys' level, d * tan(fov / 2) behind the aim, is just behind the keys' back edge
      expect(z - d * tan).toBeLessThanOrEqual(-KEY_DEPTH);
      expect(z - d * tan).toBeGreaterThan(-KEY_DEPTH - 0.03);
    }
  });
});
