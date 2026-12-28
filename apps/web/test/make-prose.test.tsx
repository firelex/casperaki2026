// make·words's spelling and writing checker on a story or book page: pressing a button asks the brain (a mocked fetch)
// and shows its notes, highlighted in the text and listed; a spelling fix put in; notes dismissed, and kept on their
// words as the child edits. The web tests run in node without a DOM, so the button's work (runCheck) and the page's
// markup for each state (ProseView) are tested apart.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { WRITE_TABS } from '../src/pages/make/programs';
import { applyFix, IDLE, MAX_CHECK_TEXT, NOTHING, relocate, runCheck, SORRY, TOO_LONG, type CheckState, type Note } from '../src/pages/make/write/check';
import { ProseView } from '../src/pages/make/write/ProsePage';
import type { Piece } from '../src/pages/make/writings';

const TEXT = 'Leo was very angry. He walked to there house. Their was nobody in.';
const sse = (...events: unknown[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const tab = (id: string) => WRITE_TABS.find((t) => t.id === id)!;
const piece = (text: string): Piece => ({ id: 'p1', kind: 'stories', title: 'The Angry Boy', text, updatedAt: '2026-12-28T10:00:00Z' }) as Piece;
const noop = () => undefined;
const view = (text: string, state: CheckState, id = 'stories', caret = 0) =>
  renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(ProseView, {
      piece: piece(text),
      tab: tab(id),
      state,
      caret,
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
    })),
  );

async function check(o: { kind: 'spelling' | 'writing'; text: string; selection?: { start: number; end: number }; answer: Response | (() => Promise<Response>) }) {
  const states: CheckState[] = [];
  const fetch = vi.fn(async () => (typeof o.answer === 'function' ? o.answer() : o.answer));
  await runCheck({ kind: o.kind, part: 'stories', text: o.text, selection: o.selection ?? { start: 0, end: 0 }, fetch: fetch as unknown as typeof globalThis.fetch, onState: (s) => states.push(s) });
  return { states, fetch };
}

const spellingDone = {
  type: 'done',
  praise: null,
  unplaced: 1,
  notes: [
    { kind: 'spelling', quote: 'to there house', start: TEXT.indexOf('to there'), fix: 'to their house', explain: 'Their means it belongs to them.' },
    { kind: 'spelling', quote: 'Their was', start: TEXT.indexOf('Their was'), fix: 'There was', explain: 'There is a place.' },
  ],
};

describe('Check spelling', () => {
  it('sends the text, shows the progress, then the notes: highlighted in the text, listed with their fixes', async () => {
    const { states, fetch } = await check({ kind: 'spelling', text: TEXT, answer: sse({ type: 'progress', part: 1, of: 2 }, { type: 'progress', part: 2, of: 2 }, spellingDone) });
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/assistant/make-check');
    expect(JSON.parse(init.body as string)).toEqual({ check: 'spelling', part: 'stories', text: TEXT });
    expect(states.slice(0, 3)).toEqual([
      { phase: 'checking', kind: 'spelling', part: 0, of: 0 },
      { phase: 'checking', kind: 'spelling', part: 1, of: 2 },
      { phase: 'checking', kind: 'spelling', part: 2, of: 2 },
    ]);
    expect(view(TEXT, states[2])).toContain('Checking part 2 of 2…');
    expect(view(TEXT, states[2])).toContain('disabled=""');

    const shown = states[3];
    if (shown.phase !== 'shown') throw new Error('no notes shown');
    expect(shown.notes.map((n) => n.quote)).toEqual(['to there house', 'Their was']);
    const page = view(TEXT, shown);
    expect(page).toContain('Check spelling</button>');
    expect(page).toContain('Check my writing</button>');
    expect(page).toMatch(/<mark data-note="[^"]+" class="prose-mark prose-mark-spelling">to there house<\/mark>/u);
    expect(page).toMatch(/<mark data-note="[^"]+" class="prose-mark prose-mark-spelling">Their was<\/mark>/u);
    expect(page).toContain('2 notes');
    expect(page).toContain('Put in “There was”');
    expect(page).toContain('Their means it belongs to them.');
    expect(page).toContain('1 note could not be placed in your text, so it is not shown.');
  });

  it('puts a fix in: the text changes, the note goes, the notes after it move along', () => {
    const notes: Note[] = spellingDone.notes.map((n, i) => ({ ...n, id: `n${i}` }) as Note);
    const done = applyFix(TEXT, notes, 'n0');
    expect(done.text).toBe('Leo was very angry. He walked to their house. Their was nobody in.');
    expect(done.notes).toEqual([{ ...notes[1], start: done.text.indexOf('Their was') }]);
  });

  it('checks only the selected part, placing its notes in the whole text', async () => {
    const at = TEXT.indexOf('He walked');
    const part = TEXT.slice(at);
    const { states, fetch } = await check({
      kind: 'spelling',
      text: TEXT,
      selection: { start: at, end: TEXT.length },
      answer: sse({ type: 'done', praise: null, unplaced: 0, notes: [{ kind: 'spelling', quote: 'Their was', start: part.indexOf('Their was'), fix: 'There was', explain: 'A place.' }] }),
    });
    expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).text).toBe(part);
    const shown = states.at(-1)!;
    if (shown.phase !== 'shown') throw new Error('no notes shown');
    expect(shown.notes[0].start).toBe(TEXT.indexOf('Their was'));
  });
});

describe('Check my writing', () => {
  it('shows the rule, why, a tip and the book and chapter, never a rewrite, and the praise', async () => {
    const { states } = await check({
      kind: 'writing',
      text: TEXT,
      answer: sse({
        type: 'done',
        praise: 'Your first sentence is short and clear.',
        unplaced: 0,
        notes: [{ kind: 'writing', quote: 'Leo was very angry.', start: 0, explain: 'The reader is told how Leo feels.', tip: 'What does Leo do when he is angry?', rule: 'Telling instead of showing', book: 'Words and Sentences', chapter: 7, chapterTitle: "Show, don't tell" }],
      }),
    });
    const page = view(TEXT, states.at(-1)!);
    expect(page).toMatch(/<mark data-note="[^"]+" class="prose-mark prose-mark-writing">Leo was very angry.<\/mark>/u);
    expect(page).toContain('<strong>Telling instead of showing</strong>');
    expect(page).toContain('Try this: What does Leo do when he is angry?');
    expect(page).toContain('Words and Sentences, chapter 7: Show, don&#x27;t tell');
    expect(page).toContain('What works well: Your first sentence is short and clear.');
    expect(page).not.toContain('Put in');
  });
});

describe('notes as the child goes on', () => {
  const notes: Note[] = [
    { id: 'a', kind: 'writing', quote: 'very angry', start: 8, explain: 'x' },
    { id: 'b', kind: 'spelling', quote: 'Their was', start: TEXT.indexOf('Their was'), fix: 'There was', explain: 'y' },
  ];
  it('a dismissed note is gone from the list and the text', () => {
    const state: CheckState = { phase: 'shown', kind: 'spelling', notes: notes.filter((n) => n.id !== 'a'), praise: null, unplaced: 0, active: null };
    const page = view(TEXT, state);
    expect(page).not.toContain('data-note="a"');
    expect(page).toContain('data-note="b"');
    expect(page).toContain('1 note');
  });

  it('editing keeps notes on their words, and clears those whose words are no longer there', () => {
    const edited = 'Oh! Leo was cross. He walked to there house. Their was nobody in.';
    expect(relocate(notes, edited)).toEqual([{ ...notes[1], start: edited.indexOf('Their was') }]);
  });

  it('closed, the page has no notes and no highlights', () => {
    const page = view(TEXT, IDLE);
    expect(page).not.toContain('<mark');
    expect(page).not.toContain('prose-notes');
    expect(page).toContain('Tip: select a part first to check only that part.');
  });
});

describe('when the check cannot be done', () => {
  it('says so kindly: a failed check, no model, too long, nothing written', async () => {
    const vErr = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await check({ kind: 'writing', text: TEXT, answer: sse({ type: 'progress', part: 1, of: 1 }, { type: 'error', message: SORRY }) })).states.at(-1)).toEqual({ phase: 'error', message: SORRY });
    expect((await check({ kind: 'writing', text: TEXT, answer: new Response('{}', { status: 503 }) })).states.at(-1)).toEqual({ phase: 'error', message: 'The checker is not available right now.' });
    const long = await check({ kind: 'spelling', text: 'a'.repeat(MAX_CHECK_TEXT + 1), answer: sse() });
    expect(long.states).toEqual([{ phase: 'error', message: TOO_LONG }]);
    expect(long.fetch).not.toHaveBeenCalled();
    expect((await check({ kind: 'spelling', text: '   ', answer: sse() })).states).toEqual([{ phase: 'error', message: NOTHING }]);
    expect(view(TEXT, { phase: 'error', message: SORRY })).toContain('The checker could not finish, please try again.');
    vErr.mockRestore();
  });
});
