// casperaki.com's own accounts (src/auth/accounts.ts): /api/accounts/ forwarded to Casperaki 64's accounts server, and
// the accounts session (casperaki_account) as a login, held back without a subscription.

import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { accountsFromEnv } from '../src/auth/accounts.js';
import { openSongsStore } from '../src/store.js';

const KEY = 'k'.repeat(40);
/** With BRAIN_PARENT_URL (MAKE's guard), the brain needs casperaki code's model list and the class plays' file. */
const MODELS = join(mkdtempSync(join(tmpdir(), 'helpers-')), 'config.json');
writeFileSync(MODELS, JSON.stringify({ models: { deepseek: { url: 'http://deepseek.test/v1', model: 'ds', params: {} } } }));
const guarded = () => ({ BRAIN_PARENT_URL: 'http://parent.test', BRAIN_HELPER_MODELS: MODELS, BRAIN_CLASS_PLAYS_DB: join(mkdtempSync(join(tmpdir(), 'plays-')), 'plays.sqlite') });

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!();
});
const listen = async (server: Server) => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  stops.push(() => new Promise<void>((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

type Seen = { method: string; url: string; headers: IncomingMessage['headers']; body: string };
type Who = { kind: string; login: string; name: string; entitlements: { c64: boolean; casperaki: boolean; make: boolean } };
const SAM: Who = { kind: 'parent', login: 'f.sam1', name: 'Sam Singer', entitlements: { c64: false, casperaki: true, make: true } };

/** A stand-in for the accounts server: its session check knows the cookie value "good" as `state.who` (none: 404), and
 *  every public address answers what it was asked, with two cookies. */
async function accounts(state: { who: Who | null }) {
  const seen: Seen[] = [];
  const url = await listen(createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
    const json = (status: number, b: unknown, more: Record<string, string | string[]> = {}) =>
      res.writeHead(status, { 'content-type': 'application/json', ...more }).end(JSON.stringify(b));
    if (req.url === '/internal/session') {
      if (req.headers['x-c64-session'] !== 'good' || !state.who) return json(404, { error: 'no such session' });
      return json(200, { ...state.who, schoolId: null });
    }
    if (req.url === '/api/signout') return json(200, { ok: true }, { 'set-cookie': ['casperaki_account=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'] });
    if (req.url!.startsWith('/api/signin')) {
      return json(200, { kind: 'parent' }, { 'set-cookie': ['casperaki_account=good; Path=/; HttpOnly; SameSite=Lax', 'other=1; Path=/'], 'cache-control': 'no-store', 'x-secret-internal': 'no' });
    }
    if (req.url === '/api/billing/checkout') return json(409, { error: 'You have that subscription already.' });
    json(404, { error: 'no such address' });
  }));
  return { url, seen };
}

async function boot(env: Record<string, string>) {
  const parentAsked: string[] = [];
  const parentFetch = (async (u: string, init: RequestInit) => {
    parentAsked.push(`${u} as ${new Headers(init.headers).get('x-gateway-login')}`);
    return new Response(JSON.stringify({ login: 'x', blocked: { make: null } }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig(env as NodeJS.ProcessEnv), { store, parentFetch });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  stops.push(() => new Promise<void>((r) => server.close(() => { store.close(); r(); })));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, parentAsked };
}
const accountsEnv = (accountsUrl: string, more: Record<string, string> = {}) => ({
  BRAIN_ACCOUNTS: '1', BRAIN_C64_ACCOUNTS_URL: accountsUrl, BRAIN_C64_BRIDGE_KEY: KEY, BRAIN_C64_CLIENT_IP: 'x-forwarded-for-last',
  BRAIN_C64_URL: 'https://casperaki64.com', ...more,
});
/** As the gateway forwards a visitor: X-Forwarded-For ends with their address. */
const from = (headers: Record<string, string> = {}, init: RequestInit = {}) => ({
  redirect: 'manual' as const, ...init, headers: { 'x-forwarded-for': '10.0.0.9, 198.51.100.7', ...headers },
});
const signedIn = (more: Record<string, string> = {}) => from({ cookie: 'casperaki_account=good', ...more });

describe('forwarding /api/accounts/ to the accounts server', () => {
  it('passes the body, the cookies and the Origin, adds the site and the address, and strips what visitors forge', async () => {
    const acc = await accounts({ who: null });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv(acc.url) });
    const body = '{"name":"sam@example.com","password":"a long password"}';
    const r = await fetch(`${url}/api/accounts/signin?x=1`, from({
      'content-type': 'application/json', origin: 'https://casperaki.com', cookie: 'casperaki_account=old; c64_make=m',
      'x-casperaki-site': 'casperaki64', 'x-c64-client-ip': '1.2.3.4', 'x-gateway-login': 'ben', 'x-c64-session': 'stolen', 'x-casperaki-school': 's1',
    }, { method: 'POST', body }));
    expect(r.status).toBe(200);
    const s = acc.seen.at(-1)!;
    expect(s.method).toBe('POST');
    expect(s.url).toBe('/api/signin?x=1');
    expect(s.body).toBe(body);
    expect(s.headers['x-casperaki-site']).toBe('casperaki');
    expect(s.headers['x-c64-client-ip']).toBe('198.51.100.7');
    expect(s.headers.origin).toBe('https://casperaki.com');
    expect(s.headers.cookie).toBe('casperaki_account=old; c64_make=m');
    expect(s.headers['content-type']).toBe('application/json');
    for (const h of ['x-gateway-login', 'x-c64-session', 'x-casperaki-school', 'x-forwarded-for']) expect(s.headers[h]).toBeUndefined();
    // Cookies come back untouched; a new accounts session ends a bridge login left in this browser.
    expect(r.headers.getSetCookie()).toEqual([
      'casperaki_account=good; Path=/; HttpOnly; SameSite=Lax', 'other=1; Path=/', expect.stringMatching(/^c64_make=; .*Max-Age=0/),
    ]);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-secret-internal')).toBeNull();
    // Errors are passed on as the accounts server answers them.
    const c = await fetch(`${url}/api/accounts/billing/checkout`, from({ 'content-type': 'application/json' }, { method: 'POST', body: '{"product":"casperaki","interval":"month"}' }));
    expect(c.status).toBe(409);
    expect(await c.json()).toEqual({ error: 'You have that subscription already.' });
  });

  it('never forwards outside the public API', async () => {
    const acc = await accounts({ who: null });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv(acc.url) });
    for (const p of ['/api/accounts/%2e%2e/internal/session', '/api/accounts/.%2E/internal/session', '/api/accounts/a//b', '/api/accounts/..%2Finternal', '/api/accounts/']) {
      // Sent as written (fetch would resolve the dots itself).
      const status = await new Promise<number>((done, fail) => {
        const u = new URL(url);
        request({ host: u.hostname, port: u.port, path: p, headers: { 'x-forwarded-for': '198.51.100.7' } }, (r) => { r.resume(); done(r.statusCode!); }).on('error', fail).end();
      });
      expect(status, p).toBe(404);
    }
    expect(acc.seen).toEqual([]);
    // Without one valid visitor address it asks nothing.
    expect((await fetch(`${url}/api/accounts/session`, { headers: { 'x-forwarded-for': 'nope' } })).status).toBe(400);
    expect(acc.seen).toEqual([]);
  });

  it('is a 502 naming it when the accounts server cannot be reached', async () => {
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv('http://127.0.0.1:9') });
    const r = await fetch(`${url}/api/accounts/session`, from());
    expect(r.status).toBe(502);
    expect((await r.json()).message).toMatch(/cannot be reached/);
  });
});

describe("casperaki.com's accounts session as a login", () => {
  it('signs in a Casperaki subscriber as their login, by name, with no parent controls', async () => {
    const acc = await accounts({ who: SAM });
    const { url, parentAsked } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...guarded(), ...accountsEnv(acc.url) });
    const me = await fetch(`${url}/api/auth/me`, signedIn());
    expect(await me.json()).toEqual({
      id: 'gateway:f.sam1', email: 'f.sam1@casperaki64.local', name: 'Sam Singer', isAdmin: false,
      account: { login: 'f.sam1', kind: 'parent', via: 'accounts', entitlements: SAM.entitlements },
    });
    expect((await fetch(`${url}/api/songs`, signedIn())).status).toBe(200);
    const check = acc.seen.find((s) => s.url === '/internal/session')!;
    expect(check.headers['x-c64-session']).toBe('good');
    expect(check.headers['x-c64-client-ip']).toBe('198.51.100.7');
    // A Casperaki-only account is not a Casperaki 64 login: MAKE's guard leaves it alone.
    expect(await (await fetch(`${url}/api/parent/who`, signedIn())).json()).toEqual({ login: null });
    expect(parentAsked).toEqual([]);
  });

  it('answers 402 subscription_needed without a subscription, but still says who is signed in', async () => {
    const acc = await accounts({ who: { ...SAM, entitlements: { c64: false, casperaki: false, make: false } } });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv(acc.url) });
    const songs = await fetch(`${url}/api/songs`, signedIn());
    expect(songs.status).toBe(402);
    expect(await songs.json()).toEqual({ error: 'subscription_needed', message: 'A Casperaki subscription is needed for this.', kind: 'parent' });
    const me = await fetch(`${url}/api/auth/me`, signedIn());
    expect(me.status).toBe(200);
    expect((await me.json()).account.entitlements).toEqual({ c64: false, casperaki: false, make: false });
  });

  it('asks afresh once the account was asked through the forward (a new subscription opens at once)', async () => {
    const state = { who: { ...SAM, entitlements: { c64: false, casperaki: false, make: false } } as Who | null };
    const acc = await accounts(state);
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv(acc.url) });
    expect((await fetch(`${url}/api/songs`, signedIn())).status).toBe(402);
    state.who = SAM; // the webhook has made the subscription usable
    expect((await fetch(`${url}/api/songs`, signedIn())).status).toBe(402); // the answer of a moment ago still stands
    await fetch(`${url}/api/accounts/account`, signedIn()); // the account page asks again
    expect((await fetch(`${url}/api/songs`, signedIn())).status).toBe(200);
  });

  it('counts a Casperaki 64 family as a Casperaki 64 login (MAKE guarded as its parent)', async () => {
    const acc = await accounts({ who: { ...SAM, entitlements: { c64: true, casperaki: false, make: true } } });
    const { url, parentAsked } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...guarded(), ...accountsEnv(acc.url) });
    expect(await (await fetch(`${url}/api/parent/who`, signedIn())).json()).toEqual({ login: 'f.sam1' });
    expect((await fetch(`${url}/api/parent/me`, signedIn())).status).toBe(200);
    expect(parentAsked).toEqual(['http://parent.test/api/me as f.sam1']);
  });

  it('lets the gateway login win, untouched, without asking the accounts server', async () => {
    const acc = await accounts({ who: { ...SAM, entitlements: { c64: false, casperaki: false, make: false } } });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv(acc.url) });
    const me = await fetch(`${url}/api/auth/me`, signedIn({ 'x-gateway-login': 'ben' }));
    expect(await me.json()).toEqual({ id: 'gateway:ben', email: 'ben@casperaki64.local', name: 'ben', isAdmin: false });
    expect((await fetch(`${url}/api/songs`, signedIn({ 'x-gateway-login': 'ben' }))).status).toBe(200);
    expect(acc.seen).toEqual([]);
  });

  it('is nobody with an unknown cookie, and 502 when the session cannot be checked', async () => {
    const acc = await accounts({ who: null });
    const { url } = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv(acc.url) });
    expect((await fetch(`${url}/api/songs`, signedIn())).status).toBe(401);
    const login = await fetch(`${url}/api/auth/login?return_to=%2Fstudio`, from());
    expect(login.status).toBe(302);
    expect(login.headers.get('location')).toBe('/sign-in?return_to=%2Fstudio');
    const down = await boot({ BRAIN_GATEWAY_LOGIN: '1', ...accountsEnv('http://127.0.0.1:9') });
    const r = await fetch(`${down.url}/api/songs`, signedIn());
    expect(r.status).toBe(502);
  });

  it('works beside the demo sign-in (the household\'s), and signs out at the accounts server', async () => {
    const acc = await accounts({ who: SAM });
    const { url } = await boot({ BRAIN_DEMO_LOGIN: 'gateway', SESSION_SECRET: 's'.repeat(32), ...accountsEnv(acc.url) });
    expect(await (await fetch(`${url}/api/auth/ways`, from())).json()).toEqual({ demo: false, accounts: true });
    expect(await (await fetch(`${url}/api/auth/ways`, from({ 'x-gateway-login': 'ben' }))).json()).toEqual({ demo: true, accounts: true });
    expect((await (await fetch(`${url}/api/auth/me`, signedIn())).json()).name).toBe('Sam Singer');
    expect((await fetch(`${url}/api/songs`, signedIn())).status).toBe(200);
    const post = await fetch(`${url}/api/auth/logout`, { ...signedIn({ origin: 'https://casperaki.com', 'content-type': 'application/json' }), method: 'POST', body: '{}' });
    expect(post.status).toBe(200);
    expect(post.headers.getSetCookie()).toEqual(['casperaki_account=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']);
    const s = acc.seen.find((x) => x.url === '/api/signout')!;
    expect(s.headers['x-casperaki-site']).toBe('casperaki');
    expect(s.headers.origin).toBe('https://casperaki.com');
    expect(s.headers.cookie).toBe('casperaki_account=good');
  });
});

describe('the settings', () => {
  it('are off unless BRAIN_ACCOUNTS=1, need the bridge, and refuse anything else', async () => {
    expect(accountsFromEnv({}, null)).toBeNull();
    expect(accountsFromEnv({ BRAIN_ACCOUNTS: '0' }, null)).toBeNull();
    expect(() => accountsFromEnv({ BRAIN_ACCOUNTS: 'yes' }, null)).toThrow(/must be 1/);
    expect(() => loadConfig({ BRAIN_ACCOUNTS: '1' } as NodeJS.ProcessEnv)).toThrow(/needs the MAKE bridge/);
    expect(loadConfig(accountsEnv('http://127.0.0.1:8811') as NodeJS.ProcessEnv).accounts).toEqual({ accountsUrl: 'http://127.0.0.1:8811', clientIp: 'x-forwarded-for-last' });
    // With neither the gateway's nor the demo sign-in, the brain does not start.
    await expect(boot(accountsEnv('http://127.0.0.1:8811'))).rejects.toThrow(/BRAIN_GATEWAY_LOGIN=1 or BRAIN_DEMO_LOGIN/);
  });
});
