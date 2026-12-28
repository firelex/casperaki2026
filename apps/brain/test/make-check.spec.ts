// make·write's spelling and writing checker with a scripted fake model: notes placed by their quotes, a bad answer, a
// quote that is not in the text, a long text checked in pieces, no model, the rules in the prompt, and nothing the
// child writes logged.

import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AssistantLlm, ChatMessage, ModelTurn } from '../src/assistant/llm.js';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { MAX_CHECK_TEXT, PIECE_SIZE, splitIntoPieces, WRITING_RULES, writingPrompt } from '../src/make/checkRoute.js';
import { openSongsStore } from '../src/store.js';

/** A model that gives its answers in turn (the last one again once they run out). */
class FakeLlm implements AssistantLlm {
  seen: ChatMessage[][] = [];
  constructor(private readonly answers: (string | ((user: string) => string))[]) {}
  async turn(messages: readonly ChatMessage[]): Promise<ModelTurn> {
    this.seen.push([...messages]);
    const a = this.answers[Math.min(this.seen.length - 1, this.answers.length - 1)];
    const content = typeof a === 'function' ? a(messages[1].content ?? '') : a;
    return { content, toolCalls: [] };
  }
}
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const events = async (res: Response) =>
  (await res.text())
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)) as Record<string, unknown>);

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
  vi.restoreAllMocks();
});

async function boot(llm: AssistantLlm | undefined): Promise<string> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store, ...(llm ? { assistantLlm: llm } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/assistant/make-check`;
}

const STORY = 'zebra-umbrella: Leo was very angry. He walked slowly to there house. Their was nobody in.';

describe('the spelling check', () => {
  it('places each note at its quote, with the fix, in British spelling, and logs none of the child’s words', async () => {
    const llm = new FakeLlm(['```json\n{"notes": [{"quote": "to there house", "fix": "to their house", "explain": "Their means it belongs to them."}, {"quote": "Their was", "fix": "There was", "explain": "There is a place."}]}\n```']);
    const url = await boot(llm);
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
    const res = await post(url, { check: 'spelling', part: 'stories', text: STORY });
    expect(res.status).toBe(200);
    const got = await events(res);
    expect(got[0]).toEqual({ type: 'progress', part: 1, of: 1 });
    expect(got[1]).toEqual({
      type: 'done',
      praise: null,
      unplaced: 0,
      notes: [
        { kind: 'spelling', quote: 'to there house', start: STORY.indexOf('to there house'), fix: 'to their house', explain: 'Their means it belongs to them.' },
        { kind: 'spelling', quote: 'Their was', start: STORY.indexOf('Their was'), fix: 'There was', explain: 'There is a place.' },
      ],
    });
    const [[system, user]] = llm.seen;
    expect(system.content).toContain('British spelling');
    expect(user.content).toContain(STORY);
    for (const spy of logs) for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain('zebra-umbrella');
  });

  it('counts a quote that is not in the text instead of placing it', async () => {
    const url = await boot(new FakeLlm(['{"notes": [{"quote": "recieve", "fix": "receive", "explain": "i before e."}, {"quote": "Their was", "fix": "There was", "explain": "A place."}]}']));
    const done = (await events(await post(url, { check: 'spelling', part: 'books', text: STORY }))).at(-1)!;
    expect(done.unplaced).toBe(1);
    expect((done.notes as { quote: string }[]).map((n) => n.quote)).toEqual(['Their was']);
  });
});

describe('the writing check', () => {
  it('names the rule, the book and the chapter, and passes on the praise', async () => {
    const url = await boot(new FakeLlm([JSON.stringify({ notes: [{ quote: 'Leo was very angry.', rule: 'telling', explain: 'The reader is told, not shown.', tip: 'What would Leo do if he was angry?' }], praise: 'A clear start.' })]));
    const done = (await events(await post(url, { check: 'writing', part: 'stories', text: STORY }))).at(-1)!;
    expect(done).toEqual({
      type: 'done',
      unplaced: 0,
      praise: 'A clear start.',
      notes: [
        {
          kind: 'writing',
          quote: 'Leo was very angry.',
          start: STORY.indexOf('Leo'),
          explain: 'The reader is told, not shown.',
          tip: 'What would Leo do if he was angry?',
          rule: 'Telling instead of showing',
          book: 'Words and Sentences',
          chapter: 7,
          chapterTitle: "Show, don't tell",
        },
      ],
    });
  });

  it('answers with a kind error when the model’s answer is not valid JSON, or not of the right shape', async () => {
    const error = { type: 'error', message: 'The checker could not finish, please try again.' };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let url = await boot(new FakeLlm(['Here are my notes: the story is good.']));
    expect((await events(await post(url, { check: 'writing', part: 'stories', text: STORY }))).at(-1)).toEqual(error);
    await stop?.();
    url = await boot(new FakeLlm(['{"notes": [{"quote": "Leo", "rule": "not-a-rule", "explain": "x", "tip": "y"}], "praise": null}']));
    expect((await events(await post(url, { check: 'writing', part: 'stories', text: STORY }))).at(-1)).toEqual(error);
  });

  it('builds its prompt from the books’ rules (the chapter start only for books)', () => {
    const books = writingPrompt('books');
    for (const r of WRITING_RULES) expect(books).toContain(`[${r.id}] ${r.name}:`);
    expect(books).toContain('Never rewrite the child’s words');
    expect(writingPrompt('stories')).not.toContain('[chapter-start]');
    expect(writingPrompt('stories')).toContain('[cliche] A cliché:');
  });
});

describe('a long text', () => {
  it('is checked in pieces at paragraph breaks, one model call each, with notes placed in the whole text', async () => {
    const para = (n: number) => `Paragraph ${n} begins here. ${'The fox ran on. '.repeat(40)}`;
    const text = Array.from({ length: 12 }, (_, i) => para(i + 1)).join('\n\n');
    const pieces = splitIntoPieces(text);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((p) => p.text).join('')).toBe(text);
    for (const p of pieces) expect(p.text.length).toBeLessThanOrEqual(PIECE_SIZE);
    for (const p of pieces.slice(1)) expect(text.slice(p.start - 2, p.start)).toBe('\n\n');

    // Each call marks the first words of its own piece.
    const llm = new FakeLlm([(user) => JSON.stringify({ notes: [{ quote: /Paragraph \d+ begins/u.exec(user)![0], fix: 'x', explain: 'y' }] })]);
    const url = await boot(llm);
    const got = await events(await post(url, { check: 'spelling', part: 'books', text }));
    expect(got.filter((e) => e.type === 'progress')).toEqual(pieces.map((_, i) => ({ type: 'progress', part: i + 1, of: pieces.length })));
    expect(llm.seen).toHaveLength(pieces.length);
    const notes = got.at(-1)!.notes as { quote: string; start: number }[];
    expect(notes).toHaveLength(pieces.length);
    for (const n of notes) expect(text.slice(n.start, n.start + n.quote.length)).toBe(n.quote);
    expect(notes.map((n) => n.start)).toEqual(pieces.map((p) => p.start));
  });

  it('is turned away above the limit, with a message that says to check a chapter', async () => {
    const url = await boot(new FakeLlm(['{"notes": []}']));
    const res = await post(url, { check: 'spelling', part: 'books', text: 'a'.repeat(MAX_CHECK_TEXT + 1) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('text_too_long');
  });
});

describe('without a model', () => {
  it('answers 503', async () => {
    const url = await boot(undefined);
    const res = await post(url, { check: 'spelling', part: 'stories', text: STORY });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('assistant_not_configured');
  });
});

describe('the writing rules’ books and chapters', () => {
  it('are chapters of make·write’s Learn books, with those titles (the desk links each note to its chapter)', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const content = new URL('../../web/src/pages/make/books/content/', import.meta.url).pathname;
    const books = readdirSync(content).map((dir) => {
      const info = JSON.parse(readFileSync(`${content}${dir}/book.json`, 'utf8')) as { title: string };
      const chapters = readdirSync(`${content}${dir}`).filter((f) => f.endsWith('.md')).sort().map((f) => /^title: (.*)$/mu.exec(readFileSync(`${content}${dir}/${f}`, 'utf8'))![1]);
      return { title: info.title, chapters };
    });
    for (const r of WRITING_RULES) {
      const book = books.find((b) => b.title === r.book);
      expect(book, `${r.id}: no book called ${r.book}`).toBeDefined();
      expect(book!.chapters[r.chapter - 1], `${r.id}: ${r.book} chapter ${r.chapter}`).toBe(r.chapterTitle);
    }
  });
});
