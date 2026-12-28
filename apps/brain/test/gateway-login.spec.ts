// BRAIN_GATEWAY_LOGIN=1: the login the gateway names (X-Gateway-Login) is the user, with no password and no cookie;
// without the header nothing under /api opens. It cannot be combined with the demo sign-in.

import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore } from '../src/store.js';

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
});

async function boot(env: Record<string, string>): Promise<string> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig(env as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const as = (login: string) => ({ headers: { 'x-gateway-login': login } });

describe('gateway sign-in', () => {
  it('makes the named login the user, an admin when listed', async () => {
    const url = await boot({ BRAIN_GATEWAY_LOGIN: '1', BRAIN_ADMIN_EMAILS: 'local@casperaki64.local' });
    const me = await fetch(`${url}/api/auth/me`, as('local'));
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ id: 'gateway:local', email: 'local@casperaki64.local', name: 'local', isAdmin: true });
    expect((await fetch(`${url}/api/songs`, as('local'))).status).toBe(200);
    const login = await fetch(`${url}/api/auth/login?return_to=%2Fmake%2Fmusic`, { ...as('local'), redirect: 'manual' });
    expect(login.status).toBe(302);
    expect(login.headers.get('location')).toBe('/make/music');
  });

  it('opens nothing without the header', async () => {
    const url = await boot({ BRAIN_GATEWAY_LOGIN: '1' });
    expect((await fetch(`${url}/api/auth/me`)).status).toBe(401);
    expect((await fetch(`${url}/api/songs`)).status).toBe(401);
    expect((await fetch(`${url}/api/auth/login`, { redirect: 'manual' })).status).toBe(401);
  });

  it('refuses to start with the demo sign-in as well', async () => {
    await expect(boot({ BRAIN_GATEWAY_LOGIN: '1', BRAIN_DEMO_LOGIN: '1' })).rejects.toThrow(/both set/u);
  });
});
