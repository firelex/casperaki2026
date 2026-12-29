// apps/brain/src/auth/accounts.ts
//
// casperaki.com's own accounts (BRAIN_ACCOUNTS=1): people sign up, sign in and subscribe on casperaki.com, and their
// accounts live in Casperaki 64's accounts server (firelex/casperaki64 apps/schools), the one account service for both
// sites (owner, 2026-12-29). A Casperaki 64 family's parent signs in here with the same email and password. Design and
// the contract with the accounts server: casperaki64's docs/schools.md, "Billing and the two sites"; this side's
// settings and what datigator needs: docs/accounts.md.
//
//   /api/accounts/<path>   forwarded to the accounts server's public API, <BRAIN_C64_ACCOUNTS_URL>/api/<path>, over
//        127.0.0.1: the visitor's method, query, body (untouched: this router is mounted before the JSON body parser),
//        Cookie, Content-Type, Accept, Accept-Language, User-Agent and Origin (the accounts server checks the Origin
//        itself); X-Casperaki-Site: casperaki and the visitor's address in X-C64-Client-IP are put in here. Nothing
//        else the visitor sends is passed on, so a forged X-Casperaki-Site, X-C64-Client-IP, X-C64-Session or
//        X-Gateway-Login never reaches it. The answer comes back with its status, its cookies (the c64_session cookie
//        is then casperaki.com's own) and its Content-Type, Cache-Control and Location.
//   every /api request    the accounts session (the c64_session cookie on casperaki.com) is checked with the accounts
//        server's session check (GET /internal/session, X-C64-Session and X-C64-Client-IP, as casperaki64.com's front
//        asks it), at most every SESSION_CHECK_MS per cookie and address. It answers the login (f.<id>, c.<username>,
//        p.<username>, t.<id>), its kind, the name to show and what it may use (entitlements.c64 and
//        entitlements.casperaki).
//
// Which login a request is (the first that applies):
//   1. the gateway's (X-Gateway-Login, the owner's household): untouched, never a subscription check;
//   2. the MAKE bridge's (src/auth/c64Bridge.ts, from casperaki64.com's desktop): the latest deliberate hand-over in
//      this browser, so a child sent from Casperaki 64 is never taken for the parent signed in here;
//   3. the accounts session's.
// The brain's user for 2 and 3 is gateway:<login> (as the bridge's has been since it was built, so a family's songs
// are the same however they arrive), with the account's name. What it may use is entitlements.make (a Casperaki or a
// Casperaki 64 subscription, or a school login): without it, every /api address but sign-in, the account's own and
// MAKE's guard answers 402 {error: "subscription_needed"}, and the web app (which reads /api/auth/me's `account`)
// shows the subscribe page instead (children: "ask a parent", never prices). entitlements.casperaki alone (the Studio)
// cannot be told apart here: make·music is the Studio's own pages and song addresses (MAKE's desk opens /studio and
// /editor), so a Casperaki 64 subscription opens the Studio too.
//
// A Casperaki-only account (entitlements.c64 false) is not a Casperaki 64 login: it has no parent controls, so it is
// left out of c64Login (MAKE's guard, the household's helper model, class plays), and is never sent to Casperaki 64's
// parent server, which does not know it.

import { isIP } from 'node:net';

import { Router, type Request, type RequestHandler, type Response } from 'express';

import { gatewayLogin } from './demoAuth.js';
import { buildCookie, readCookie } from './middleware.js';
import { MAKE_COOKIE, visitorAddress, type C64BridgeConfig } from './c64Bridge.js';
import { gatewayUser } from './gatewayAuth.js';

/** casperaki.com's accounts session cookie, set by the accounts server through the forward (not the brain's own
 *  casperaki_session, which the demo sign-in and OIDC use). */
export const ACCOUNTS_COOKIE = 'casperaki_account';
export const SITE_HEADER = 'x-casperaki-site';
export const SITE = 'casperaki';
/** How long an answer of the session check is used before asking again (short: a new subscription shows at once). */
export const SESSION_CHECK_MS = 10_000;

export type Kind = 'pupil' | 'teacher' | 'parent' | 'child';
/** What a login may use (casperaki64's docs/schools.md): c64 casperaki64.com's programs; casperaki all of casperaki.com's
 *  paid programs (the Studio, make·music, make·words); make MAKE on casperaki.com (c64 || casperaki). */
export interface Entitlements { readonly c64: boolean; readonly casperaki: boolean; readonly make: boolean }
/** An app account a request is signed in as (the bridge's or the accounts session's), with what it may use. */
export interface AppAccount {
  readonly login: string;
  readonly kind: Kind;
  readonly name: string;
  readonly entitlements: Entitlements;
  /** Where the login came from. */
  readonly via: 'bridge' | 'accounts';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** casperaki.com's own accounts session (set by the accounts attach); undefined without one. */
      account?: AppAccount;
    }
  }
}

export interface AccountsConfig {
  readonly accountsUrl: string;
  readonly clientIp: C64BridgeConfig['clientIp'];
}

/** BRAIN_ACCOUNTS: "1" turns casperaki.com's own accounts on, "0" leaves them off; it must be one of the two when set.
 *  On, it needs the MAKE bridge's settings (the accounts server's address and how to read the visitor's address). */
export function accountsFromEnv(env: NodeJS.ProcessEnv, bridge: C64BridgeConfig | null): AccountsConfig | null {
  const v = env.BRAIN_ACCOUNTS;
  if (v === undefined || v === '' || v === '0') return null;
  if (v !== '1') throw new Error(`BRAIN_ACCOUNTS must be 1 (casperaki.com's own accounts on) or 0, not ${v}`);
  if (!bridge) throw new Error("BRAIN_ACCOUNTS=1 needs the MAKE bridge's settings (BRAIN_C64_ACCOUNTS_URL, BRAIN_C64_BRIDGE_KEY, BRAIN_C64_CLIENT_IP, BRAIN_C64_URL): the accounts are in Casperaki 64's accounts server");
  return { accountsUrl: bridge.accountsUrl, clientIp: bridge.clientIp };
}

const LOGIN = /^[ptcf]\.[a-z0-9._-]{1,62}$/u;
const KINDS: readonly Kind[] = ['pupil', 'teacher', 'parent', 'child'];
/** A login's kind from its first letter (the bridge's answers name no kind). */
export function kindOfLogin(login: string): Kind {
  return ({ p: 'pupil', t: 'teacher', c: 'child', f: 'parent' } as const)[login[0] as 'p' | 't' | 'c' | 'f'];
}

/** The entitlements in an answer of the accounts server, or null when they are not two booleans. */
export function readEntitlements(v: unknown): Entitlements | null {
  if (typeof v !== 'object' || v === null) return null;
  const { c64, casperaki, make } = v as Record<string, unknown>;
  return typeof c64 === 'boolean' && typeof casperaki === 'boolean' && typeof make === 'boolean' ? { c64, casperaki, make } : null;
}

/** The app account a request is signed in as: the bridge's, else the accounts session's; none with a gateway login. */
export function appAccount(req: Request): AppAccount | null {
  if (gatewayLogin(req)) return null;
  if (req.c64) return { login: req.c64.login, kind: kindOfLogin(req.c64.login), name: req.c64.name, entitlements: req.c64.entitlements, via: 'bridge' };
  return req.account ?? null;
}

/** Path segments a forwarded address may have (no dots-only segment, no encoded characters, no empty segment). */
const FORWARD_PATH = /^\/api\/accounts\/((?:[A-Za-z0-9_~-][A-Za-z0-9._~-]*)(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*)$/u;
const PASS_IN = ['content-type', 'accept', 'accept-language', 'user-agent', 'origin', 'cookie'] as const;
const PASS_OUT = ['content-type', 'cache-control', 'location', 'retry-after'] as const;

/** The session checks' answers, by cookie value and then visitor address, shared by the forward and the attach: a
 *  cookie's answers are dropped whenever its account is asked or changed through the forward (signing in or out, a
 *  subscription the account page waits for), so the next /api request asks afresh. */
export class SessionAnswers {
  private readonly byCookie = new Map<string, Map<string, { at: number; who: Omit<AppAccount, 'via'> | null }>>();
  get(cookie: string, ip: string) {
    return this.byCookie.get(cookie)?.get(ip);
  }
  set(cookie: string, ip: string, v: { at: number; who: Omit<AppAccount, 'via'> | null }, now: number) {
    if (this.byCookie.size > 10_000) {
      for (const [c, m] of this.byCookie) {
        for (const [i, x] of m) if (now - x.at >= SESSION_CHECK_MS) m.delete(i);
        if (!m.size) this.byCookie.delete(c);
      }
    }
    let m = this.byCookie.get(cookie);
    if (!m) this.byCookie.set(cookie, (m = new Map()));
    m.set(ip, v);
  }
  forget(cookie: string | undefined) {
    if (cookie) this.byCookie.delete(cookie);
  }
}

/** The accounts server's public API on casperaki.com, at /api/accounts/ (see the top). Mount before any body parser. */
export function createAccountsForward(cfg: AccountsConfig, deps: { fetch?: typeof fetch; answers?: SessionAnswers } = {}): Router {
  const fetchImpl = deps.fetch ?? fetch;
  const router = Router();
  router.use('/api/accounts', async (req, res, next) => {
    try {
      const q = req.originalUrl.indexOf('?');
      const path = q < 0 ? req.originalUrl : req.originalUrl.slice(0, q);
      const m = FORWARD_PATH.exec(path);
      if (!m) return res.status(404).json({ error: 'not_found', message: `No such address of the accounts: ${path.slice(0, 200)}` });
      const ip = visitorAddress(req, cfg.clientIp);
      if (!ip) return res.status(400).json({ error: 'no_address', message: "The visitor's address could not be read (it must be exactly one IP address)." });
      const headers: Record<string, string> = {};
      for (const h of PASS_IN) {
        const v = req.headers[h];
        if (typeof v === 'string') headers[h] = v;
      }
      headers[SITE_HEADER] = SITE;
      headers['x-c64-client-ip'] = ip;
      let body: Buffer | undefined;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req as AsyncIterable<Buffer>) {
          size += c.length;
          if (size > 1_000_000) return res.status(413).json({ error: 'too_large', message: 'That is too much to send to the accounts.' });
          chunks.push(c);
        }
        body = Buffer.concat(chunks);
      }
      let r: globalThis.Response;
      try {
        r = await fetchImpl(`${cfg.accountsUrl}/api/${m[1]}${q < 0 ? '' : req.originalUrl.slice(q)}`, {
          method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15_000),
        });
      } catch (e) {
        return res.status(502).json({ error: 'accounts_unreachable', message: `Casperaki 64's accounts server (${cfg.accountsUrl}) cannot be reached: ${(e as Error).message}` });
      }
      deps.answers?.forget(readCookie(req, ACCOUNTS_COOKIE));
      res.status(r.status);
      for (const h of PASS_OUT) {
        const v = r.headers.get(h);
        if (v !== null) res.setHeader(h, v);
      }
      const cookies = r.headers.getSetCookie();
      // A new accounts session in this browser (signing in here) ends a MAKE bridge login left in it, which would
      // otherwise win (see the top).
      if (cookies.some((c) => c.startsWith(`${ACCOUNTS_COOKIE}=`)) && readCookie(req, MAKE_COOKIE)) cookies.push(buildCookie(MAKE_COOKIE, '', 0));
      if (cookies.length) res.setHeader('set-cookie', cookies);
      return res.send(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      return next(e);
    }
  });
  return router;
}

/** The answer of the session check for a cookie, as an account; null for none (404) or a pupil away from school. */
export async function checkSession(cfg: AccountsConfig, fetchImpl: typeof fetch, cookie: string, ip: string): Promise<Omit<AppAccount, 'via'> | null> {
  let r: globalThis.Response;
  try {
    r = await fetchImpl(`${cfg.accountsUrl}/internal/session`, {
      headers: { 'x-c64-session': cookie, 'x-c64-client-ip': ip, [SITE_HEADER]: SITE, accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    throw new Error(`Casperaki 64's accounts server (${cfg.accountsUrl}) cannot be reached: ${(e as Error).message}`);
  }
  const text = await r.text();
  if (r.status === 404) return null;
  if (r.status === 403 && (JSON.parse(text) as { reason?: unknown }).reason === 'away') return null;
  if (r.status !== 200) throw new Error(`Casperaki 64's accounts server answered ${r.status} to a session check: ${text.slice(0, 300)}`);
  const b = JSON.parse(text) as Record<string, unknown>;
  const entitlements = readEntitlements(b.entitlements);
  if (typeof b.login !== 'string' || !LOGIN.test(b.login) || !KINDS.includes(b.kind as Kind) || typeof b.name !== 'string' || !b.name || !entitlements) {
    throw new Error(`Casperaki 64's accounts server named an unusable session (it needs login, kind, name and entitlements): ${text.slice(0, 300)}`);
  }
  return { login: b.login, kind: b.kind as Kind, name: b.name, entitlements };
}

/** Sets req.account from the c64_session cookie (see the top). Not asked for a gateway login or a bridge login, which
 *  come first. Never blocks a request without the cookie; a check that cannot be made is a 502, never read as signed
 *  in or as signed out. */
export function attachAccountSession(cfg: AccountsConfig, deps: { fetch?: typeof fetch; now?: () => number; answers?: SessionAnswers } = {}): RequestHandler {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const known = deps.answers ?? new SessionAnswers();
  return async (req, res, next) => {
    if (gatewayLogin(req) || req.c64) return next();
    // The accounts' own addresses are forwarded as they are (signing in must work whatever the cookie says).
    if (req.originalUrl.startsWith('/api/accounts/')) return next();
    const cookie = readCookie(req, ACCOUNTS_COOKIE);
    if (!cookie) return next();
    const ip = visitorAddress(req, cfg.clientIp);
    if (!ip || isIP(ip) === 0) return res.status(400).json({ error: 'no_address', message: "The visitor's address could not be read (it must be exactly one IP address)." });
    const t = now();
    let hit = known.get(cookie, ip);
    if (!hit || t - hit.at >= SESSION_CHECK_MS) {
      try {
        hit = { at: t, who: await checkSession(cfg, fetchImpl, cookie, ip) };
      } catch (e) {
        return res.status(502).json({ error: 'accounts_error', message: (e as Error).message });
      }
      known.set(cookie, ip, hit, t);
    }
    if (hit.who) req.account = { ...hit.who, via: 'accounts' };
    next();
  };
}

/** What /api/auth/me adds for an app account. */
export function accountJson(a: AppAccount) {
  return { login: a.login, kind: a.kind, via: a.via, entitlements: a.entitlements };
}

export const SUBSCRIPTION_NEEDED = {
  error: 'subscription_needed',
  message: 'A Casperaki subscription is needed for this.',
} as const;

/** Addresses an app account without entitlements.make may still use (under /api): signing in and out, its
 *  account, and MAKE's guard. */
const FREE = [/^\/auth\//u, /^\/accounts\//u, /^\/parent\//u];

/** 402 subscription_needed for an app account without entitlements.make (mount on /api after the sign-in). A
 *  gateway login is never asked. */
export function requireSubscription(): RequestHandler {
  return (req, res, next) => {
    const a = req.user ? appAccount(req) : null;
    if (!a || a.entitlements.make || FREE.some((f) => f.test(req.path))) return next();
    return res.status(402).json({ ...SUBSCRIPTION_NEEDED, kind: a.kind });
  };
}

/** /api/auth's addresses for app accounts, before the sign-in mode's own (they pass on what is not theirs):
 *    GET  /me      an app account's user, with `account` (accountJson)
 *  and with casperaki.com's own accounts (cfg):
 *    GET  /login   without a user: the sign-in page (/sign-in?return_to=...)
 *    POST /logout  an accounts session: signed out at the accounts server (its cookie cleared); a bridge login: the
 *                  brain's own cookie for it cleared */
export function accountsAuthRouter(cfg: AccountsConfig | null, deps: { isAdmin: (email: string) => boolean; fetch?: typeof fetch; returnPath: (raw: unknown) => string }): Router {
  const fetchImpl = deps.fetch ?? fetch;
  const r = Router();
  r.get('/me', (req, res, next) => {
    const a = appAccount(req);
    if (!req.user || !a) return next();
    res.json({ id: req.user.id, email: req.user.email, name: req.user.name, isAdmin: deps.isAdmin(req.user.email), account: accountJson(a) });
  });
  if (!cfg) return r;
  r.get('/login', (req, res, next) => {
    if (req.user) return next();
    res.redirect(`/sign-in?return_to=${encodeURIComponent(deps.returnPath(req.query.return_to))}`);
  });
  r.post('/logout', async (req: Request, res: Response, next) => {
    try {
      const a = appAccount(req);
      if (!a) return next();
      const cookies: string[] = [];
      if (a.via === 'accounts') {
        const ip = visitorAddress(req, cfg.clientIp);
        if (!ip) return res.status(400).json({ error: 'no_address', message: "The visitor's address could not be read (it must be exactly one IP address)." });
        const headers: Record<string, string> = { 'content-type': 'application/json', [SITE_HEADER]: SITE, 'x-c64-client-ip': ip, cookie: req.headers.cookie ?? '' };
        if (typeof req.headers.origin === 'string') headers.origin = req.headers.origin;
        let out: globalThis.Response;
        try {
          out = await fetchImpl(`${cfg.accountsUrl}/api/signout`, { method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(5000) });
        } catch (e) {
          return res.status(502).json({ error: 'accounts_unreachable', message: `Casperaki 64's accounts server (${cfg.accountsUrl}) cannot be reached: ${(e as Error).message}` });
        }
        const text = await out.text();
        if (!out.ok) return res.status(502).json({ error: 'accounts_error', message: `Casperaki 64's accounts server answered ${out.status} to signing out: ${text.slice(0, 300)}` });
        cookies.push(...out.headers.getSetCookie());
      } else {
        // A MAKE bridge login: this brain's own cookie only (signing out of Casperaki 64 itself is on casperaki64.com).
        cookies.push(buildCookie(MAKE_COOKIE, '', 0));
      }
      res.setHeader('set-cookie', cookies);
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });
  return r;
}

/** For a sign-in mode whose own users are not app accounts (the demo sign-in): the app account's user (the MAKE
 *  bridge's login, else the accounts session's), gateway:<login> as with BRAIN_GATEWAY_LOGIN=1, when the mode named
 *  none and the gateway names no login. (Until 2026-12-29 the bridge's logins got no user here, so on datigator's
 *  BRAIN_DEMO_LOGIN=gateway a pupil or child sent to MAKE could not keep a song: every song address answered 401.) */
export function attachAccountUser(): RequestHandler {
  return (req, _res, next) => {
    const a = req.user ? null : appAccount(req);
    if (a) req.user = { ...gatewayUser(a.login, a.name), accessToken: '' };
    next();
  };
}
