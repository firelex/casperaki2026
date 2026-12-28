// Casperaki 64's public site lives on its own host (casperaki64.com): casperaki.com/c64 and everything under it go
// there for good (BRAIN_C64_URL), keeping the rest of the address.
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore } from '../src/store.js';

async function serve(env: Record<string, string>) {
  const app = createApp(loadConfig(env as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }) });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

describe('casperaki.com/c64', () => {
  it('goes to Casperaki 64’s own host for good, keeping the rest of the address', async () => {
    const { base, close } = await serve({ BRAIN_C64_URL: 'https://casperaki64.test/' });
    try {
      for (const [from, to] of [['/c64', 'https://casperaki64.test/'], ['/c64/', 'https://casperaki64.test/'], ['/c64/why/', 'https://casperaki64.test/why/'], ['/c64/make/?x=1', 'https://casperaki64.test/make/?x=1']]) {
        const r = await fetch(`${base}${from}`, { redirect: 'manual' });
        expect(r.status, from).toBe(301);
        expect(r.headers.get('location'), from).toBe(to);
      }
    } finally {
      await close();
    }
  });
});
