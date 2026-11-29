import { describe, expect, it } from 'vitest';

import { chooseScoreLayout, escapeCloses, fitScoreWidth, handsShown, INITIAL_VIEW, viewReducer } from '../src/schools/piano/fullScreen';

describe('the exercise page in full screen', () => {
  it('outside full screen the hands always show; entering full screen hides them', () => {
    expect(handsShown(INITIAL_VIEW)).toBe(true);
    const full = viewReducer(INITIAL_VIEW, { type: 'enterFull' });
    expect(full.full).toBe(true);
    expect(handsShown(full)).toBe(false);
  });

  it('the Hands button shows and hides them in full screen; the choice stays across exercises', () => {
    const full = viewReducer(INITIAL_VIEW, { type: 'enterFull' });
    const shown = viewReducer(full, { type: 'toggleHands' });
    expect(handsShown(shown)).toBe(true);
    // moving to the next exercise keeps the state (it lives above the exercise)
    expect(viewReducer(shown, { type: 'exerciseChanged' })).toBe(shown);
    expect(handsShown(viewReducer(shown, { type: 'toggleHands' }))).toBe(false);
  });

  it('leaving full screen (Esc) shows the hands again, and entering again starts hidden', () => {
    const shown = viewReducer(viewReducer(INITIAL_VIEW, { type: 'enterFull' }), { type: 'toggleHands' });
    const left = viewReducer(shown, { type: 'leaveFull' });
    expect(left.full).toBe(false);
    expect(handsShown(left)).toBe(true);
    expect(handsShown(viewReducer(left, { type: 'enterFull' }))).toBe(false);
  });

  it('the Hands button is only for full screen', () => {
    expect(() => viewReducer(INITIAL_VIEW, { type: 'toggleHands' })).toThrow(/only in full screen/u);
  });

  it('fits the whole score in its box: as wide as the box allows, or narrower when the height limits it', () => {
    // a score drawn 1000 × 400 (aspect 2.5) with 32 px of padding round it and 0 below
    // wide box: the height limits it: (600 - 32) × 2.5 = 1420 + 32
    expect(fitScoreWidth({ boxW: 1900, boxH: 600, extraW: 32, extraH: 32, aspect: 2.5 })).toBeCloseTo(1452, 9);
    // tall box: the width limits it
    expect(fitScoreWidth({ boxW: 700, boxH: 1000, extraW: 32, extraH: 32, aspect: 2.5 })).toBe(700);
    expect(() => fitScoreWidth({ boxW: 700, boxH: 1000, extraW: 32, extraH: 32, aspect: 0 })).toThrow(/aspect/u);
    expect(() => fitScoreWidth({ boxW: 20, boxH: 20, extraW: 32, extraH: 32, aspect: 2 })).toThrow(/no room/u);
  });
});

describe('the score’s layout in full screen', () => {
  it('chooses the bars a line that draw the score largest in the box, from the even splits of the exercise', () => {
    // 8 bars on a wide screen: 4 a line (two systems)
    expect(chooseScoreLayout({ bars: 8, boxW: 1920, boxH: 1020 }).barsPerLine).toBe(4);
    // upright tablet: 2 a line (four systems)
    expect(chooseScoreLayout({ bars: 8, boxW: 768, boxH: 970 }).barsPerLine).toBe(2);
    // 4 bars, wide and short (the hands shown below): all on one line
    expect(chooseScoreLayout({ bars: 4, boxW: 1920, boxH: 420 }).barsPerLine).toBe(4);
    // only even splits: 6 bars never 4 a line
    expect([1, 2, 3, 6]).toContain(chooseScoreLayout({ bars: 6, boxW: 1300, boxH: 700 }).barsPerLine);
  });
  it('gives the staff a natural width for its bars a line (not stretched to the screen)', () => {
    const one = chooseScoreLayout({ bars: 8, boxW: 1920, boxH: 1020 });
    const two = chooseScoreLayout({ bars: 8, boxW: 768, boxH: 970 });
    expect(one.staffWidth).toBeGreaterThan(two.staffWidth);
    expect(one.staffWidth / one.barsPerLine).toBeLessThan(300);
    expect(() => chooseScoreLayout({ bars: 0, boxW: 100, boxH: 100 })).toThrow(/bars/u);
  });
});

describe('Esc closes the lesson', () => {
  const body = { tagName: 'BODY' };
  it('in the normal view Esc closes the lesson', () => {
    expect(escapeCloses({ key: 'Escape', inFullScreen: false, msSinceLeftFullScreen: undefined, target: body })).toBe(true);
    expect(escapeCloses({ key: 'Enter', inFullScreen: false, msSinceLeftFullScreen: undefined, target: body })).toBe(false);
  });
  it('in full screen the first Esc is the browser’s (it leaves full screen), so the page does nothing with it', () => {
    expect(escapeCloses({ key: 'Escape', inFullScreen: true, msSinceLeftFullScreen: undefined, target: body })).toBe(false);
    // an Esc that arrives just after the browser left full screen is that same Esc
    expect(escapeCloses({ key: 'Escape', inFullScreen: false, msSinceLeftFullScreen: 120, target: body })).toBe(false);
    // the next Esc closes the lesson
    expect(escapeCloses({ key: 'Escape', inFullScreen: false, msSinceLeftFullScreen: 2000, target: body })).toBe(true);
  });
  it('not while typing in a text field or on a slider; a checkbox or button with focus does not stop it', () => {
    for (const target of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT', type: 'range' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }]) {
      expect(escapeCloses({ key: 'Escape', inFullScreen: false, msSinceLeftFullScreen: undefined, target })).toBe(false);
    }
    expect(escapeCloses({ key: 'Escape', inFullScreen: false, msSinceLeftFullScreen: undefined, target: { tagName: 'INPUT', type: 'checkbox' } })).toBe(true);
    expect(escapeCloses({ key: 'Escape', inFullScreen: false, msSinceLeftFullScreen: undefined, target: { tagName: 'BUTTON' } })).toBe(true);
  });
});
