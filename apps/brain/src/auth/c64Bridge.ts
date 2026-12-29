// apps/brain/src/auth/c64Bridge.ts
//
// The MAKE bridge: how Casperaki 64's accounts in the app (a pupil p.<username>, a teacher t.<id>, a family's child
// c.<username>, a parent f.<id>) reach MAKE (make·music and make·words) on this brain's host. The gateway in front
// names only its own (the household's) logins in X-Gateway-Login; app accounts sign in on casperaki64.com, in its
// accounts server (firelex/casperaki64 apps/schools), so this brain learns their login through a one-time handoff
// (design and security reasoning: casperaki64's docs/schools.md, "MAKE for accounts in the app"):
//
//   GET /api/c64/handoff?code=...   casperaki64.com sends the browser here with a code its accounts server made (60
//        seconds, single use, bound to the login and to the app session it came from). This brain redeems the code with
//        the accounts server over 127.0.0.1 (POST <BRAIN_C64_ACCOUNTS_URL>/internal/make/redeem, with the shared key in
//        X-C64-Bridge-Key and the visitor's address), sets its own cookie c64_make for that login (12 hours, signed with
//        the key under its own label, HttpOnly, SameSite=Lax), and goes on to the MAKE address the code was made for
//        (one of MAKE's own paths only: checked again here, so it can never send the browser elsewhere).
//   every /api request with that cookie: the cookie's signature and expiry are checked, and at most once a minute
//        (per cookie and address) the accounts server is asked whether the app session still stands
//        (/internal/make/alive): signing out on casperaki64.com, a new password, a removed account or an archived class
//        end it (the cookie is then cleared), and a pupil away from school is not named until back at school.
//
// The login it gives (c64Login) is used exactly where a gateway login is: the parent settings MAKE's pages guard with
// (/api/parent/), the household's (or family's) helper model, and, with BRAIN_GATEWAY_LOGIN=1, the user
// (gateway:<login>). It is never the demo account (BRAIN_DEMO_LOGIN=gateway stays for the gateway's own logins). A login
// the gateway names always wins over the cookie.
//
// The accounts server's answers also carry the login's name (shown as the user's name) and what it may use
// (entitlements): a login without entitlements.make (a family whose subscription has ended) gets 402
// subscription_needed from the brain's API (src/auth/accounts.ts), checked again with every session check.
//
// Settings (all four, or none: then there is no bridge):
//   BRAIN_C64_ACCOUNTS_URL  Casperaki 64's accounts server, e.g. http://127.0.0.1:8811 on datigator
//   BRAIN_C64_BRIDGE_KEY    the key shared with it (its SCHOOLS_MAKE_BRIDGE_KEY), at least 32 characters, outside git
//   BRAIN_C64_CLIENT_IP     how to read the visitor's address: x-forwarded-for-last (behind the gateway, as
//                           casperaki64.com's front does) or socket (the local stack)
//   BRAIN_C64_URL           Casperaki 64's site, for the page that says a link has expired

import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

import { Router, type Request, type RequestHandler, type Response } from 'express';

import { readEntitlements, type Entitlements } from './accounts.js';
import { gatewayLogin } from './demoAuth.js';
import { buildCookie, readCookie } from './middleware.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** An app login from the MAKE bridge's cookie (set by attachC64Login); undefined when there is none. */
      c64?: BridgeWho;
    }
  }
}

/** Who a bridge login is, as the accounts server answers it: the login, its school, the name to show and what it may
 *  use (casperaki64's docs/schools.md, "The session check"; src/auth/accounts.ts holds back what it may not). */
export interface BridgeWho { login: string; schoolId: string | null; name: string; entitlements: Entitlements }

export const MAKE_COOKIE = 'c64_make';
/** How long this brain's cookie for an app login lasts (a pupil's app session lasts as long). */
export const MAKE_SESSION_MS = 12 * 60 * 60 * 1000;
/** How long an answer from the accounts server about a session is used before asking again. */
export const ALIVE_MS = 60_000;

/** The Casperaki 64 login of a request: the gateway's (the household's), else the bridge's app login, else
 *  casperaki.com's own accounts session's when it is a Casperaki 64 account (entitlements.c64: a family with a
 *  Casperaki 64 subscription, its children, a school login), else null. A Casperaki-only account is not one: it has no
 *  parent controls, and Casperaki 64's parent server is never asked about it (src/auth/accounts.ts). */
export function c64Login(req: Request): string | null {
  return gatewayLogin(req) ?? req.c64?.login ?? (req.account?.entitlements.c64 ? req.account.login : null);
}

/** {name, entitlements} of an answer of the accounts server about a bridge login, or null when they are unusable. */
function whoParts(b: Record<string, unknown>): { name: string; entitlements: Entitlements } | null {
  const entitlements = readEntitlements(b.entitlements);
  return typeof b.name === 'string' && b.name !== '' && entitlements ? { name: b.name, entitlements } : null;
}

export interface C64BridgeConfig {
  readonly accountsUrl: string;
  readonly key: string;
  readonly clientIp: 'x-forwarded-for-last' | 'socket';
  readonly c64Url: string;
}

const LOGIN = /^[ptcf]\.[a-z0-9._-]{1,62}$/u;
/** MAKE's own addresses, as casperaki64's accounts server allows them (apps/schools/server/make.ts). */
const MAKE_PATH = /^\/(make|schools)(\/[A-Za-z0-9._~\-/]*)?(\?[A-Za-z0-9._~\-=&%+]*)?(#[A-Za-z0-9._~\-/=&%+]*)?$/u;

export function isMakePath(to: unknown): to is string {
  return typeof to === 'string' && to.length <= 300 && MAKE_PATH.test(to) && !to.includes('//');
}

/** The bridge's settings from the environment: all four or none (null); anything in between is an error naming it. */
export function c64BridgeFromEnv(env: NodeJS.ProcessEnv): C64BridgeConfig | null {
  const names = ['BRAIN_C64_ACCOUNTS_URL', 'BRAIN_C64_BRIDGE_KEY', 'BRAIN_C64_CLIENT_IP'] as const;
  const set = names.filter((n) => env[n]);
  if (!set.length) return null;
  const missing = names.filter((n) => !env[n]);
  if (missing.length) throw new Error(`The MAKE bridge for Casperaki 64's app accounts needs ${missing.join(' and ')} as well as ${set.join(' and ')}`);
  if (!env.BRAIN_C64_URL) throw new Error("The MAKE bridge needs BRAIN_C64_URL (Casperaki 64's site, for the page that says a link has expired)");
  const key = env.BRAIN_C64_BRIDGE_KEY!;
  if (key.length < 32) throw new Error('BRAIN_C64_BRIDGE_KEY must be at least 32 characters (a long random key)');
  const clientIp = env.BRAIN_C64_CLIENT_IP!;
  if (clientIp !== 'x-forwarded-for-last' && clientIp !== 'socket') throw new Error(`BRAIN_C64_CLIENT_IP must be x-forwarded-for-last or socket, not ${clientIp}`);
  const accountsUrl = env.BRAIN_C64_ACCOUNTS_URL!.replace(/\/$/u, '');
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/u.test(accountsUrl)) throw new Error(`BRAIN_C64_ACCOUNTS_URL must be the accounts server on this computer (http://127.0.0.1:<port>), not ${accountsUrl}`);
  return { accountsUrl, key, clientIp, c64Url: env.BRAIN_C64_URL.replace(/\/$/u, '') };
}

interface Payload { l: string; s: string; e: number }

function sign(key: string, body: string): string {
  return createHmac('sha256', key).update(`casperaki-make-session\n${body}`).digest('base64url');
}

/** The cookie's value for an app login on app session `session` (the accounts server's handle), until `expires`. */
export function makeCookieValue(key: string, p: Payload): string {
  const body = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${body}.${sign(key, body)}`;
}

/** The cookie's payload when its signature is this brain's and it has not expired; null otherwise. */
export function readMakeCookie(key: string, value: string | undefined, now: number): Payload | null {
  if (!value) return null;
  const dot = value.indexOf('.');
  if (dot < 0) return null;
  const body = value.slice(0, dot);
  const got = Buffer.from(value.slice(dot + 1));
  const want = Buffer.from(sign(key, body));
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
  if (typeof p.l !== 'string' || !LOGIN.test(p.l) || typeof p.s !== 'string' || typeof p.e !== 'number' || p.e < now) return null;
  return p;
}

/** The visitor's address (as casperaki64.com's front reads it), or null when it is not exactly one valid IP address. */
export function visitorAddress(req: Request, how: C64BridgeConfig['clientIp']): string | null {
  let ip: string | undefined;
  if (how === 'socket') ip = req.socket.remoteAddress;
  else {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff !== 'string') return null;
    ip = xff.split(',').at(-1)!.trim();
  }
  if (typeof ip !== 'string' || isIP(ip) === 0) return null;
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(ip);
  return m ? m[1]! : ip;
}

function page(res: Response, status: number, words: string, c64Url: string) {
  const esc = (s: string) => s.replace(/[&<>"]/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  res.status(status).setHeader('cache-control', 'no-store').type('html').send(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MAKE</title>`
    + `<body style="font-family: system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.5">`
    + `<h1>MAKE</h1><p>${esc(words)}</p><p><a href="${esc(c64Url)}/64/">Back to Casperaki 64</a></p></body>`,
  );
}

export function createC64Bridge(cfg: C64BridgeConfig, deps: { fetch?: typeof fetch; now?: () => number } = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  /** Answers about sessions, by cookie value and address: who it is, or null for a pupil away from school. */
  const alive = new Map<string, { at: number; who: BridgeWho | null }>();

  const ask = async (path: 'redeem' | 'alive', body: Record<string, unknown>) => {
    let r: globalThis.Response;
    try {
      r = await fetchImpl(`${cfg.accountsUrl}/internal/make/${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-c64-bridge-key': cfg.key }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      throw new Error(`Casperaki 64's accounts server (${cfg.accountsUrl}) cannot be reached: ${(e as Error).message}`);
    }
    const text = await r.text();
    return { status: r.status, body: JSON.parse(text) as Record<string, unknown>, text };
  };

  const router = Router();
  router.get('/api/c64/handoff', async (req, res, next) => {
    try {
      res.setHeader('referrer-policy', 'no-referrer');
      const code = req.query.code;
      if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(code)) return page(res, 400, 'This link to MAKE is not complete. Go back to Casperaki 64 and open MAKE again.', cfg.c64Url);
      const ip = visitorAddress(req, cfg.clientIp);
      if (!ip) return res.status(400).type('text').send("The visitor's address could not be read (it must be exactly one IP address).\n");
      const r = await ask('redeem', { code, ip });
      if (r.status === 404) return page(res, 410, 'This link to MAKE has expired or was used already. Go back to Casperaki 64 and open MAKE again.', cfg.c64Url);
      if (r.status === 403) return page(res, 403, String(r.body.error), cfg.c64Url);
      if (r.status !== 200) throw new Error(`Casperaki 64's accounts server answered ${r.status} to a MAKE handoff: ${r.text.slice(0, 300)}`);
      const { login, schoolId, session, to } = r.body;
      const parts = whoParts(r.body);
      if (typeof login !== 'string' || !LOGIN.test(login) || typeof session !== 'string' || (schoolId !== null && typeof schoolId !== 'string') || !isMakePath(to) || !parts) {
        throw new Error(`Casperaki 64's accounts server named an unusable MAKE handoff: ${r.text.slice(0, 300)}`);
      }
      const value = makeCookieValue(cfg.key, { l: login, s: session, e: now() + MAKE_SESSION_MS });
      alive.set(`${value}|${ip}`, { at: now(), who: { login, schoolId: schoolId as string | null, ...parts } });
      res.setHeader('Set-Cookie', buildCookie(MAKE_COOKIE, value, Math.floor(MAKE_SESSION_MS / 1000)));
      res.setHeader('cache-control', 'no-store');
      return res.redirect(303, to);
    } catch (e) {
      return next(e);
    }
  });

  /** Sets req.c64 from the cookie (see the top). Never blocks a request without the cookie; a session check that cannot
   *  be made is an error (502), never read as signed in or as signed out. */
  const attach: RequestHandler = async (req, res, next) => {
    const value = readCookie(req, MAKE_COOKIE);
    if (!value) return next();
    const p = readMakeCookie(cfg.key, value, now());
    const clear = () => res.append('Set-Cookie', buildCookie(MAKE_COOKIE, '', 0));
    if (!p) {
      clear();
      return next();
    }
    const ip = visitorAddress(req, cfg.clientIp);
    if (!ip) return res.status(400).json({ error: 'no_address', message: "The visitor's address could not be read (it must be exactly one IP address)." });
    const k = `${value}|${ip}`;
    const t = now();
    let known = alive.get(k);
    if (!known || t - known.at >= ALIVE_MS) {
      let r;
      try {
        r = await ask('alive', { login: p.l, session: p.s, ip });
      } catch (e) {
        return res.status(502).json({ error: 'accounts_unreachable', message: (e as Error).message });
      }
      if (r.status === 404) {
        alive.delete(k);
        clear();
        return next();
      }
      if (r.status !== 200 && r.status !== 403) return res.status(502).json({ error: 'accounts_error', message: `Casperaki 64's accounts server answered ${r.status} to a session check: ${r.text.slice(0, 300)}` });
      const { login, schoolId } = r.body;
      const parts = r.status === 200 ? whoParts(r.body) : null;
      if (r.status === 200 && (login !== p.l || (schoolId !== null && typeof schoolId !== 'string') || !parts)) return res.status(502).json({ error: 'accounts_error', message: `Casperaki 64's accounts server named an unusable session (it needs login, name, schoolId and entitlements): ${r.text.slice(0, 300)}` });
      known = { at: t, who: parts ? { login: p.l, schoolId: schoolId as string | null, ...parts } : null };
      if (alive.size > 10_000) for (const [key, v] of alive) if (t - v.at >= ALIVE_MS) alive.delete(key);
      alive.set(k, known);
    }
    if (known.who) req.c64 = known.who;
    next();
  };

  return { router, attach };
}
