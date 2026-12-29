// The MAKE bridge (src/auth/c64Bridge.ts): Casperaki 64's app accounts reach MAKE through a one-time handoff code,
// redeemed with Casperaki 64's accounts server, and this brain's own cookie for their login after that.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { ALIVE_MS, c64BridgeFromEnv, c64Login, createC64Bridge, isMakePath, makeCookieValue, MAKE_COOKIE } from '../src/auth/c64Bridge.js';
import { openSongsStore } from '../src/store.js';

const KEY = 'k'.repeat(40);
const CODE = 'c'.repeat(43);
const SESSION = 'session-hash';

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!();
});
const listen = async (server: Server) => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  stops.push(() => new Promise<void>((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

type Asked = { path: string; key: string | undefined; body: Record<string, unknown> };
/** A stand-in for Casperaki 64's accounts server: one code (CODE) for c.brave-otter-07, redeemed once. `state` says what
 *  its session checks answer. */
async function accounts(state: { session: 'on' | 'ended' | 'away'; to: string; login?: string; make?: boolean }) {
  const who = () => ({ name: 'Brave Otter', entitlements: { c64: state.make ?? true, casperaki: false, make: state.make ?? true } });
  const asked: Asked[] = [];
  let used = false;
  const url = await listen(createServer(async (req: IncomingMessage, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw) as Record<string, unknown>;
    asked.push({ path: req.url!, key: req.headers['x-c64-bridge-key'] as string | undefined, body });
    const answer = (status: number, b: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (req.headers['x-c64-bridge-key'] !== KEY) return answer(401, { error: 'Wrong or missing bridge key.' });
    if (req.url === '/internal/make/redeem') {
      if (body.code !== CODE || used) return answer(404, { error: 'This link to MAKE has expired or was used already.' });
      used = true;
      if (state.session === 'away') return answer(403, { error: 'Casperaki 64 for your school only works at school.' });
      return answer(200, { login: state.login ?? 'c.brave-otter-07', schoolId: null, session: SESSION, to: state.to, ...who() });
    }
    if (req.url === '/internal/make/alive') {
      if (state.session === 'ended' || body.session !== SESSION || body.login !== 'c.brave-otter-07') return answer(404, { error: 'That session has ended.' });
      if (state.session === 'away') return answer(403, { error: 'Casperaki 64 for your school only works at school.' });
      return answer(200, { login: 'c.brave-otter-07', schoolId: null, ...who() });
    }
    answer(404, { error: 'no such address' });
  }));
  return { url, asked };
}

/** casperaki code's model list (needed with BRAIN_PARENT_URL). */
const MODELS = join(mkdtempSync(join(tmpdir(), 'helpers-')), 'config.json');
writeFileSync(MODELS, JSON.stringify({ models: { deepseek: { url: 'http://deepseek.test/v1', model: 'ds', params: {} } } }));

async function boot(env: Record<string, string>) {
  const parentAsked: (string | null)[] = [];
  const parentFetch = (async (_url: string, init: RequestInit) => {
    parentAsked.push(new Headers(init.headers).get('x-gateway-login'));
    return new Response(JSON.stringify({ login: 'x', blocked: { make: null } }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({ BRAIN_PARENT_URL: 'http://parent.test', BRAIN_HELPER_MODELS: MODELS, BRAIN_CLASS_PLAYS_DB: join(mkdtempSync(join(tmpdir(), 'plays-')), 'plays.sqlite'), ...env } as NodeJS.ProcessEnv), { store, parentFetch });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  stops.push(() => new Promise<void>((r) => server.close(() => { store.close(); r(); })));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, parentAsked };
}
const bridgeEnv = (accountsUrl: string, more: Record<string, string> = {}) => ({
  BRAIN_C64_ACCOUNTS_URL: accountsUrl, BRAIN_C64_BRIDGE_KEY: KEY, BRAIN_C64_CLIENT_IP: 'x-forwarded-for-last', BRAIN_C64_URL: 'https://casperaki64.com', ...more,
});
/** As the gateway forwards a visitor: X-Forwarded-For ends with their address. */
const from = (headers: Record<string, string> = {}) => ({ redirect: 'manual' as const, headers: { 'x-forwarded-for': '10.0.0.9, 198.51.100.7', ...headers } });
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!;

describe('the MAKE bridge for Casperaki 64\'s app accounts', () => {
  it('redeems a code once, sets its own cookie and goes on to MAKE; the login is then the app account\'s', async () => {
    const acc = await accounts({ session: 'on', to: '/make/write' });
    const { url, parentAsked } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(acc.url) });
    const r = await fetch(`${url}/api/c64/handoff?code=${CODE}`, from());
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/make/write');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(r.headers.get('set-cookie')).toMatch(/^c64_make=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200/);
    expect(acc.asked[0]).toEqual({ path: '/internal/make/redeem', key: KEY, body: { code: CODE, ip: '198.51.100.7' } });
    const cookie = cookieOf(r);
    // Counted and guarded: MAKE's bar asks who, then the parent server is asked as this login.
    expect(await (await fetch(`${url}/api/parent/who`, from({ cookie }))).json()).toEqual({ login: 'c.brave-otter-07' });
    expect((await fetch(`${url}/api/parent/me`, from({ cookie }))).status).toBe(200);
    expect(parentAsked.at(-1)).toBe('c.brave-otter-07');
    // BRAIN_GATEWAY_LOGIN=1: the same user a gateway login of that name is.
    // ... named as the accounts server names it, with what it may use.
    expect(await (await fetch(`${url}/api/auth/me`, from({ cookie }))).json()).toMatchObject({
      id: 'gateway:c.brave-otter-07', name: 'Brave Otter',
      account: { login: 'c.brave-otter-07', kind: 'child', via: 'bridge', entitlements: { c64: true, casperaki: false, make: true } },
    });
    expect((await fetch(`${url}/api/songs`, from({ cookie }))).status).toBe(200);
    // A second use of the code: the page that says so, and no cookie.
    const again = await fetch(`${url}/api/c64/handoff?code=${CODE}`, from());
    expect(again.status).toBe(410);
    expect(again.headers.get('set-cookie')).toBeNull();
    expect(await again.text()).toMatch(/expired or was used already[\s\S]*https:\/\/casperaki64\.com\/64\//);
  });

  it('holds back a login whose family has no subscription covering MAKE: 402, but still signed in and guarded', async () => {
    const acc = await accounts({ session: 'on', to: '/make', make: false });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(acc.url) });
    const cookie = cookieOf(await fetch(`${url}/api/c64/handoff?code=${CODE}`, from()));
    const songs = await fetch(`${url}/api/songs`, from({ cookie }));
    expect(songs.status).toBe(402);
    expect(await songs.json()).toMatchObject({ error: 'subscription_needed', kind: 'child' });
    expect(await (await fetch(`${url}/api/auth/me`, from({ cookie }))).json()).toMatchObject({ account: { entitlements: { make: false } } });
    expect(await (await fetch(`${url}/api/parent/who`, from({ cookie }))).json()).toEqual({ login: 'c.brave-otter-07' });
  });

  it('refuses an answer without the name or the entitlements', async () => {
    // A stand-in that answers the old shape.
    const old = await listen(createServer(async (req, res) => {
      for await (const _ of req) void _;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ login: 'c.brave-otter-07', schoolId: null, session: SESSION, to: '/make' }));
    }));
    const b = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(old) });
    expect((await fetch(`${b.url}/api/c64/handoff?code=${CODE}`, from())).status).toBe(500);
  });

  it('lets a login the gateway names win over the cookie', async () => {
    const acc = await accounts({ session: 'on', to: '/make' });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(acc.url) });
    const cookie = cookieOf(await fetch(`${url}/api/c64/handoff?code=${CODE}`, from()));
    expect(await (await fetch(`${url}/api/parent/who`, from({ cookie, 'x-gateway-login': 'ben' }))).json()).toEqual({ login: 'ben' });
  });

  it('never sends the browser anywhere but MAKE, and refuses broken codes', async () => {
    for (const to of ['https://evil.example/', '//evil.example/', '/studio', '/make//x', '/\\evil']) {
      expect(isMakePath(to)).toBe(false);
      const acc = await accounts({ session: 'on', to });
      const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(acc.url) });
      const r = await fetch(`${url}/api/c64/handoff?code=${CODE}`, from());
      expect(r.status).toBe(500);
      expect(r.headers.get('location')).toBeNull();
      expect(r.headers.get('set-cookie')).toBeNull();
    }
    expect(isMakePath('/make/write?tab=poems')).toBe(true);
    const acc = await accounts({ session: 'on', to: '/make' });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(acc.url) });
    expect((await fetch(`${url}/api/c64/handoff?code=short`, from())).status).toBe(400);
    expect((await fetch(`${url}/api/c64/handoff`, from())).status).toBe(400);
    // Without one valid visitor address it does not ask at all.
    expect((await fetch(`${url}/api/c64/handoff?code=${CODE}`, { headers: { 'x-forwarded-for': 'not-an-ip' } })).status).toBe(400);
    expect(acc.asked).toEqual([]);
  });

  it('refuses a pupil away from school, and names nobody for a forged or foreign cookie', async () => {
    const away = await accounts({ session: 'away', to: '/make' });
    const a = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(away.url) });
    const r = await fetch(`${a.url}/api/c64/handoff?code=${CODE}`, from());
    expect(r.status).toBe(403);
    expect(await r.text()).toMatch(/only works at school/);

    const acc = await accounts({ session: 'on', to: '/make' });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...bridgeEnv(acc.url) });
    const forged = `${MAKE_COOKIE}=${makeCookieValue('x'.repeat(40), { l: 'c.brave-otter-07', s: SESSION, e: Date.now() + 60_000 })}`;
    const f = await fetch(`${url}/api/parent/who`, from({ cookie: forged }));
    expect(await f.json()).toEqual({ login: null });
    expect(f.headers.get('set-cookie')).toMatch(/^c64_make=; .*Max-Age=0/);
    const expired = `${MAKE_COOKIE}=${makeCookieValue(KEY, { l: 'c.brave-otter-07', s: SESSION, e: Date.now() - 1 })}`;
    expect(await (await fetch(`${url}/api/parent/who`, from({ cookie: expired }))).json()).toEqual({ login: null });
    expect((await fetch(`${url}/api/songs`, from({ cookie: forged }))).status).toBe(401);
    expect(acc.asked).toEqual([]);
  });

  it('gives app logins nothing of the demo account (BRAIN_DEMO_LOGIN=gateway is for the gateway\'s own logins)', async () => {
    const acc = await accounts({ session: 'on', to: '/make' });
    const { url } = await boot({ BRAIN_DEMO_LOGIN: 'gateway', SESSION_SECRET: 's'.repeat(32), ...bridgeEnv(acc.url) });
    const cookie = cookieOf(await fetch(`${url}/api/c64/handoff?code=${CODE}`, from()));
    expect(await (await fetch(`${url}/api/auth/demo`, from({ cookie }))).json()).toEqual({ available: false });
    expect(await (await fetch(`${url}/api/parent/who`, from({ cookie }))).json()).toEqual({ login: 'c.brave-otter-07' });
    // ...but the login is its own user, gateway:<login>, so the child's songs are kept (it was 401 before 2026-12-29).
    expect((await (await fetch(`${url}/api/auth/me`, from({ cookie }))).json()).id).toBe('gateway:c.brave-otter-07');
    expect((await fetch(`${url}/api/songs`, from({ cookie }))).status).toBe(200);
    expect((await fetch(`${url}/api/songs`, from())).status).toBe(401);
  });

  it('refuses half its settings, an accounts server elsewhere, or a short key', () => {
    expect(c64BridgeFromEnv({})).toBeNull();
    expect(() => c64BridgeFromEnv({ BRAIN_C64_ACCOUNTS_URL: 'http://127.0.0.1:8811' })).toThrow(/BRAIN_C64_BRIDGE_KEY and BRAIN_C64_CLIENT_IP/);
    const env = bridgeEnv('http://127.0.0.1:8811');
    expect(c64BridgeFromEnv(env)).toEqual({ accountsUrl: 'http://127.0.0.1:8811', key: KEY, clientIp: 'x-forwarded-for-last', c64Url: 'https://casperaki64.com' });
    expect(() => c64BridgeFromEnv({ ...env, BRAIN_C64_URL: '' })).toThrow(/BRAIN_C64_URL/);
    expect(() => c64BridgeFromEnv({ ...env, BRAIN_C64_ACCOUNTS_URL: 'https://casperaki64.com' })).toThrow(/on this computer/);
    expect(() => c64BridgeFromEnv({ ...env, BRAIN_C64_BRIDGE_KEY: 'short' })).toThrow(/at least 32/);
    expect(() => c64BridgeFromEnv({ ...env, BRAIN_C64_CLIENT_IP: 'cf-connecting-ip' })).toThrow(/x-forwarded-for-last or socket/);
    expect(loadConfig(env as NodeJS.ProcessEnv).c64Bridge?.accountsUrl).toBe('http://127.0.0.1:8811');
  });
});

describe('the bridge\'s session checks', () => {
  /** The bridge alone in an app that says who c64Login names, with a clock. */
  async function bare(state: { session: 'on' | 'ended' | 'away'; to: string }) {
    const acc = await accounts(state);
    const clock = { t: Date.now() };
    const bridge = createC64Bridge(c64BridgeFromEnv(bridgeEnv(acc.url))!, { now: () => clock.t });
    const app = express();
    app.use(bridge.router);
    app.use('/api', bridge.attach);
    app.get('/api/who', (req, res) => res.json({ login: c64Login(req) }));
    const url = await listen(createServer(app));
    const cookie = cookieOf(await fetch(`${url}/api/c64/handoff?code=${CODE}`, from()));
    const who = async () => {
      const r = await fetch(`${url}/api/who`, from({ cookie }));
      const body = (await r.json()) as { login?: string | null; message?: string };
      return r.status === 200 ? { login: body.login ?? null, setCookie: r.headers.get('set-cookie') } : { status: r.status, message: body.message };
    };
    return { acc, clock, who };
  }
  const checks = (asked: Asked[]) => asked.filter((a) => a.path === '/internal/make/alive').length;

  it('asks the accounts server at most once a minute, and drops the login once the session has ended', async () => {
    const state = { session: 'on' as 'on' | 'ended' | 'away', to: '/make' };
    const { acc, clock, who } = await bare(state);
    expect((await who()).login).toBe('c.brave-otter-07');
    expect(checks(acc.asked)).toBe(0); // the handoff's own answer stands for the first minute
    clock.t += ALIVE_MS;
    expect((await who()).login).toBe('c.brave-otter-07');
    expect(checks(acc.asked)).toBe(1);
    expect(acc.asked.at(-1)!.body).toEqual({ login: 'c.brave-otter-07', session: SESSION, ip: '198.51.100.7' });
    // Signed out on casperaki64.com: within the minute it still stands, after it the login is gone and the cookie too.
    state.session = 'ended';
    expect((await who()).login).toBe('c.brave-otter-07');
    clock.t += ALIVE_MS;
    const gone = await who();
    expect(gone.login).toBeNull();
    expect(gone.setCookie).toMatch(/Max-Age=0/);
  });

  it('names a pupil only at school, keeping the cookie for when they are back', async () => {
    const state = { session: 'on' as 'on' | 'ended' | 'away', to: '/make' };
    const { clock, who } = await bare(state);
    state.session = 'away';
    clock.t += ALIVE_MS;
    expect(await who()).toEqual({ login: null, setCookie: null });
    state.session = 'on';
    clock.t += ALIVE_MS;
    expect((await who()).login).toBe('c.brave-otter-07');
  });

  it('is an error, never signed in or out, when the accounts server cannot be asked', async () => {
    const state = { session: 'on' as 'on' | 'ended' | 'away', to: '/make' };
    const { clock, who } = await bare(state);
    await stops.shift()!(); // the accounts server stops
    clock.t += ALIVE_MS;
    expect(await who()).toEqual({ status: 502, message: expect.stringMatching(/accounts server .* cannot be reached/) });
  });
});
