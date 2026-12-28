// Syllable counts for make·write's Poems tab, from the real pronouncing dictionary: the poems book's haiku and
// cinquain, words the dictionary does not know, and the route.

import type { AddressInfo } from 'node:net';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { loadRhymeIndex, type RhymeIndex } from '../src/make/rhymes.js';
import { countLine, MAX_LINES } from '../src/make/syllableRoute.js';
import { openSongsStore } from '../src/store.js';

let index: RhymeIndex;
beforeAll(async () => {
  index = await loadRhymeIndex();
});

describe('counting syllables', () => {
  it('counts known words, as the poems book counts them', () => {
    expect(countLine(index, 'An old silent pond')).toEqual({ syllables: 5, unknown: [] });
    expect(countLine(index, 'A frog jumps into the pond,')).toEqual({ syllables: 7, unknown: [] });
    expect(countLine(index, 'splash! Silence again.')).toEqual({ syllables: 5, unknown: [] });
    // The book's cinquain (chapter 5): 2, 4, 6, 8, 2. The American dictionary has no "wellie" (2 syllables).
    expect(['Puddle', 'brown and shining', 'holding a piece of sky', 'until my wellie stamps right in', 'splash, gone'].map((l) => countLine(index, l))).toEqual([
      { syllables: 2, unknown: [] },
      { syllables: 4, unknown: [] },
      { syllables: 6, unknown: [] },
      { syllables: 6, unknown: ['wellie'] },
      { syllables: 2, unknown: [] },
    ]);
  });

  it('takes capitals, punctuation and curly apostrophes in its stride', () => {
    expect(countLine(index, '“Don’t!” she said.')).toEqual({ syllables: 3, unknown: [] });
    expect(countLine(index, '')).toEqual({ syllables: 0, unknown: [] });
    expect(countLine(index, '  ...  ')).toEqual({ syllables: 0, unknown: [] });
  });

  it('leaves out words it does not know, and lists them', () => {
    expect(countLine(index, 'the zorblax sat')).toEqual({ syllables: 2, unknown: ['zorblax'] });
    expect(countLine(index, '3 blind mice')).toEqual({ syllables: 2, unknown: ['3'] });
  });
});

describe('POST /api/make/syllables', () => {
  let stop: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await stop?.();
    stop = undefined;
  });
  async function boot(): Promise<string> {
    const store = openSongsStore({ path: ':memory:' });
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/make/syllables`;
  }
  const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('counts each line, in order', async () => {
    const url = await boot();
    const res = await post(url, { lines: ['An old silent pond', '', 'the zorblax sat'] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lines: [{ syllables: 5, unknown: [] }, { syllables: 0, unknown: [] }, { syllables: 2, unknown: ['zorblax'] }] });
  });

  it('turns away a body that is wrong or too long', async () => {
    const url = await boot();
    expect((await post(url, { text: 'a poem' })).status).toBe(400);
    expect((await post(url, { lines: 'a poem' })).status).toBe(400);
    const tooMany = await post(url, { lines: Array.from({ length: MAX_LINES + 1 }, () => 'a') });
    expect(tooMany.status).toBe(400);
    expect(((await tooMany.json()) as { error: string }).error).toBe('This poem is too long to count its syllables.');
  });
});
