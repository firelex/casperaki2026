// make·words's rhyme suggester on a poem page: the marked word (selected, or the caret in it), asking the brain for its
// rhymes (a mocked fetch) and showing them, perfect rhymes by syllables then near rhymes; a word the brain does not
// know; and the poem's rhyme scheme. The web tests run in node without a DOM, so the work (wordAt, lookUpRhymes,
// fetchRhymeScheme) and the page's markup for each state (PoemView) are tested apart.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { WRITE_TABS } from '../src/pages/make/programs';
import { PoemView } from '../src/pages/make/write/PoemPage';
import { fetchRhymeScheme, IDLE, lookUpRhymes, SORRY, wordAt, type RhymeScheme, type RhymeState } from '../src/pages/make/write/rhymes';
import type { SyllableCounts } from '../src/pages/make/write/stanzas';
import type { Piece } from '../src/pages/make/writings';

const POEM = 'My cat sat on the mat,\nand wore a funny hat.';
const tab = WRITE_TABS.find((t) => t.id === 'poems')!;
const piece = (text: string): Piece => ({ id: 'p1', kind: 'poems', title: 'My Cat', text, updatedAt: '2026-12-28T10:00:00Z' }) as Piece;
const noop = () => undefined;
const view = (state: RhymeState, scheme: RhymeScheme | null = null, counts: SyllableCounts | null = null, text = POEM) =>
  renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(PoemView, {
      piece: piece(text),
      tab,
      state,
      scheme,
      counts,
      onTitle: noop,
      onText: noop,
      onSelect: noop,
      onRhymes: noop,
      onCopy: noop,
      onClose: noop,
      onScroll: noop,
      onNewStanza: noop,
    })),
  );
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const CAT = {
  word: 'cat',
  known: true,
  perfect: [
    { syllables: 1, words: ['hat', 'bat', 'mat'] },
    { syllables: 3, words: ['acrobat'] },
  ],
  near: ['back', 'bad'],
};

async function look(word: string, answer: Response | (() => Promise<Response>)) {
  const states: RhymeState[] = [];
  const fetch = vi.fn(async () => (typeof answer === 'function' ? answer() : answer));
  await lookUpRhymes({ word, fetch: fetch as unknown as typeof globalThis.fetch, onState: (s) => states.push(s) });
  return { states, fetch };
}

describe('the marked word', () => {
  it('is the selected word, without the punctuation around it', () => {
    const at = POEM.indexOf('cat');
    expect(wordAt(POEM, at, at + 3)).toEqual({ kind: 'word', word: 'cat' });
    expect(wordAt(POEM, POEM.indexOf('mat'), POEM.indexOf('mat') + 4)).toEqual({ kind: 'word', word: 'mat' }); // "mat,"
    expect(wordAt(POEM, 0, 6)).toEqual({ kind: 'many' });
    expect(wordAt(POEM, 2, 3)).toEqual({ kind: 'none' }); // only a space
  });

  it('is the word the caret is in or next to, with nothing selected', () => {
    const hat = POEM.indexOf('hat');
    expect(wordAt(POEM, hat + 1, hat + 1)).toEqual({ kind: 'word', word: 'hat' });
    expect(wordAt(POEM, hat + 3, hat + 3)).toEqual({ kind: 'word', word: 'hat' });
    expect(wordAt('don’t stop', 2, 2)).toEqual({ kind: 'word', word: 'don’t' });
    expect(wordAt('a  b', 2, 2)).toEqual({ kind: 'none' });
  });
});

describe('Rhymes', () => {
  it('marking a word asks the brain for its rhymes and shows them: perfect ones by syllables, then near ones', async () => {
    const at = POEM.indexOf('cat');
    const marked = wordAt(POEM, at, at + 3);
    if (marked.kind !== 'word') throw new Error('no word marked');
    const { states, fetch } = await look(marked.word, json(CAT));
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]).toEqual(['/api/make/rhymes?word=cat']);
    expect(states[0]).toEqual({ phase: 'looking', word: 'cat' });
    expect(view(states[0])).toContain('Finding rhymes for “cat”…');
    expect(view(states[0])).toContain('disabled=""');

    expect(states[1]).toEqual({ phase: 'shown', rhymes: CAT, copied: null });
    const page = view(states[1]);
    expect(page).toContain('Rhymes for “cat”');
    expect(page).toContain('Perfect rhymes');
    const text = page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('1 syllable hat bat mat 3 syllables acrobat');
    expect(text).toContain('Near rhymes (half rhymes)');
    expect(text.indexOf('acrobat')).toBeLessThan(text.indexOf(' back '));
    expect(page).toContain('title="Copy “hat”"');
    expect(page).toContain('Click a word to copy it.');
  });

  it('shows the word just copied', () => {
    const page = view({ phase: 'shown', rhymes: CAT, copied: 'hat' });
    expect(page).toContain('Copied “hat”. Paste it where you like.');
    expect(page).toContain('poem-word poem-word-copied');
  });

  it('asks for the word as typed, sent safely', async () => {
    const { fetch } = await look('don’t', json({ word: "don't", known: true, perfect: [], near: [] }));
    expect(fetch.mock.calls[0]).toEqual(['/api/make/rhymes?word=don%E2%80%99t']);
  });

  it('says kindly when it does not know the word, or nothing rhymes perfectly', async () => {
    const { states } = await look('zorbleck', json({ word: 'zorbleck', known: false, perfect: [], near: [] }));
    const unknown = view(states[1]);
    expect(unknown).toContain('I don’t know the word “zorbleck”, so I can’t find rhymes for it.');
    expect(unknown).not.toContain('Perfect rhymes');

    const orange = view({ phase: 'shown', rhymes: { word: 'orange', known: true, perfect: [], near: ['porridge'] }, copied: null });
    expect(orange).toContain('Nothing rhymes perfectly with “orange”.');
    expect(orange).toContain('porridge');
  });

  it('shows a plain message when the brain refuses or cannot be reached', async () => {
    expect((await look('cat', json({ error: 'nope' }, 401))).states[1]).toEqual({ phase: 'error', message: 'Sign in to find rhymes.' });
    expect((await look('cat', json({ error: 'Mark one word to find its rhymes.' }, 400))).states[1]).toEqual({ phase: 'error', message: 'Mark one word to find its rhymes.' });
    const errors = vi.spyOn(console, 'error').mockImplementation(noop);
    const down = await look('cat', () => Promise.reject(new TypeError('offline')));
    expect(down.states[1]).toEqual({ phase: 'error', message: SORRY });
    expect(errors.mock.calls[0]).toEqual(['[make-rhymes] the brain could not be reached:', 'TypeError']);
    errors.mockRestore();
    expect(view(down.states[1])).toContain('poem-status poem-status-error');
  });

  it('starts with a tip and no box', () => {
    const page = view(IDLE);
    expect(page).toContain('Tip: double-click a word to see what rhymes with it.');
    expect(page).toContain('>Rhymes</button>');
    expect(page).not.toContain('poem-rhymes');
  });
});

describe('the rhyme scheme', () => {
  it('sends the poem and shows its scheme in the foot', async () => {
    const fetch = vi.fn(async () => json({ stanzas: ['AA', 'ABCB'] }));
    const scheme = await fetchRhymeScheme(POEM, fetch as unknown as typeof globalThis.fetch);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/make/rhyme-scheme');
    expect(JSON.parse(init.body as string)).toEqual({ text: POEM });
    expect(scheme).toEqual({ stanzas: ['AA', 'ABCB'] });
    expect(view(IDLE, scheme)).toContain('Rhyme scheme: <strong>AA · ABCB</strong>');
    expect(view(IDLE, null)).not.toContain('Rhyme scheme');
  });

  it('says when it could not be worked out', async () => {
    const scheme = await fetchRhymeScheme(POEM, (async () => json({ error: 'This poem is too long to find its rhyme scheme.' }, 400)) as unknown as typeof globalThis.fetch);
    expect(scheme).toEqual({ error: 'This poem is too long to find its rhyme scheme.' });
    expect(view(IDLE, scheme)).toContain('This poem is too long to find its rhyme scheme.');
  });
});
