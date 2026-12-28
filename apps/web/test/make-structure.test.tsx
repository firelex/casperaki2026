// make·words's structure buttons: a book's chapters (found in the text, New chapter, the chapter list, numbering them
// again, checking one chapter), a script's scenes (New scene, the scene list) and a poem's stanzas and syllables (New
// stanza, the count beside each line). The web tests run in node without a DOM, so the text changes are tested as the
// pure functions the pages call, and the pages' markup with renderToStaticMarkup.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { WRITE_TABS } from '../src/pages/make/programs';
import { chapterAt, chapterName, findChapters, inOrder, newChapter, renumber } from '../src/pages/make/write/chapters';
import { IDLE, TOO_LONG, type CheckState } from '../src/pages/make/write/check';
import { PoemView } from '../src/pages/make/write/PoemPage';
import { ProseView } from '../src/pages/make/write/ProsePage';
import { applyKey, newScene, parseScript, sceneAt, scenes, serializeScript, type ScriptElement } from '../src/pages/make/write/script';
import { ScriptPage } from '../src/pages/make/write/ScriptPage';
import { fetchSyllables, newStanza, type SyllableCounts } from '../src/pages/make/write/stanzas';
import type { Piece } from '../src/pages/make/writings';

const tab = (id: string) => {
  const t = WRITE_TABS.find((w) => w.id === id);
  if (!t) throw new Error(`no ${id} tab`);
  return t;
};
const piece = (kind: string, text: string): Piece => ({ id: 'p1', kind, title: 'Mine', text, updatedAt: '2026-12-28T10:00:00Z' }) as Piece;
const noop = () => undefined;
const plainText = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// ---- Books ----

const BOOK = `Chapter 1: The Storm

The wind howled all night.

Chapter 2

Morning came. Chapter 3 was a word in a sentence here.
Chapter 9: Not after a blank line

Chapter 3: Into the Woods
They walked.`;

describe('finding chapters', () => {
  it('finds headings with and without titles, at the start of the text or after a blank line', () => {
    const chapters = findChapters(BOOK);
    expect(chapters.map(({ number, title }) => ({ number, title }))).toEqual([
      { number: 1, title: 'The Storm' },
      { number: 2, title: '' },
      { number: 3, title: 'Into the Woods' },
    ]);
    expect(chapters[0].start).toBe(0);
    expect(BOOK.slice(chapters[1].start).startsWith('Chapter 2\n')).toBe(true);
    expect(chapters[0].end).toBe(chapters[1].start);
    expect(chapters[2].end).toBe(BOOK.length);
    expect(BOOK.slice(chapters[2].start, chapters[2].end)).toBe('Chapter 3: Into the Woods\nThey walked.');
  });

  it('does not take a heading inside a sentence, nor one not at a line start, nor right under a line of text', () => {
    expect(findChapters('It was Chapter 1 of her life.')).toEqual([]);
    expect(findChapters('Chapter 1 was the best.')).toEqual([]);
    expect(findChapters('Hello.\n\nAnd so Chapter 2')).toEqual([]);
    expect(findChapters('Hello.\nChapter 2')).toEqual([]);
    expect(findChapters('Hello.\n\nChapter 2').map((c) => c.number)).toEqual([2]);
    expect(findChapters('\n\n  chapter 4 :  Late  ').map(({ number, title }) => ({ number, title }))).toEqual([{ number: 4, title: 'Late' }]);
  });

  it('tells which chapter the caret is in, and names them for the list', () => {
    const chapters = findChapters(BOOK);
    expect(chapterAt(chapters, 0)).toBe(0);
    expect(chapterAt(chapters, BOOK.indexOf('Morning'))).toBe(1);
    expect(chapterAt(chapters, BOOK.length)).toBe(2);
    expect(chapterAt(findChapters('Before.\n\nChapter 1'), 2)).toBe(-1);
    expect(chapters.map(chapterName)).toEqual(['Chapter 1: The Storm', 'Chapter 2', 'Chapter 3: Into the Woods']);
  });

  it('sees chapters out of order, and numbers them again, keeping their titles and the text', () => {
    const shuffled = 'Chapter 1: Start\n\nOne.\n\nChapter 3: Middle\n\nTwo.\n\nChapter 2\n\nThree.';
    expect(inOrder(findChapters(shuffled))).toBe(false);
    expect(inOrder(findChapters(BOOK))).toBe(true);
    const fixed = renumber(shuffled);
    expect(fixed).toBe('Chapter 1: Start\n\nOne.\n\nChapter 2: Middle\n\nTwo.\n\nChapter 3\n\nThree.');
    expect(inOrder(findChapters(fixed))).toBe(true);
    expect(renumber('Chapter 10\n\nA.\n\nChapter 12: B\n\nB.')).toBe('Chapter 1\n\nA.\n\nChapter 2: B\n\nB.');
    expect(renumber('No chapters here.')).toBe('No chapters here.');
  });
});

describe('New chapter', () => {
  it('adds the next heading at the end, with the caret on the line under it', () => {
    const one = newChapter('Chapter 1: The Storm\n\nThe wind howled.');
    expect(one.text).toBe('Chapter 1: The Storm\n\nThe wind howled.\n\nChapter 2\n');
    expect(one.caret).toBe(one.text.length);
    expect(findChapters(one.text).map((c) => c.number)).toEqual([1, 2]);
    // Blank lines at the end do not pile up.
    expect(newChapter('Chapter 1\n\nText.\n\n\n  \n').text).toBe('Chapter 1\n\nText.\n\nChapter 2\n');
  });

  it('takes one more than the highest number, when they are out of order', () => {
    expect(newChapter('Chapter 1\n\nA.\n\nChapter 5\n\nB.\n\nChapter 2\n\nC.').text.endsWith('\n\nChapter 6\n')).toBe(true);
  });

  it('starts an empty book at Chapter 1, and makes what is written so far chapter 1', () => {
    expect(newChapter('')).toEqual({ text: 'Chapter 1\n', caret: 10 });
    expect(newChapter('  \n')).toEqual({ text: 'Chapter 1\n', caret: 10 });
    const both = newChapter('Once upon a time.');
    expect(both.text).toBe('Chapter 1\n\nOnce upon a time.\n\nChapter 2\n');
    expect(both.caret).toBe(both.text.length);
  });
});

describe('the book page', () => {
  const view = (text: string, o: { id?: string; state?: CheckState; caret?: number } = {}) =>
    renderToStaticMarkup(
      createElement(ProseView, {
        piece: piece(o.id ?? 'books', text),
        tab: tab(o.id ?? 'books'),
        state: o.state ?? IDLE,
        caret: o.caret ?? 0,
        onTitle: noop,
        onText: noop,
        onScroll: noop,
        onCheck: noop,
        onCaret: noop,
        onNewChapter: noop,
        onGoToChapter: noop,
        onRenumber: noop,
        onCheckChapter: noop,
        onShow: noop,
        onFix: noop,
        onDismiss: noop,
        onClose: noop,
      }),
    );

  it('has New chapter and a list of the chapters, showing the one the caret is in', () => {
    const html = view(BOOK, { caret: BOOK.indexOf('Morning') });
    expect(html).toContain('>New chapter</button>');
    expect(html).toContain('aria-label="Go to a chapter"');
    expect(plainText(html)).toContain('Chapter 1: The Storm Chapter 2 Chapter 3: Into the Woods');
    expect(html).toMatch(/<option value="1" selected="">Chapter 2<\/option>/u);
    expect(html).not.toContain('Number the chapters again');
  });

  it('has no list before the first chapter, and offers to number the chapters again when they are out of order', () => {
    expect(view('Just a start.')).not.toContain('Go to a chapter');
    expect(view('Chapter 2\n\nA.\n\nChapter 1\n\nB.')).toContain('Number the chapters again');
  });

  it('offers to check only the chapter the caret is in when the book is too long', () => {
    const tooLong: CheckState = { phase: 'error', message: TOO_LONG };
    expect(view(BOOK, { state: tooLong, caret: BOOK.length })).toContain('Check only Chapter 3: Into the Woods');
    expect(view('Before.\n\nChapter 1', { state: tooLong, caret: 0 })).not.toContain('Check only');
    expect(view(BOOK, { caret: BOOK.length })).not.toContain('Check only');
  });

  it('leaves a story without chapter buttons', () => {
    const html = view(BOOK, { id: 'stories' });
    expect(html).not.toContain('New chapter');
    expect(html).not.toContain('Go to a chapter');
  });
});

// ---- Scripts ----

const el = (kind: ScriptElement['kind'], text: string): ScriptElement => ({ kind, text });

describe('scenes', () => {
  const SCRIPT = [el('scene', 'INT. KITCHEN - DAY'), el('action', 'Gran knits.'), el('character', 'GRAN'), el('dialogue', 'Hello.'), el('transition', 'CUT TO:'), el('scene', ''), el('action', 'Rain.')];

  it('lists the scene headings, numbered, and tells which scene an element is in', () => {
    expect(scenes(SCRIPT)).toEqual([
      { index: 0, number: 1, text: 'INT. KITCHEN - DAY' },
      { index: 5, number: 2, text: '' },
    ]);
    expect(sceneAt(SCRIPT, 3)).toBe(0);
    expect(sceneAt(SCRIPT, 6)).toBe(1);
    expect(sceneAt([el('action', 'Before any scene.'), el('scene', 'EXT. PARK - DAY')], 0)).toBe(-1);
  });

  it('New scene adds an empty scene heading at the end, with the caret in it', () => {
    const edit = newScene(SCRIPT);
    expect(edit.elements).toEqual([...SCRIPT, el('scene', '')]);
    expect(edit.focus).toEqual({ index: SCRIPT.length, caret: 0 });
    // It saves as Fountain and opens again as a scene heading.
    const text = serializeScript([...edit.elements.slice(0, -1), el('scene', 'EXT. PARK - NIGHT')]);
    expect(parseScript(text).at(-1)).toEqual(el('scene', 'EXT. PARK - NIGHT'));
  });

  it('New scene turns an empty last line into the heading, but not the empty dialogue of a speech', () => {
    expect(newScene([el('scene', 'INT. HALL - DAY'), el('action', '')])).toEqual({ elements: [el('scene', 'INT. HALL - DAY'), el('scene', '')], focus: { index: 1, caret: 0 } });
    expect(newScene([el('character', 'GRAN'), el('dialogue', '')]).elements).toEqual([el('character', 'GRAN'), el('dialogue', ''), el('scene', '')]);
  });

  it('the page has New scene and the list of scenes', () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(ScriptPage, { piece: piece('scripts', 'INT. KITCHEN - DAY\n\nGran knits.\n\nEXT. GARDEN - NIGHT\n\nRain.'), tab: tab('scripts'), onChange: noop })),
    );
    expect(html).toContain('>New scene</button>');
    expect(html).toContain('aria-label="Go to a scene"');
    expect(html).toMatch(/<option value="0" selected="">1\. INT\. KITCHEN - DAY<\/option>/u);
    expect(html).toContain('<option value="1">2. EXT. GARDEN - NIGHT</option>');
  });
});

// ---- Poems ----

describe('New stanza', () => {
  it('adds a blank line at the end, with the caret on the line under it', () => {
    expect(newStanza('The sea is grey,\nthe sky is too.')).toEqual({ text: 'The sea is grey,\nthe sky is too.\n\n', caret: 34 });
    expect(newStanza('One line.\n\n\n')).toEqual({ text: 'One line.\n\n', caret: 11 });
    expect(newStanza('')).toEqual({ text: '', caret: 0 });
  });
});

describe('syllables', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('asks the brain for each line with words, once each, and keeps the counts by line', async () => {
    const fetch = vi.fn(async () => json({ lines: [{ syllables: 5, unknown: [] }, { syllables: 2, unknown: ['zorblax'] }] }));
    const counts = await fetchSyllables('An old silent pond\n\nthe zorblax sat\nAn old silent pond', fetch as unknown as typeof globalThis.fetch);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]).toEqual(['/api/make/syllables', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lines: ['An old silent pond', 'the zorblax sat'] }) }]);
    if (!('lines' in counts)) throw new Error('no counts');
    expect(counts.lines.get('An old silent pond')).toEqual({ syllables: 5, unknown: [] });
    expect(counts.lines.get('the zorblax sat')).toEqual({ syllables: 2, unknown: ['zorblax'] });
  });

  it('says so when the brain cannot count', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('offline');
    });
    vi.spyOn(console, 'error').mockImplementation(noop);
    expect(await fetchSyllables('a line', down as unknown as typeof globalThis.fetch)).toEqual({ error: 'The syllables could not be counted just now.' });
    const tooLong = vi.fn(async () => json({ error: 'This poem is too long to count its syllables.' }, 400));
    expect(await fetchSyllables('a line', tooLong as unknown as typeof globalThis.fetch)).toEqual({ error: 'This poem is too long to count its syllables.' });
  });

  const view = (text: string, counts: SyllableCounts | null) =>
    renderToStaticMarkup(
      createElement(PoemView, {
        piece: piece('poems', text),
        tab: tab('poems'),
        state: { phase: 'idle' },
        scheme: null,
        counts,
        onTitle: noop,
        onText: noop,
        onSelect: noop,
        onRhymes: noop,
        onCopy: noop,
        onClose: noop,
        onScroll: noop,
        onNewStanza: noop,
      }),
    );

  it('shows the count beside each counted line, with +? for a word it does not know', () => {
    const counts: SyllableCounts = { lines: new Map([['An old silent pond', { syllables: 5, unknown: [] }], ['the zorblax sat', { syllables: 2, unknown: ['zorblax'] }]]) };
    const html = view('An old silent pond\n\nthe zorblax sat\na line typed since', counts);
    expect(html).toContain('>New stanza</button>');
    const marks = [...html.matchAll(/class="poem-count[^"]*">([^<]+)</gu)].map((m) => m[1]);
    expect(marks).toEqual(['5', '2+?']);
    expect(html).toContain('+? means a word I don’t know (“zorblax”)');
  });

  it('shows no counts while they are being counted, and the message when they could not be', () => {
    expect(view('An old silent pond', null)).not.toContain('poem-count');
    expect(view('An old silent pond', { error: 'Sign in to count syllables.' })).toContain('Sign in to count syllables.');
  });
});

describe('the scene description', () => {
  it('is what the Action kind is called on screen, and the first Enter after a scene heading lands on one, showing its example', () => {
    const first = applyKey([el('scene', 'INT. KITCHEN - DAY')], 0, 'Enter', { start: 18, end: 18, oneLine: true });
    if (!first) throw new Error('Enter did nothing');
    expect(first.elements[1]).toEqual(el('action', ''));
    expect(first.focus).toEqual({ index: 1, caret: 0 });
    // Kept as Fountain action, as before.
    expect(serializeScript([el('scene', 'INT. KITCHEN - DAY'), el('action', 'Rain.')])).toBe('INT. KITCHEN - DAY\n\nRain.');
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ScriptPage, { piece: piece('scripts', 'INT. KITCHEN - DAY\n\n!'), tab: tab('scripts'), onChange: noop })));
    expect(html).toContain('>Scene description</button>');
    expect(html).not.toContain('>Action</button>');
    expect(html).toContain('placeholder="Rain on the window. Gran counts the jam jars."');
    expect(html).toContain('aria-label="Scene description, line 2"');
    expect(html).toContain('after a scene heading comes its Scene description');
    expect(html).toContain('Screenwriters call this “action”');
  });
});

describe('the desks’ links to the Learn shelf', () => {
  it('name books that are on it, and chapters by book title and number', async () => {
    const { WRITE_TABS } = await import('../src/pages/make/programs');
    const { bookPath, chapterPath } = await import('../src/pages/make/write/learn');
    for (const tab of WRITE_TABS) for (const id of tab.books) expect(bookPath(id)).toBe(`/make/write/learn/${id}`);
    expect(chapterPath('Poems', 2)).toBe('/make/write/learn/poems/the-sound-of-words');
    expect(() => chapterPath('Poems', 9)).toThrow(/no chapter 9/u);
    expect(() => chapterPath('Nope', 1)).toThrow(/no book called "Nope"/u);
  });
});
