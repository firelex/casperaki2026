import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkRoute } from './check.js';

afterEach(() => vi.unstubAllGlobals());

describe('checkRoute', () => {
  it('runs only on the test brain: it writes a template project, so another brain is refused before anything is made', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL | string, init?: RequestInit) => {
        const u = new URL(String(url));
        calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
        if (u.pathname === '/api/auth/login') return new Response('{}', { status: 200, headers: { 'set-cookie': 'sid=1; Path=/' } });
        if (u.pathname === '/api/producer/songs-db') return new Response(JSON.stringify({ path: '/home/someone/casperaki-data/songs.sqlite' }), { status: 200 });
        throw new Error(`unexpected call ${u.pathname}`);
      }),
    );
    await expect(checkRoute({ brainUrl: 'http://brain.test', producerSecret: 'the-producer-secret-123' }, 'p1', { detour: false })).rejects.toThrow(/only on the test brain/);
    expect(calls).toEqual(['POST /api/auth/login', 'GET /api/producer/songs-db']);
  });
});
