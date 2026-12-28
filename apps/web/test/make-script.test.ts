// make·write's script page: a script as Final Draft's elements, kept as Fountain text. Text of any kind opens and saves
// back exactly; the editor's elements save as readable Fountain and open as the same elements; Enter, Tab, Backspace
// and the arrows follow Final Draft's rules; a used name and INT. / EXT., DAY / NIGHT are offered. The web tests run
// in node without a DOM, so typing is played through the same pure functions the page calls, and the page's markup
// is checked with renderToStaticMarkup.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { WRITE_TABS } from '../src/pages/make/programs';
import { ScriptPage } from '../src/pages/make/write/ScriptPage';
import { applyKey, ENTER_EMPTY, ENTER_NEXT, KINDS, parseScript, serializeScript, suggestions, TAB_BACK, TAB_NEXT, upperKeep, type Caret, type EditKey, type Kind, type ScriptElement } from '../src/pages/make/write/script';

const el = (kind: Kind, text: string): ScriptElement => ({ kind, text });
const plain = (els: ScriptElement[]) => els.map(({ kind, text }) => ({ kind, text }));

const SCREENPLAY = `INT. GRAN'S KITCHEN - DAY

GRAN, seventy-something, is doing a crossword. MAYA, eleven, comes in, muddy.

GRAN
Any luck?

MAYA
(quietly)
He's not in the garden.
He's not anywhere.

CUT TO:

EXT. MR PATEL'S GARDEN - NIGHT

Giant marrows in neat rows.`;

describe('reading Fountain text as elements', () => {
  it('reads a screenplay: heading, action, names, a parenthetical, dialogue, a transition', () => {
    expect(plain(parseScript(SCREENPLAY))).toEqual([
      el('scene', "INT. GRAN'S KITCHEN - DAY"),
      el('action', 'GRAN, seventy-something, is doing a crossword. MAYA, eleven, comes in, muddy.'),
      el('character', 'GRAN'),
      el('dialogue', 'Any luck?'),
      el('character', 'MAYA'),
      el('parenthetical', 'quietly'),
      el('dialogue', "He's not in the garden.\nHe's not anywhere."),
      el('transition', 'CUT TO:'),
      el('scene', "EXT. MR PATEL'S GARDEN - NIGHT"),
      el('action', 'Giant marrows in neat rows.'),
    ]);
  });

  it("reads Fountain's markers that force a kind", () => {
    expect(parseScript('.THE ATTIC\n\n!SHELDON\nmunches.\n\n@McGregor\nHello.\n\n>FADE OUT.')).toEqual([
      { kind: 'scene', text: 'THE ATTIC', forced: true },
      { kind: 'action', text: 'SHELDON\nmunches.', forced: true },
      { kind: 'character', text: 'McGregor', forced: true },
      { kind: 'dialogue', text: 'Hello.' },
      { kind: 'transition', text: 'FADE OUT.', forced: true },
    ]);
  });

  it('reads plain text from the old box as action', () => {
    expect(plain(parseScript('SCENE 1. A kitchen, early morning.\nMUM: Who left the gate open?'))).toEqual([el('action', 'SCENE 1. A kitchen, early morning.\nMUM: Who left the gate open?')]);
    expect(plain(parseScript('GRAN: Where have you been?\n\nMAYA: Looking for Sheldon.'))).toEqual([el('action', 'GRAN: Where have you been?'), el('action', 'MAYA: Looking for Sheldon.')]);
    expect(plain(parseScript(''))).toEqual([el('action', '')]);
  });

  it('keeps "..." and centred ">THE END<" as action, and a name with an extension as a name', () => {
    expect(plain(parseScript('...and then'))).toEqual([el('action', '...and then')]);
    expect(plain(parseScript('>THE END<'))).toEqual([el('action', '>THE END<')]);
    expect(plain(parseScript("MAYA (cont'd)\nStill here."))).toEqual([el('character', "MAYA (cont'd)"), el('dialogue', 'Still here.')]);
  });
});

describe('every text opens and saves back exactly', () => {
  const texts = [
    SCREENPLAY,
    '',
    '\n',
    '\n\n',
    '\n\n\n',
    'one line',
    'trailing newline\n',
    'two blank lines\n\n\nbetween',
    'three blank lines\n\n\n\nbetween',
    '  indented\n\tand tabbed  \n',
    'windows\r\nline ends\r\n\r\nMAYA\r\nhello\r\n',
    'SCENE 1. A kitchen, early morning.\nMUM: ...',
    'GRAN: Where have you been?\n\nMAYA: Looking for Sheldon.\n\n(OLLIE runs in, holding a torch.)',
    'ACT ONE\n\nScene 1\n(GRAN\'s garden. Saturday morning.)',
    'THE TORTOISE WHO VANISHED\nA play in two acts\n\nCHARACTERS\nMAYA, aged eleven.\nOLLIE, her brother.',
    'MAYA\n',
    'MAYA\nHi\n',
    'MAYA\n()\n(x) y (z)\n  (not a bracket line)',
    '.THE ATTIC\n\n!SHELDON\nmunches.\n\n@McGregor\nHello.\n\n>FADE OUT.',
    '..two dots\n\n.\n\n!\n\n@\n\n>\n\n><',
    '@\nnobody speaks',
    'int. kitchen - day\n\next. garden',
    'CUT TO:\n\nFADE TO:\nnot alone',
    'BANG!\n\nBANG!\nThe door flies open.',
    'Ünïcödé — ß straße 😀\n\nÉLODIE\nBonjour !',
    '\nleading newline',
  ];
  it.each(texts.map((t) => [JSON.stringify(t), t]))('%s', (_name, text) => {
    expect(serializeScript(parseScript(text))).toBe(text);
  });
});

describe("the editor's elements save as Fountain and open again as the same elements", () => {
  const cases: [string, ScriptElement[], string][] = [
    ['a screenplay, written plainly', parseScript(SCREENPLAY).map(({ kind, text }) => ({ kind, text })), SCREENPLAY],
    ['a heading without INT. or EXT.', [el('scene', 'THE ATTIC')], '.THE ATTIC'],
    ['an action in capitals over a line it would read as a speech', [el('action', 'BANG\nThe door opens.')], '!BANG\nThe door opens.'],
    ['an action that looks like a heading', [el('action', 'INT. is short for inside.')], '!INT. is short for inside.'],
    ['an action that looks like a transition', [el('action', 'CUT TO:')], '!CUT TO:'],
    ['a name alone', [el('scene', 'INT. HALL - DAY'), el('character', 'MAYA')], 'INT. HALL - DAY\n\n@MAYA'],
    ['a name in small letters', [el('character', 'Maya'), el('dialogue', 'Hi.')], '@Maya\nHi.'],
    ['a transition without TO:', [el('transition', 'FADE OUT.')], '>FADE OUT.'],
    ['empty elements', [el('scene', ''), el('action', ''), el('character', ''), el('transition', '')], '.\n\n\n\n@\n\n>'],
    ['an empty dialogue at the end, still being typed', [el('character', 'MAYA'), el('dialogue', '')], 'MAYA\n'],
  ];
  it.each(cases)('%s', (_name, elements, text) => {
    const saved = serializeScript(elements);
    expect(saved).toBe(text);
    expect(plain(parseScript(saved))).toEqual(plain(elements));
  });

  it('leaves out an empty dialogue that is not at the end, so the speech stays together', () => {
    expect(serializeScript([el('character', 'MAYA'), el('dialogue', ''), el('parenthetical', 'sighs'), el('dialogue', 'Fine.')])).toBe('MAYA\n(sighs)\nFine.');
  });

  it('writes a dialogue or parenthetical with no name before it as its own paragraph (it opens as action)', () => {
    const saved = serializeScript([el('parenthetical', 'quietly'), el('dialogue', 'Hello.')]);
    expect(saved).toBe('(quietly)\n\nHello.');
    expect(plain(parseScript(saved))).toEqual([el('action', '(quietly)'), el('action', 'Hello.')]);
  });
});

describe("the kind rules, as in Final Draft", () => {
  it('Enter at the end starts the kind that usually follows', () => {
    expect(ENTER_NEXT).toEqual({ scene: 'action', action: 'action', character: 'dialogue', parenthetical: 'dialogue', dialogue: 'action', transition: 'scene' });
  });
  it('Enter on an empty element changes its kind', () => {
    expect(ENTER_EMPTY.action).toBe('character');
    expect(ENTER_EMPTY.character).toBe('action');
    expect(ENTER_EMPTY.dialogue).toBe('action');
    expect(ENTER_EMPTY.parenthetical).toBe('dialogue');
    expect(ENTER_EMPTY.transition).toBe('scene');
  });
  it('Tab goes Action → Character → Transition → Scene heading → Action, Dialogue ⇄ Parenthetical; Shift+Tab goes back', () => {
    expect([TAB_NEXT.action, TAB_NEXT.character, TAB_NEXT.transition, TAB_NEXT.scene]).toEqual(['character', 'transition', 'scene', 'action']);
    expect(TAB_NEXT.dialogue).toBe('parenthetical');
    expect(TAB_NEXT.parenthetical).toBe('dialogue');
    for (const k of KINDS) expect(TAB_BACK[TAB_NEXT[k]]).toBe(k);
  });
  it('capitals keep their length, so the caret stays put', () => {
    expect(upperKeep("maya's straße")).toBe("MAYA'S STRAßE");
  });
});

/** A little editor in a test: the elements, and the caret in one of them. */
class Typist {
  index = 0;
  caret = 0;
  constructor(public elements: ScriptElement[] = [el('scene', '')]) {}
  type(text: string) {
    const e = this.elements[this.index];
    const caps = e.kind === 'scene' || e.kind === 'character' || e.kind === 'transition';
    const t = e.text.slice(0, this.caret) + (caps ? upperKeep(text) : text) + e.text.slice(this.caret);
    this.elements = this.elements.map((o, i) => (i === this.index ? { kind: o.kind, text: t } : o));
    this.caret += text.length;
    return this;
  }
  press(key: EditKey, caret: Partial<Caret> = {}) {
    const edit = applyKey(this.elements, this.index, key, { start: this.caret, end: this.caret, oneLine: true, ...caret });
    if (!edit) throw new Error(`${key} did nothing here; the browser would handle it`);
    this.elements = edit.elements;
    this.index = edit.focus.index;
    this.caret = edit.focus.caret;
    return this;
  }
  at(caret: number) {
    this.caret = caret;
    return this;
  }
}

describe('typing a script', () => {
  it('a scene, its action, a speech and a transition, with Enter only', () => {
    const t = new Typist()
      .type("int. gran's kitchen - day").press('Enter')
      .type('Gran does a crossword.').press('Enter')
      .press('Enter') // an empty action becomes a character
      .type('gran').press('Enter')
      .type('Any luck?').press('Enter')
      .press('Tab').press('Tab') // action → character → transition
      .type('cut to:').press('Enter')
      .type('ext. garden - night');
    expect(t.elements).toEqual([
      el('scene', "INT. GRAN'S KITCHEN - DAY"),
      el('action', 'Gran does a crossword.'),
      el('character', 'GRAN'),
      el('dialogue', 'Any luck?'),
      el('transition', 'CUT TO:'),
      el('scene', 'EXT. GARDEN - NIGHT'),
    ]);
    expect(serializeScript(t.elements)).toBe("INT. GRAN'S KITCHEN - DAY\n\nGran does a crossword.\n\nGRAN\nAny luck?\n\nCUT TO:\n\nEXT. GARDEN - NIGHT");
  });

  it('a parenthetical: Tab on an empty dialogue, then Enter back to dialogue', () => {
    const t = new Typist([el('character', 'MAYA')]).at(4).press('Enter').press('Tab').type('quietly').press('Enter').type('He is gone.');
    expect(t.elements).toEqual([el('character', 'MAYA'), el('parenthetical', 'quietly'), el('dialogue', 'He is gone.')]);
    expect(serializeScript(t.elements)).toBe('MAYA\n(quietly)\nHe is gone.');
  });

  it('Shift+Tab changes the kind back and keeps the text', () => {
    const t = new Typist([el('action', 'maya')]).at(4).press('Tab');
    expect(t.elements).toEqual([el('character', 'MAYA')]);
    t.press('ShiftTab');
    expect(t.elements).toEqual([el('action', 'MAYA')]);
    expect(t.caret).toBe(4);
  });

  it('Enter in the middle splits the element, the rest going into the next kind', () => {
    const t = new Typist([el('action', 'Maya runs. Ollie follows.')]).at(10).press('Enter');
    expect(t.elements).toEqual([el('action', 'Maya runs.'), el('action', ' Ollie follows.')]);
    expect([t.index, t.caret]).toEqual([1, 0]);
    const c = new Typist([el('character', 'MAYAHELLO')]).at(4).press('Enter');
    expect(c.elements).toEqual([el('character', 'MAYA'), el('dialogue', 'HELLO')]);
  });

  it('Enter at the start puts an empty element of the same kind above', () => {
    const t = new Typist([el('scene', 'INT. HALL - DAY')]).at(0).press('Enter');
    expect(t.elements).toEqual([el('scene', ''), el('scene', 'INT. HALL - DAY')]);
    expect([t.index, t.caret]).toEqual([1, 0]);
  });

  it('Enter with words selected replaces them by the split', () => {
    const t = new Typist([el('action', 'Maya XXX runs.')]).press('Enter', { start: 5, end: 9 });
    expect(t.elements).toEqual([el('action', 'Maya '), el('action', 'runs.')]);
  });

  it('Backspace at the start joins the element to the one before, in its kind', () => {
    const t = new Typist([el('character', 'MAYA'), el('dialogue', 'Hello.')]).at(0);
    t.index = 1;
    t.press('Backspace');
    expect(t.elements).toEqual([el('character', 'MAYAHELLO.')]);
    expect([t.index, t.caret]).toEqual([0, 4]);
    expect(applyKey([el('action', 'a')], 0, 'Backspace', { start: 0, end: 0, oneLine: true })).toBeUndefined();
    expect(applyKey([el('action', 'a'), el('action', 'b')], 1, 'Backspace', { start: 1, end: 1, oneLine: true })).toBeUndefined();
  });

  it('Delete at the end joins the next element to this one', () => {
    const t = new Typist([el('action', 'Maya'), el('action', ' runs.')]).at(4).press('Delete');
    expect(t.elements).toEqual([el('action', 'Maya runs.')]);
    expect(t.caret).toBe(4);
  });

  it('the arrows move between elements at their edges and are left to the browser inside', () => {
    const els = [el('action', 'First line.'), el('action', 'Second.')];
    expect(applyKey(els, 1, 'ArrowUp', { start: 3, end: 3, oneLine: true })?.focus).toEqual({ index: 0, caret: 3 });
    expect(applyKey(els, 1, 'ArrowUp', { start: 3, end: 3, oneLine: false })).toBeUndefined();
    expect(applyKey(els, 1, 'ArrowUp', { start: 0, end: 0, oneLine: false })?.focus).toEqual({ index: 0, caret: 11 });
    expect(applyKey(els, 0, 'ArrowDown', { start: 11, end: 11, oneLine: false })?.focus).toEqual({ index: 1, caret: 0 });
    expect(applyKey(els, 0, 'ArrowDown', { start: 9, end: 9, oneLine: true })?.focus).toEqual({ index: 1, caret: 7 });
    expect(applyKey(els, 1, 'ArrowLeft', { start: 0, end: 0, oneLine: true })?.focus).toEqual({ index: 0, caret: 11 });
    expect(applyKey(els, 0, 'ArrowRight', { start: 11, end: 11, oneLine: true })?.focus).toEqual({ index: 1, caret: 0 });
    expect(applyKey(els, 0, 'ArrowRight', { start: 4, end: 4, oneLine: true })).toBeUndefined();
    expect(applyKey(els, 0, 'ArrowUp', { start: 0, end: 0, oneLine: true })).toBeUndefined();
    expect(applyKey(els, 1, 'ArrowDown', { start: 7, end: 7, oneLine: true })).toBeUndefined();
  });

  it('says so when asked about an element that is not there', () => {
    expect(() => applyKey([el('action', '')], 3, 'Enter', { start: 0, end: 0, oneLine: true })).toThrow(/no element 3/u);
  });
});

describe('suggestions (SmartType)', () => {
  const script = [el('character', 'MAYA'), el('dialogue', 'Hi.'), el('character', 'MR PATEL'), el('dialogue', 'Hello.'), el('character', 'M')];
  it('offers the names already used that start with what is typed', () => {
    expect(suggestions(script, 4)).toEqual(['MAYA', 'MR PATEL']);
    expect(suggestions([...script.slice(0, 4), el('character', 'MA')], 4)).toEqual(['MAYA']);
    expect(suggestions([...script.slice(0, 4), el('character', 'MAYA')], 4)).toEqual([]);
    expect(suggestions([...script.slice(0, 4), el('character', '')], 4)).toEqual([]);
    expect(suggestions([...script.slice(0, 4), el('dialogue', 'M')], 4)).toEqual([]);
  });
  it('offers INT. and EXT., then DAY and NIGHT, in a scene heading', () => {
    expect(suggestions([el('scene', 'I')], 0)).toEqual(['INT. ']);
    expect(suggestions([el('scene', 'ext')], 0)).toEqual(['EXT. ']);
    expect(suggestions([el('scene', 'INT. KITCHEN -')], 0)).toEqual(['INT. KITCHEN - DAY', 'INT. KITCHEN - NIGHT']);
    expect(suggestions([el('scene', 'INT. KITCHEN - N')], 0)).toEqual(['INT. KITCHEN - NIGHT']);
    expect(suggestions([el('scene', 'INT. KITCHEN - DAY')], 0)).toEqual([]);
    expect(suggestions([el('scene', 'INT. KITCHEN')], 0)).toEqual([]);
  });
});

describe('the page', () => {
  const tab = WRITE_TABS.find((t) => t.id === 'scripts');
  if (!tab) throw new Error('no Scripts tab');
  const page = (text: string) =>
    renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(ScriptPage, { piece: { id: 'p1', kind: 'scripts', title: 'The Tortoise', text, updatedAt: '2026-12-28T00:00:00.000Z' }, tab, onChange: () => undefined })),
    );

  it('shows each element in its place, with the kind buttons, the keys and the help', () => {
    const html = page(SCREENPLAY);
    expect(html).toContain('class="make-paper make-paper-scripts"');
    expect(html).toContain('value="The Tortoise"');
    const kinds = [...html.matchAll(/class="script-el script-(\w+)/gu)].map((m) => m[1]);
    expect(kinds).toEqual(['scene', 'action', 'character', 'dialogue', 'character', 'parenthetical', 'dialogue', 'transition', 'scene', 'action']);
    expect(html).toContain('aria-label="Character, line 3"');
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Scene heading<\/button>/u);
    expect(html).toContain('<kbd>Enter</kbd> next line');
    expect(html).toContain('How a script is laid out');
    expect(html).toContain('href="/make/write/learn/writing-scripts/film"');
    expect(html).toContain('href="/make/write/learn/writing-scripts/the-page"');
    expect(html).toMatch(/\d+ words<\/p>/u);
  });

  it('opens a new script with an empty scene heading', () => {
    const html = page('');
    expect([...html.matchAll(/class="script-el script-(\w+)/gu)].map((m) => m[1])).toEqual(['scene']);
    expect(html).toContain('placeholder="INT. KITCHEN - DAY"');
  });
});
