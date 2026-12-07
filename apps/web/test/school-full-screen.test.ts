import { describe, expect, it } from 'vitest';

import { chooseScoreLayout, escapeCloses, fitScoreWidth, handsShown, INITIAL_PRACTICE, INITIAL_VIEW, practiceBpmFor, practiceReducer, viewReducer } from '../src/schools/fullScreen';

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
    expect(handsShown(viewReducer(shown, { type: 'toggleHands' }))).toBe(false);
  });

  it('leaving full screen (Esc) shows the hands again, and entering again starts hidden', () => {
    const shown = viewReducer(viewReducer(INITIAL_VIEW, { type: 'enterFull' }), { type: 'toggleHands' });
    const left = viewReducer(shown, { type: 'leaveFull' });
    expect(left.full).toBe(false);
    expect(handsShown(left)).toBe(true);
    expect(handsShown(viewReducer(left, { type: 'enterFull' }))).toBe(false);
  });

  it('a school can start full screen with the hands shown (the piano school: score and keys/hands together)', () => {
    const full = viewReducer(INITIAL_VIEW, { type: 'enterFull', handsShown: true });
    expect(handsShown(full)).toBe(true);
    expect(handsShown(viewReducer(full, { type: 'toggleHands' }))).toBe(false);
    const again = viewReducer(viewReducer(full, { type: 'leaveFull' }), { type: 'enterFull', handsShown: true });
    expect(handsShown(again)).toBe(true);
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
    expect(chooseScoreLayout({ lineUnits: 175, bars: 8, boxW: 1920, boxH: 1020 }).barsPerLine).toBe(4);
    // upright tablet: 2 a line (four systems)
    expect(chooseScoreLayout({ lineUnits: 175, bars: 8, boxW: 768, boxH: 970 }).barsPerLine).toBe(2);
    // 4 bars, wide and short (the hands shown below): all on one line
    expect(chooseScoreLayout({ lineUnits: 175, bars: 4, boxW: 1920, boxH: 420 }).barsPerLine).toBe(4);
    // only even splits: 6 bars never 4 a line
    expect([1, 2, 3, 6]).toContain(chooseScoreLayout({ lineUnits: 175, bars: 6, boxW: 1300, boxH: 700 }).barsPerLine);
  });
  it('gives the staff a natural width for its bars a line (not stretched to the screen)', () => {
    const one = chooseScoreLayout({ lineUnits: 175, bars: 8, boxW: 1920, boxH: 1020 });
    const two = chooseScoreLayout({ lineUnits: 175, bars: 8, boxW: 768, boxH: 970 });
    expect(one.staffWidth).toBeGreaterThan(two.staffWidth);
    expect(one.staffWidth / one.barsPerLine).toBeLessThan(300);
    expect(() => chooseScoreLayout({ lineUnits: 175, bars: 0, boxW: 100, boxH: 100 })).toThrow(/bars/u);
  });
});

describe('Esc closes the lesson', () => {
  const body = { tagName: 'BODY' };
  it('Esc closes the lesson; other keys and a held-down Esc do not', () => {
    expect(escapeCloses({ key: 'Escape', repeat: false, inFullScreen: false, target: body })).toBe(true);
    expect(escapeCloses({ key: 'Enter', repeat: false, inFullScreen: false, target: body })).toBe(false);
    expect(escapeCloses({ key: 'Escape', repeat: true, inFullScreen: false, target: body })).toBe(false);
  });
  it('an Esc pressed while in full screen is the browser’s (it leaves full screen): the page does nothing with it; the next one closes', () => {
    expect(escapeCloses({ key: 'Escape', repeat: false, inFullScreen: true, target: body })).toBe(false);
    expect(escapeCloses({ key: 'Escape', repeat: false, inFullScreen: false, target: body })).toBe(true);
  });
  it('not while typing in a text field; the tempo slider, a checkbox or a button with focus do not stop it', () => {
    for (const target of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }]) {
      expect(escapeCloses({ key: 'Escape', repeat: false, inFullScreen: false, target })).toBe(false);
    }
    for (const target of [{ tagName: 'INPUT', type: 'range' }, { tagName: 'INPUT', type: 'checkbox' }, { tagName: 'BUTTON' }]) {
      expect(escapeCloses({ key: 'Escape', repeat: false, inFullScreen: false, target })).toBe(true);
    }
  });
});

describe('the practice settings carried from exercise to exercise', () => {
  it('Tempo, Click and Repeat live above the exercise: set once, they stay for the next one', () => {
    let s = INITIAL_PRACTICE;
    expect(s).toEqual({ tempoFactor: undefined, click: false, repeat: false });
    s = practiceReducer(s, { type: 'tempo', bpm: 54, writtenBpm: 72 });
    s = practiceReducer(s, { type: 'click', on: true });
    s = practiceReducer(s, { type: 'repeat', on: true });
    expect(s).toEqual({ tempoFactor: 0.75, click: true, repeat: true });
    // back to the written tempo
    expect(practiceReducer(s, { type: 'tempo', bpm: 72, writtenBpm: 72 }).tempoFactor).toBeUndefined();
  });
  it('the tempo carries as a share of each exercise’s written tempo (the slider runs 40-120 % of it)', () => {
    // 54 of 72 (75 %), then an exercise written at 80: 60
    expect(practiceBpmFor(80, 0.75)).toBe(60);
    expect(practiceBpmFor(80, undefined)).toBeUndefined();
    // rounded to a whole BPM, and never outside the slider
    expect(practiceBpmFor(76, 0.75)).toBe(57);
    expect(practiceBpmFor(100, 0.4)).toBe(40);
  });
});
