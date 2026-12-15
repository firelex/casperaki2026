import { afterEach, describe, expect, it, vi } from 'vitest';

import { brainClient } from './brainClient.js';

const cfg = { brainUrl: 'http://brain.test', producerSecret: 'the-producer-secret-123' };
const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

describe('brainClient', () => {
  it('turns a 422 into a refusal', async () => {
    reply(422, { error: 'No such track' });
    expect(await brainClient(cfg, 'c=1').dryRun('x', {}, {} as never)).toEqual({ ok: false, error: 'No such track' });
  });
  it('throws on other HTTP errors with status and body', async () => {
    reply(500, { error: 'boom' });
    await expect(brainClient(cfg, 'c=1').dryRun('x', {}, {} as never)).rejects.toThrow(/500.*boom/);
  });
  it('throws when an answer has the wrong shape', async () => {
    reply(200, { nope: 1 });
    await expect(brainClient(cfg, 'c=1').voice([])).rejects.toThrow(/wrong shape/);
    await expect(brainClient(cfg, 'c=1').listen({ songId: 's', question: 'q', seconds: 5 })).rejects.toThrow(/wrong shape/);
    await expect(brainClient(cfg, 'c=1').tools(true)).rejects.toThrow(/wrong shape/);
  });

  it("sends the producer's secret on every call, and reads the brain's songs database", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ path: '/data/songs.sqlite' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await brainClient(cfg, 'c=1').songsDb()).toEqual({ path: '/data/songs.sqlite' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('http://brain.test/api/producer/songs-db');
    expect((init.headers as Record<string, string>)['x-producer-secret']).toBe('the-producer-secret-123');
  });
});
