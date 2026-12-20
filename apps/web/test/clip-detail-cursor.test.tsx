// The detail view's cursor (MIDI keyboard note entry, Task 6): a click without a drag on the piano roll's ruler puts a
// cursor there (snapped to the grid, Alt: exact), a drag still selects and takes the cursor away, the arrow keys move
// it by one grid step, Play starts at it, and a click in the score puts it at the note clicked.
//
// The web tests run in node without a DOM library (no jsdom, no testing library), so the cursor is tested through the
// pieces of ClipDetail that own it: the ruler's press handler (driven by fake pointer events on a stand-in window),
// the PianoRoll's markup, and the pure helpers ClipDetail's Play, arrow keys and score pick call.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { cursorArrow, cursorStep, drawnNote, groupTimeShift, leadInNotes, noteTimeShift, hyphenEnds, followScrollLeft, pitchAtY, pressDraw, fromStartShown, inLines, leadKeepsDeleteKey, melodyViewShown, PianoRoll, playRange, pressNoteArea, pressRuler, scorePick, scoreSelection, scrollLineTo } from '../src/editor/sequencer/ClipDetail';
import { eventAtOrBefore, eventsInRanges } from '../src/editor/sequencer/Score';
import { SILENT_CLIP_COLOR } from '../src/editor/sequencer/layout';
import type { BarRange } from '../src/editor/sequencer/rangeDrag';

const PX = 40;

function pointer(type: string, clientX: number, altKey = false): Event {
  return Object.assign(new Event(type), { clientX, altKey });
}

describe('the ruler: click for a cursor, drag for a selection', () => {
  const g = globalThis as unknown as { window?: EventTarget; document?: unknown };
  let saved: { window: unknown; document: unknown };
  beforeEach(() => {
    saved = { window: g.window, document: g.document };
    g.window = new EventTarget();
    g.document = { body: { style: { cursor: '' } } };
  });
  afterEach(() => {
    g.window = saved.window as EventTarget | undefined;
    g.document = saved.document;
  });

  const el = { getBoundingClientRect: () => ({ left: 100 }) } as unknown as HTMLElement;
  const press = (clientX: number) => ({ button: 0, clientX, currentTarget: el }) as never;

  function run(downX: number, moves: number[], upX: number, altKey = false) {
    const got: { sel: (BarRange | undefined)[]; cursor: (number | undefined)[] } = { sel: [], cursor: [] };
    pressRuler(press(downX), { el, pxPerBeat: PX, beats: 8, grid: 8, onSel: (r) => got.sel.push(r), onCursor: (b) => got.cursor.push(b) });
    for (const x of moves) g.window!.dispatchEvent(pointer('pointermove', x, altKey));
    g.window!.dispatchEvent(pointer('pointerup', upX, altKey));
    return got;
  }

  it('a click without a drag at beat 2.1 on grid 8 puts the cursor at 2 and clears the selection', () => {
    const x = 100 + 2.1 * PX;
    const got = run(x, [], x);
    expect(got.cursor).toEqual([2]);
    expect(got.sel).toEqual([undefined]);
  });

  it('Alt: the cursor goes exactly where clicked', () => {
    const x = 100 + 2.1 * PX;
    const got = run(x, [], x, true);
    expect(got.cursor).toHaveLength(1);
    expect(got.cursor[0]).toBeCloseTo(2.1, 9);
  });

  it('a drag still makes a selection and takes the cursor away', () => {
    const got = run(100 + 1 * PX, [100 + 3 * PX], 100 + 3 * PX);
    expect(got.sel).toEqual([{ start: 1, end: 3 }]);
    expect(got.cursor).toEqual([undefined]);
  });

  it('drums (no cursor): a click only clears the selection', () => {
    const got: (BarRange | undefined)[] = [];
    pressRuler(press(100 + 2 * PX), { el, pxPerBeat: PX, beats: 4, grid: 8, onSel: (r) => got.push(r) });
    g.window!.dispatchEvent(pointer('pointerup', 100 + 2 * PX));
    expect(got).toEqual([undefined]);
  });
});

describe('the note area: a click on empty space places the cursor', () => {
  const g = globalThis as unknown as { window?: EventTarget; document?: unknown };
  let saved: { window: unknown; document: unknown };
  beforeEach(() => {
    saved = { window: g.window, document: g.document };
    g.window = new EventTarget();
    g.document = { body: { style: { cursor: '' } } };
  });
  afterEach(() => {
    g.window = saved.window as EventTarget | undefined;
    g.document = saved.document;
  });

  const el = { getBoundingClientRect: () => ({ left: 100 }) } as unknown as HTMLElement;
  // The pressed element: a note carries data-note, empty space does not.
  const target = (onNote: boolean) => ({ closest: (q: string) => (onNote && q.includes('[data-note]') ? {} : null) });
  function run(onNote: boolean, downX: number, upX: number, altKey = false) {
    const got: { sel: (BarRange | undefined)[]; cursor: (number | undefined)[] } = { sel: [], cursor: [] };
    pressNoteArea({ button: 0, clientX: downX, target: target(onNote), currentTarget: el } as never, {
      el,
      pxPerBeat: PX,
      beats: 8,
      grid: 8,
      onSel: (r) => got.sel.push(r),
      onCursor: (b) => got.cursor.push(b),
    });
    g.window!.dispatchEvent(pointer('pointerup', upX, altKey));
    return got;
  }

  it('a click on empty space at beat 2.1 on grid 8 puts the cursor at 2 and clears the selection', () => {
    const x = 100 + 2.1 * PX;
    expect(run(false, x, x)).toEqual({ sel: [undefined], cursor: [2] });
    expect(run(false, x, x, true).cursor[0]).toBeCloseTo(2.1, 9);
  });

  it('a click on a note does not move the cursor', () => {
    const x = 100 + 2.1 * PX;
    expect(run(true, x, x)).toEqual({ sel: [], cursor: [] });
  });

  it('a cancelled touch places nothing and leaves no listener behind', () => {
    const got: (number | undefined)[] = [];
    const x = 100 + 2 * PX;
    pressNoteArea({ button: 0, clientX: x, target: target(false), currentTarget: el } as never, { el, pxPerBeat: PX, beats: 8, grid: 8, onSel: () => {}, onCursor: (b) => got.push(b) });
    g.window!.dispatchEvent(pointer('pointercancel', x));
    g.window!.dispatchEvent(pointer('pointerup', x));
    expect(got).toEqual([]);
  });

  it('a drag across empty space selects (owner 2026-12-12), clearing the cursor, and does not place it', () => {
    const got: { sel: (BarRange | undefined)[]; cursor: (number | undefined)[] } = { sel: [], cursor: [] };
    pressNoteArea({ button: 0, clientX: 100 + 1 * PX, target: target(false), currentTarget: el } as never, { el, pxPerBeat: PX, beats: 8, grid: 8, onSel: (r) => got.sel.push(r), onCursor: (b) => got.cursor.push(b) });
    g.window!.dispatchEvent(pointer('pointermove', 100 + 3 * PX));
    g.window!.dispatchEvent(pointer('pointerup', 100 + 3 * PX));
    expect(got).toEqual({ sel: [{ start: 1, end: 3 }], cursor: [undefined] });
  });
});

describe('the cursor in the piano roll', () => {
  const roll = (cursor: number | undefined) =>
    renderToStaticMarkup(
      createElement(PianoRoll, {
        notes: [{ pitch: 60, start: 0, length: 1, kind: 'note' as const }],
        beats: 8,
        timeSignature: '4/4' as const,
        grid: 8,
        pxPerBeat: PX,
        color: '#fff',
        head: undefined,
        keyH: 12,
        sel: undefined,
        onSel: () => {},
        looping: false,
        ...(cursor === undefined ? {} : { cursor }),
        onCursor: () => {},
      }),
    );

  it('is a line at the cursor beat', () => {
    const html = roll(2);
    const m = /<span[^>]*data-testid="note-cursor"[^>]*>/u.exec(html);
    expect(m).not.toBeNull();
    expect(m![0]).toContain(`left:${2 * PX}px`);
  });

  it('is not drawn without a cursor', () => {
    expect(roll(undefined)).not.toContain('note-cursor');
  });
});

describe('moving the cursor and playing from it', () => {
  it('Right moves the cursor one grid step, Left one back, within the section', () => {
    expect(cursorStep(2, 1, 8, 8)).toBe(2.5);
    expect(cursorStep(2, -1, 16, 8)).toBe(1.75);
    expect(cursorStep(8, 1, 4, 8)).toBe(8);
    expect(cursorStep(0, -1, 4, 8)).toBe(0);
  });

  it('Play with a cursor plays from it to the pattern end; a selection plays itself; else the whole pattern', () => {
    expect(playRange(undefined, 3, 16)).toEqual([3, 16]);
    expect(playRange({ start: 1, end: 2 }, undefined, 16)).toEqual([1, 2]);
    expect(playRange(undefined, undefined, 16)).toEqual([0, 16]);
  });

  it('From start is offered when Play would not start at the first beat, and not while playing or recording (owner 2026-12-11)', () => {
    const base = { playing: false, recording: false, sel: undefined, cursor: undefined };
    expect(fromStartShown(base)).toBe(false);
    expect(fromStartShown({ ...base, cursor: 0 })).toBe(false);
    expect(fromStartShown({ ...base, cursor: 4 })).toBe(true);
    expect(fromStartShown({ ...base, sel: { start: 4, end: 8 } })).toBe(true);
    expect(fromStartShown({ ...base, cursor: 4, playing: true })).toBe(false);
    expect(fromStartShown({ ...base, cursor: 4, recording: true })).toBe(false);
  });

  it('a cursor at the section end plays from the start', () => {
    expect(playRange(undefined, 16, 16)).toEqual([0, 16]);
  });

  it('Left and Right move the cursor only outside fields, menus and Learn', () => {
    const el = (tagName: string, inWidget = false) => ({ tagName, isContentEditable: false, closest: () => (inWidget ? {} : null) }) as unknown as Element;
    const st = { cursor: 2, learn: false, menuOpen: false };
    expect(cursorArrow('ArrowRight', el('DIV'), st)).toBe(1);
    expect(cursorArrow('ArrowLeft', null, st)).toBe(-1);
    expect(cursorArrow('ArrowUp', el('DIV'), st)).toBeUndefined();
    expect(cursorArrow('ArrowRight', el('DIV'), { ...st, cursor: undefined })).toBeUndefined();
    expect(cursorArrow('ArrowRight', el('DIV'), { ...st, learn: true })).toBeUndefined();
    expect(cursorArrow('ArrowRight', el('DIV'), { ...st, menuOpen: true })).toBeUndefined();
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) expect(cursorArrow('ArrowRight', el(tag), st)).toBeUndefined();
    // A menu item, a radio group or a menu button.
    expect(cursorArrow('ArrowRight', el('DIV', true), st)).toBeUndefined();
  });
});

describe('a pick in the score', () => {
  it('sets the cursor on a track without words', () => {
    const cursor: number[] = [];
    scorePick((b) => cursor.push(b), undefined)(3);
    expect(cursor).toEqual([3]);
  });

  it('on the lead, opens the word and sets the cursor as well', () => {
    const cursor: number[] = [];
    const opened: number[] = [];
    scorePick((b) => cursor.push(b), (b) => opened.push(b))(3);
    expect(cursor).toEqual([3]);
    expect(opened).toEqual([3]);
  });
});

describe('the score cursor', () => {
  const evs = [{ milliseconds: 0 }, { milliseconds: 500 }, { milliseconds: 1500 }];

  it('sits at the note or rest starting at the cursor', () => {
    expect(eventAtOrBefore(evs, 500)).toBe(1);
  });

  it('else at the nearest one before it', () => {
    expect(eventAtOrBefore(evs, 1499.9)).toBe(1);
    expect(eventAtOrBefore(evs, 9000)).toBe(2);
    expect(eventAtOrBefore(evs, -1)).toBe(-1);
  });
});

describe('Backspace and Delete in the lead\'s detail view stay in the view (review 2026-12-11)', () => {
  const el = (tagName: string) => ({ tagName, isContentEditable: false, closest: () => null }) as unknown as Element;
  it('on the lead they never reach the page (which would ask to delete the Vocal track)', () => {
    expect(leadKeepsDeleteKey('Backspace', el('DIV'), { leadOn: true })).toBe(true);
    expect(leadKeepsDeleteKey('Delete', null, { leadOn: true })).toBe(true);
  });
  it('another key, another track, or typing in the word box is left alone', () => {
    expect(leadKeepsDeleteKey('KeyA', el('DIV'), { leadOn: true })).toBe(false);
    expect(leadKeepsDeleteKey('Backspace', el('DIV'), { leadOn: false })).toBe(false);
    expect(leadKeepsDeleteKey('Backspace', el('INPUT'), { leadOn: true })).toBe(false);
  });
});

describe('the lead shows what keys and takes edit (review M3)', () => {
  it('As sung shows the written melody while notes are entered or a take is recorded (they go into the written melody)', () => {
    expect(melodyViewShown('sung', { entering: true })).toBe('written');
    expect(melodyViewShown('sung', { entering: false })).toBe('sung');
    expect(melodyViewShown('written', { entering: true })).toBe('written');
  });
});

describe('line takes: lines changed since they were sung are grey (docs/superpowers/specs/2026-12-11-line-takes-design.md)', () => {
  const notes = [
    { pitch: 60, start: 0, length: 1, kind: 'note' as const, label: 'hel-' },
    { pitch: 62, start: 1, length: 1, kind: 'note' as const, label: 'lo' },
    { pitch: 64, start: 4, length: 1, kind: 'note' as const, label: 'good' },
    { pitch: 65, start: 5, length: 1, kind: 'note' as const, label: 'bye' },
  ];
  const roll = (extra: Record<string, unknown>) =>
    renderToStaticMarkup(
      createElement(PianoRoll, { notes, beats: 8, timeSignature: '4/4' as const, grid: 8, pxPerBeat: PX, color: '#123456', head: undefined, keyH: 12, sel: undefined, onSel: () => {}, looping: false, ...extra }),
    );
  const noteTags = (html: string) => [...html.matchAll(/<span[^>]*data-note="(\d+)"[^>]*>/gu)].map((m) => m[0]);

  it('the piano roll draws the notes of a stale line in the clip grey, the others in the track colour', () => {
    const tags = noteTags(roll({ greyRanges: [{ startBeat: 4, endBeat: 6 }] }));
    expect(tags).toHaveLength(4);
    expect(tags.map((t) => t.includes('data-stale'))).toEqual([false, false, true, true]);
    expect(tags[2]).toContain(`background:${SILENT_CLIP_COLOR}`);
    expect(tags[0]).toContain('background:#123456');
  });

  it('without stale lines nothing is grey', () => {
    expect(roll({}).includes('data-stale')).toBe(false);
    expect(roll({ greyRanges: [] }).includes('data-stale')).toBe(false);
  });

  it('a note is in a line from its first note to its last note\'s end (end excluded)', () => {
    const lines = [{ startBeat: 4, endBeat: 6 }];
    expect([3.99, 4, 5.5, 6].map((b) => inLines(b, lines))).toEqual([false, true, true, false]);
  });

  it('the score greys the notes (and their words) whose timing falls in a stale line', () => {
    // 120 bpm: a beat is 500 ms
    const evs = [0, 500, 2000, 2500, 3000].map((milliseconds) => ({ milliseconds }));
    expect(eventsInRanges(evs, [{ startBeat: 4, endBeat: 6 }], 120).map((e) => e.milliseconds)).toEqual([2000, 2500]);
    expect(eventsInRanges(evs, [], 120)).toEqual([]);
  });
});

describe('a Shift+click in the score', () => {
  const notes = [
    { start: 0, length: 0.5 },
    { start: 0.5, length: 0.5 },
    { start: 1, length: 1 },
    { start: 2, length: 0.5 },
  ];

  it('selects from the cursor to the end of the note clicked', () => {
    expect(scoreSelection(notes, 0.5, 1)).toEqual({ start: 0.5, end: 2 });
  });

  it('selects backwards from the cursor to the note clicked, the note at the cursor included', () => {
    expect(scoreSelection(notes, 2, 0)).toEqual({ start: 0, end: 2.5 });
  });

  it('from a cursor between notes, to the end of the last note started by then', () => {
    expect(scoreSelection(notes, 0.25, 1.5)).toEqual({ start: 0.25, end: 2 });
  });
});

describe('a released note drag is held until the edit is in (owner 2026-12-13: it snapped back first)', () => {
  it('held while the edit runs; gone when the notes change or the edit ends', async () => {
    const { heldDragDone } = await import('../src/editor/sequencer/ClipDetail');
    expect(heldDragDone('a', 'a', false, true)).toBe(false);
    expect(heldDragDone('a', 'a', true, true)).toBe(false);
    expect(heldDragDone('a', 'b', true, true)).toBe(true);
    expect(heldDragDone('a', 'a', true, false)).toBe(true);
  });
});

describe('selecting on the ruler and among the notes is the same (owner 2026-12-13)', () => {
  const g = globalThis as unknown as { window?: EventTarget; document?: unknown };
  let saved: { window: unknown; document: unknown };
  beforeEach(() => {
    saved = { window: g.window, document: g.document };
    g.window = new EventTarget();
    g.document = { body: { style: { cursor: '' } } };
  });
  afterEach(() => {
    g.window = saved.window as EventTarget | undefined;
    g.document = saved.document;
  });
  const el = { getBoundingClientRect: () => ({ left: 100 }) } as unknown as HTMLElement;
  const empty = { closest: () => null };
  const gesture = (press: typeof pressRuler, downX: number, moves: number[], upX: number, altKey = false) => {
    const got: { sel: (BarRange | undefined)[]; cursor: (number | undefined)[] } = { sel: [], cursor: [] };
    press({ button: 0, clientX: downX, target: empty, currentTarget: el } as never, { el, pxPerBeat: PX, beats: 8, grid: 8, onSel: (r) => got.sel.push(r), onCursor: (b) => got.cursor.push(b) });
    for (const x of moves) g.window!.dispatchEvent(pointer('pointermove', x, altKey));
    g.window!.dispatchEvent(pointer('pointerup', upX, altKey));
    return got;
  };
  const at = (beat: number) => 100 + beat * PX;
  it.each([
    ['a click', at(2.1), [], at(2.1), false],
    ['a click off the grid (Alt)', at(2.1), [], at(2.1), true],
    ['a drag forwards', at(1), [at(1.5), at(3.2)], at(3.2), false],
    ['a drag backwards', at(5), [at(4), at(2.6)], at(2.6), false],
    ['a drag off the grid (Alt)', at(1.1), [at(3.3)], at(3.3), true],
    ['a wobble under the threshold', at(2), [at(2) + 2], at(2) + 2, false],
  ] as const)('%s gives the same selection and cursor', (_name, down, moves, up, alt) => {
    expect(gesture(pressNoteArea as typeof pressRuler, down, [...moves], up, alt)).toEqual(gesture(pressRuler, down, [...moves], up, alt));
  });
});

describe('Follow playhead in the clip window (owner 2026-12-13)', () => {
  it('the piano roll turns the page only when the playhead leaves the view, as the track view does', () => {
    // 184 px of key labels, a 1000 px view scrolled to 0: in view from 184 to 920.
    expect(followScrollLeft(500, 0, 1000, 184)).toBeUndefined();
    expect(followScrollLeft(950, 0, 1000, 184)).toBe(950 - 184 - 120);
    expect(followScrollLeft(300, 400, 1000, 184)).toBe(0);
  });
  it('the score scrolls to the playing line only when it is out of view, putting it a third down', () => {
    const box = { top: 100, bottom: 500, height: 400 };
    expect(scrollLineTo(box, { top: 200, bottom: 260 })).toBeUndefined();
    expect(scrollLineTo(box, { top: 520, bottom: 580 })).toBeCloseTo(520 - 100 - 400 / 3, 9);
    expect(scrollLineTo(box, { top: 40, bottom: 90 })).toBeCloseTo(40 - 100 - 400 / 3, 9);
  });
});

describe('drawing a note on empty space, as in Reaper (owner 2026-12-13)', () => {
  it('from the grid cell pressed to the grid line nearest the pointer, at least one step, within the section', () => {
    // grid 8: an eighth note (0.5 beat) a step
    expect(drawnNote(2.3, 3.6, 8, false, 8)).toEqual({ start: 2, length: 1.5 });
    expect(drawnNote(2.3, 2.3, 8, false, 8)).toEqual({ start: 2, length: 0.5 });
    expect(drawnNote(2.3, 1, 8, false, 8)).toEqual({ start: 2, length: 0.5 });
    expect(drawnNote(7.8, 12, 8, false, 8)).toEqual({ start: 7.5, length: 0.5 });
    expect(drawnNote(8, 9, 8, false, 8)).toBeUndefined();
    const exact = drawnNote(2.3, 3.6, 8, true, 8)!;
    expect(exact.start).toBeCloseTo(2.3, 9);
    expect(exact.length).toBeCloseTo(1.3, 9);
  });
  it('the key row under the pointer', () => {
    expect(pitchAtY(0, 72, 10)).toBe(72);
    expect(pitchAtY(9.9, 72, 10)).toBe(72);
    expect(pitchAtY(25, 72, 10)).toBe(70);
  });

  describe('the press', () => {
    const g = globalThis as unknown as { window?: EventTarget };
    let saved: unknown;
    beforeEach(() => {
      saved = g.window;
      g.window = new EventTarget();
    });
    afterEach(() => {
      g.window = saved as EventTarget | undefined;
    });
    const el = { getBoundingClientRect: () => ({ left: 100, top: 50 }) } as unknown as HTMLElement;
    const press = (downX: number, moves: number[], upX: number) => {
      const got: { draft: unknown[]; drawn: unknown[]; click: number[] } = { draft: [], drawn: [], click: [] };
      pressDraw({ button: 0, clientX: downX, clientY: 50 + 25 } as never, {
        el,
        pxPerBeat: PX,
        beats: 8,
        grid: 8,
        high: 72,
        rowH: 10,
        onDraft: (n) => got.draft.push(n),
        onDraw: (n) => got.drawn.push(n),
        onClick: (b) => got.click.push(b),
      });
      for (const x of moves) g.window!.dispatchEvent(pointer('pointermove', x));
      g.window!.dispatchEvent(pointer('pointerup', upX));
      return got;
    };
    it('a drag draws the note at the pressed row', () => {
      const got = press(100 + 1 * PX, [100 + 2 * PX], 100 + 2 * PX);
      expect(got.drawn).toEqual([{ start: 1, length: 1, pitch: 70 }]);
      expect(got.click).toEqual([]);
    });
    it('a click draws nothing: it is a click (the cursor)', () => {
      const got = press(100 + 1 * PX, [], 100 + 1 * PX);
      expect(got.drawn).toEqual([]);
      expect(got.click).toHaveLength(1);
    });
  });
});

describe('a "-" typed at the end of a word box ends the syllable and moves on (owner 2026-12-13)', () => {
  it('"Of" + "-" at the end, "-" over the whole (selected) word, not inside the text', () => {
    expect(hyphenEnds('Of', 2, 2)).toBe('Of-');
    expect(hyphenEnds('Top', 0, 3)).toBe('-');
    expect(hyphenEnds('', 0, 0)).toBe('-');
    expect(hyphenEnds('Office', 2, 2)).toBeUndefined();
  });
});

describe('the upbeat bar before a section (owner 2026-12-13)', () => {
  const clips = [
    { notes: [{ pitch: 60, start: 26, length: 1, kind: 'note' as const, label: "We'd" }, { pitch: 62, start: 29, length: 5, kind: 'note' as const, label: 'Fun' }] },
    { notes: [{ pitch: 64, start: 32, length: 1, kind: 'note' as const, label: 'If' }] },
  ];
  it("the bar before the section's notes, from that bar's start, cut at the section", () => {
    expect(leadInNotes(clips, 32, 4)).toEqual([{ pitch: 62, start: 1, length: 3, kind: 'note', label: 'Fun' }]);
  });
  it('none at the song start', () => {
    expect(leadInNotes(clips, 0, 4)).toBeUndefined();
  });
  it('the piano roll draws them greyed before the section', () => {
    const html = renderToStaticMarkup(
      createElement(PianoRoll, { notes: [{ pitch: 64, start: 0, length: 1, kind: 'note' as const }], leadIn: leadInNotes(clips, 32, 4), beats: 8, timeSignature: '4/4' as const, grid: 8, pxPerBeat: PX, color: '#fff', head: undefined, keyH: 12, sel: undefined, onSel: () => {}, looping: false }),
    );
    expect(html).toContain('data-testid="lead-in"');
    expect([...html.matchAll(/data-lead-in-note/gu)]).toHaveLength(1);
  });
});

describe("the lead's own pickup in the bar before the section (owner 2026-12-13)", () => {
  const notes = [{ start: 0, length: 1 }, { start: 1, length: 2 }];
  it('the first note may be dragged back into that bar, not further', () => {
    expect(noteTimeShift(notes, 0, -1, 'move', 0.5, 16)).toBe(0);
    expect(noteTimeShift(notes, 0, -1, 'move', 0.5, 16, 4)).toBe(-1);
    expect(noteTimeShift(notes, 0, -9, 'move', 0.5, 16, 4)).toBe(-4);
    expect(groupTimeShift(notes, 0, 1, -2, 0.5, 16, 4)).toBe(-2);
  });
  it('a note may be drawn there', () => {
    expect(drawnNote(-1.2, -0.4, 4, false, 16)).toEqual({ start: 0, length: 1 });
    expect(drawnNote(-1.2, -0.4, 4, false, 16, 4)).toEqual({ start: -2, length: 2 });
  });
  it('the roll shows a press area over that bar for the lead', () => {
    const html = renderToStaticMarkup(
      createElement(PianoRoll, { notes: [{ pitch: 64, start: -1, length: 1, kind: 'note' as const }], leadIn: [], pickups: true, beats: 8, timeSignature: '4/4' as const, grid: 8, pxPerBeat: PX, color: '#fff', head: undefined, keyH: 12, sel: undefined, onSel: () => {}, looping: false }),
    );
    expect(html).toContain('data-testid="pickup-area"');
  });
});
