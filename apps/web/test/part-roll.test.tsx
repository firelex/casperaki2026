// The piano roll of a melodic part (Plan 2 Task 2): the AI producer finds it by its label and waits while an edit is on
// its way (it is marked disabled then, as a person would not draw over a note still being added).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { NoteProps, notePropsChanged, notePropsEdit, PianoRoll, scrollPointsIntoView, spaceIsTyped } from '../src/editor/sequencer/ClipDetail';

const roll = (busy: boolean, extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(PianoRoll, {
      notes: [{ pitch: 86, start: 0.5, length: 0.25, kind: 'note' as const }],
      beats: 8,
      grid: 16,
      pxPerBeat: 40,
      color: '#123456',
      head: undefined,
      keyH: 12,
      sel: undefined,
      onSel: () => {},
      looping: false,
      busy,
      onAdd: () => {},
      onDelete: () => {},
      aimOffset: 12,
      ...extra,
    }),
  );
const area = (html: string) => /<div[^>]*data-producer="piano-roll"[^>]*>/u.exec(html)?.[0];

describe('the piano roll of a melodic part', () => {
  it('is labelled for the producer and can take the keyboard (Delete)', () => {
    const tag = area(roll(false));
    expect(tag).toBeDefined();
    expect(tag).toContain('tabindex="-1"');
    expect(tag).not.toContain('aria-disabled');
  });

  it('is marked disabled while an edit is on its way', () => {
    expect(area(roll(true))).toContain('aria-disabled="true"');
  });

  // Review round 1: a key range fitted to the part's notes left pitches out of reach (the AI producer could not aim
  // there, a person could not draw there).
  const keyRows = (html: string) => html.match(/justify-end border-b border-black\/40 pr-2/gu)?.length ?? 0;
  it('with fullRange has a row for every MIDI note (shown aimOffset higher), not only around its notes', () => {
    expect(keyRows(roll(false))).toBeLessThan(40);
    expect(keyRows(roll(false, { fullRange: true }))).toBe(128);
    // an empty part too
    expect(keyRows(roll(false, { fullRange: true, notes: [] }))).toBe(128);
  });
});

// Review ruling (a) of Plan 2 Task 6: a selected note's start, length and pitch, typed as in a DAW's note properties;
// the edit is the same movePartNote a drag makes.
describe('the note properties of a selected note', () => {
  it('shows the note\'s start and length in beats and its pitch (as stored) as labelled fields', () => {
    const html = renderToStaticMarkup(createElement(NoteProps, { note: { start: 0.5, length: 0.25, midi: 74 }, beats: 16, onSet: () => {} }));
    expect(html).toMatch(/<input[^>]*data-producer="note-start"[^>]*value="0.5"/u);
    expect(html).toMatch(/<input[^>]*data-producer="note-length"[^>]*value="0.25"/u);
    expect(html).toMatch(/<input[^>]*data-producer="note-pitch"[^>]*value="74"/u);
  });

  it('takes a start and length off the grid (0.3 and 0.2 beats, a start at 9.8)', () => {
    expect(notePropsEdit({ start: '0.5', length: '0.3', midi: '74' }, 16)).toEqual({ start: 0.5, length: 0.3, midi: 74 });
    expect(notePropsEdit({ start: '1.75', length: '0.2', midi: '60' }, 16)).toEqual({ start: 1.75, length: 0.2, midi: 60 });
    expect(notePropsEdit({ start: '9.8', length: '1', midi: '60' }, 16)).toEqual({ start: 9.8, length: 1, midi: 60 });
  });

  it('refuses a length of 0 or less, a note past the section\'s end, a start before it and what is not a number, naming it', () => {
    expect(notePropsEdit({ start: '1', length: '0', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/length .*0 .*more than 0/u) });
    expect(notePropsEdit({ start: '1', length: '-0.5', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/length .*-0\.5/u) });
    expect(notePropsEdit({ start: '15.9', length: '0.3', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/ends at beat 16\.2, past the section's end \(beat 16\)/u) });
    expect(notePropsEdit({ start: '-1', length: '1', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/start .*-1/u) });
    expect(notePropsEdit({ start: 'x', length: '1', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/start "x" is not a number/u) });
    expect(notePropsEdit({ start: '1', length: '1', midi: '128' }, 16)).toEqual({ error: expect.stringMatching(/pitch .*128/u) });
  });
});

// Dress rehearsal of Plan 2: a place scrolled just past the roll's left edge sat under the sticky key labels, so the
// press landed on a key label and drew nothing.
describe('scrolling the roll so a place shows', () => {
  const box = (left: number, right: number) => ({ left, right, top: 0, bottom: 1000, width: right - left, height: 1000 });
  const roll = () => {
    const scroller = { scrollLeft: 500, scrollTop: 0, parentElement: null, getBoundingClientRect: () => box(400, 1400) };
    return { scroller, el: { parentElement: scroller } as unknown as HTMLElement };
  };
  const withStyle = (f: () => void) => {
    (globalThis as unknown as { getComputedStyle: unknown }).getComputedStyle = () => ({ overflowX: 'auto', overflowY: 'auto' });
    try {
      f();
    } finally {
      delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle;
    }
  };
  it('scrolls a place under the key labels (the gutter at the left) into the open part of the roll', () => {
    withStyle(() => {
      const { scroller, el } = roll();
      scrollPointsIntoView(el, [{ x: 431, y: 500 }], 184);
      // the middle of what shows right of the labels: (584 + 1400) / 2 = 992
      expect(scroller.scrollLeft).toBe(500 + 431 - 992);
    });
  });
  it('leaves a place that shows right of the labels where it is', () => {
    withStyle(() => {
      const { scroller, el } = roll();
      scrollPointsIntoView(el, [{ x: 700, y: 500 }], 184);
      expect(scroller.scrollLeft).toBe(500);
    });
  });
});

// Review round 3: Space typed in a field of the clip window (the note properties) is a space, not Play.
describe('Space in the clip window', () => {
  it('is typed in a text field, list box or editable text; elsewhere it plays', () => {
    expect(spaceIsTyped({ tagName: 'INPUT', isContentEditable: false } as unknown as Element)).toBe(true);
    expect(spaceIsTyped({ tagName: 'TEXTAREA', isContentEditable: false } as unknown as Element)).toBe(true);
    expect(spaceIsTyped({ tagName: 'SELECT', isContentEditable: false } as unknown as Element)).toBe(true);
    expect(spaceIsTyped({ tagName: 'DIV', isContentEditable: true } as unknown as Element)).toBe(true);
    expect(spaceIsTyped({ tagName: 'DIV', isContentEditable: false } as unknown as Element)).toBe(false);
    expect(spaceIsTyped(null)).toBe(false);
  });
});

describe('the note properties, review round 3', () => {
  it('reads plain decimals only (not 0x10 or 1e1)', () => {
    expect(notePropsEdit({ start: '0x10', length: '1', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/start "0x10" is not a number/u) });
    expect(notePropsEdit({ start: '1', length: '1e1', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/length "1e1" is not a number/u) });
    expect(notePropsEdit({ start: '.5', length: '-0.5', midi: '60' }, 16)).toEqual({ error: expect.stringMatching(/length -0.5/u) });
  });
  it('Enter with nothing changed changes nothing (no edit, which would write a chord-relative part out)', () => {
    expect(notePropsChanged({ start: 0.5, length: 0.25, midi: 74 }, { start: 0.5, length: 0.25, midi: 74 })).toBe(false);
    expect(notePropsChanged({ start: 0.5, length: 0.25, midi: 74 }, { start: 0.5, length: 0.3, midi: 74 })).toBe(true);
  });
});
