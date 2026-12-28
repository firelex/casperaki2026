// /api/parent/: MAKE's pages ask Casperaki 64's parent server through the brain, as the login the gateway names.

import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore } from '../src/store.js';

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
});

type Asked = { url: string; method: string; login: string | null; body: string | null };

async function boot(env: Record<string, string>, answer: () => Response | Promise<Response>) {
  const asked: Asked[] = [];
  const parentFetch = (async (url: string, init: RequestInit) => {
    asked.push({ url, method: init.method ?? 'GET', login: new Headers(init.headers).get('x-gateway-login'), body: (init.body as string | undefined) ?? null });
    return answer();
  }) as typeof fetch;
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig(env as NodeJS.ProcessEnv), { store, parentFetch });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}
/** casperaki code's model list, as BRAIN_HELPER_MODELS names it (required with BRAIN_PARENT_URL). */
const MODELS = join(mkdtempSync(join(tmpdir(), 'helpers-')), 'config.json');
writeFileSync(MODELS, JSON.stringify({ models: { deepseek: { url: 'http://deepseek.test/v1', model: 'ds', params: { chat_template_kwargs: { thinking: false } } } } }));

/** MAKE's class plays' settings, with the MAKE bridge they need (required with BRAIN_PARENT_URL; not used here). */
const C64 = { BRAIN_CLASS_PLAYS_DB: ':memory:', BRAIN_C64_ACCOUNTS_URL: 'http://127.0.0.1:9', BRAIN_C64_BRIDGE_KEY: 'k'.repeat(40), BRAIN_C64_CLIENT_IP: 'socket', BRAIN_C64_URL: 'http://localhost:6464/c64' };

const as = (login: string, init: RequestInit = {}) => ({ ...init, headers: { 'x-gateway-login': login } });
const STATE = { login: 'ben', blocked: { make: null } };

describe('/api/parent/', () => {
  it('counts a minute in MAKE as the gateway\'s login and passes the answer on', async () => {
    const { url, asked } = await boot({ BRAIN_GATEWAY_LOGIN: '1', BRAIN_PARENT_URL: 'http://parent.test/', BRAIN_HELPER_MODELS: MODELS, ...C64 }, () => Response.json(STATE));
    const tick = await fetch(`${url}/api/parent/tick`, as('ben', { method: 'POST' }));
    expect(tick.status).toBe(200);
    expect(await tick.json()).toEqual(STATE);
    expect((await fetch(`${url}/api/parent/me`, as('ben'))).status).toBe(200);
    expect(asked).toEqual([
      { url: 'http://parent.test/api/tick', method: 'POST', login: 'ben', body: '{"app":"make"}' },
      { url: 'http://parent.test/api/me', method: 'GET', login: 'ben', body: null },
    ]);
  });

  it('answers 401 without a gateway login, 503 without a parent server, 502 when it fails', async () => {
    const a = await boot({ BRAIN_DEMO_LOGIN: 'gateway', BRAIN_PARENT_URL: 'http://parent.test', BRAIN_HELPER_MODELS: MODELS, ...C64 }, () => new Response('no', { status: 500 }));
    expect((await fetch(`${a.url}/api/parent/me`)).status).toBe(401);
    expect(await (await fetch(`${a.url}/api/parent/who`)).json()).toEqual({ login: null });
    expect(await (await fetch(`${a.url}/api/parent/who`, as('ben'))).json()).toEqual({ login: 'ben' });
    const failed = await fetch(`${a.url}/api/parent/me`, as('ben'));
    expect(failed.status).toBe(502);
    expect((await failed.json()).message).toMatch(/answered 500: no/);
    await stop?.();
    const b = await boot({ BRAIN_GATEWAY_LOGIN: '1' }, () => Response.json(STATE));
    expect((await fetch(`${b.url}/api/parent/me`, as('ben'))).status).toBe(503);
    expect(b.asked).toEqual([]);
  });
});
