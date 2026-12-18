import { describe, expect, it } from 'vitest';

import { aceMusicClient } from '../src/aiSong/aceMusicClient.js';

const REQUEST = { caption: 'Bright pop', lyrics: '[Verse]\nla', bpm: 120, keyscale: 'C major', duration: 60, seed: 1 };

/** A fake service: the statuses it reports in turn, its events, and what it answers for the score. */
function service(statuses: string[], opts: { events?: object[]; score?: object } = {}) {
  const calls: string[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = url.replace('http://ace', '');
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (path === '/api/sessions') return json({ id: 's1', status: 'queued' });
    if (path === '/api/sessions/s1') return json({ id: 's1', status: statuses.length > 1 ? statuses.shift() : statuses[0] });
    if (path.startsWith('/api/sessions/s1/events')) {
      const events = opts.events ?? [];
      const since = Number(new URL(`http://x${path}`).searchParams.get('since'));
      return json({ status: 'running', events: events.filter((e) => (e as { seq: number }).seq > since) });
    }
    if (path === '/api/sessions/s1/score') return json(opts.score ?? { abc: 'X:1\n', source: 'song' });
    return json({ error: 'no' }, 404);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe('aceMusicClient', () => {
  it('asks for a score only, waits while queued (no events then), and fetches the finished score', async () => {
    const { fetchImpl, calls } = service(['queued', 'running', 'complete'], { events: [{ seq: 1, event: 'lm_progress', stage: 'abc', tokens: 40 }] });
    const tokens: number[] = [];
    const abc = await aceMusicClient('http://ace', { fetchImpl, pollMs: 1 }).writeScore(REQUEST, new AbortController().signal, (t) => tokens.push(t));
    expect(abc).toBe('X:1\n');
    expect(tokens).toEqual([40]);
    // No events asked for while queued.
    expect(calls.slice(0, 3)).toEqual(['POST /api/sessions', 'GET /api/sessions/s1', 'GET /api/sessions/s1']);
    expect(calls).toContain('POST /api/sessions/s1/score');
  });

  it("names the service's error when the song fails", async () => {
    const { fetchImpl } = service(['running', 'failed'], { events: [{ seq: 1, event: 'error', message: 'out of memory' }] });
    await expect(aceMusicClient('http://ace', { fetchImpl, pollMs: 1 }).writeScore(REQUEST, new AbortController().signal)).rejects.toThrow(/failed: out of memory/u);
  });

  it('refuses a score the service transcribed instead of writing it', async () => {
    const { fetchImpl } = service(['complete'], { score: { abc: 'X:1', source: 'sheetsage2' } });
    await expect(aceMusicClient('http://ace', { fetchImpl, pollMs: 1 }).writeScore(REQUEST, new AbortController().signal)).rejects.toThrow(/no score of its own/u);
  });

  it('gives up after its time limit', async () => {
    const { fetchImpl } = service(['queued']);
    await expect(aceMusicClient('http://ace', { fetchImpl, pollMs: 1, timeoutMs: 20 }).writeScore(REQUEST, new AbortController().signal)).rejects.toThrow(/more than 0.02 s/u);
  });

  it('says when the service cannot be reached', async () => {
    const fetchImpl = (() => Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof fetch;
    await expect(aceMusicClient('http://ace', { fetchImpl }).writeScore(REQUEST, new AbortController().signal)).rejects.toThrow(/could not be reached.*ECONNREFUSED/u);
  });
});
