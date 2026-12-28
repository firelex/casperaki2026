// Casperaki 64's parent settings for MAKE (make·words and make·music): the page's suiteGuard (firelex/casperaki64
// packages/suite) asks here once a minute, and this asks Casperaki 64's parent server (BRAIN_PARENT_URL) as the login
// the gateway names, the way casperaki code's and chess's servers do. MAKE's pages are on another address than the
// parent page (casperaki.com, the parent page on the gateway's own), so the page cannot ask the parent server itself.
//   GET  /api/parent/who   { login }: the Casperaki 64 login the gateway names, or null for anyone else (casperaki.com
//                          is public too: only Casperaki 64's logins are guarded), so the page knows whether to guard
//   GET  /api/parent/me    the login's state: its settings, minutes left today, what is blocked
//   POST /api/parent/tick  counts a minute in MAKE (when it may be used) and answers the same
// The login is the gateway's (the household's) or an app account's from the MAKE bridge (src/auth/c64Bridge.ts).
// 401 without either (only Casperaki 64's logins have parent settings); 503 when BRAIN_PARENT_URL is not set;
// 502 when the parent server cannot be reached or answers with an error (its message is passed on).

import { Router, type Request, type Response } from 'express';

import { c64Login } from '../auth/c64Bridge.js';

export function createParentRouter(deps: { readonly parentUrl: string | undefined; readonly fetch?: typeof fetch }): Router {
  const router = Router();
  const fetchImpl = deps.fetch ?? fetch;
  const pass = (method: 'GET' | 'POST', path: string) => async (req: Request, res: Response) => {
    if (!deps.parentUrl) return res.status(503).json({ error: 'no_parent_server', message: 'This server was not told where Casperaki 64\'s parent server is (BRAIN_PARENT_URL).' });
    const login = c64Login(req);
    if (!login) return res.status(401).json({ error: 'no_gateway_login', message: 'Not signed in to Casperaki 64: the gateway names no login, and there is no app login from the MAKE bridge.' });
    let r: globalThis.Response;
    try {
      r = await fetchImpl(`${deps.parentUrl.replace(/\/$/u, '')}${path}`, {
        method,
        headers: { 'X-Gateway-Login': login, 'Content-Type': 'application/json', accept: 'application/json' },
        body: method === 'POST' ? JSON.stringify({ app: 'make' }) : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (e) {
      return res.status(502).json({ error: 'parent_server_unreachable', message: `Casperaki 64's parent server cannot be reached: ${(e as Error).message}` });
    }
    const text = await r.text();
    if (!r.ok) return res.status(502).json({ error: 'parent_server_error', message: `Casperaki 64's parent server answered ${r.status}: ${text.slice(0, 300)}` });
    return res.type('application/json').send(text);
  };
  router.get('/api/parent/who', (req, res) => {
    res.json({ login: c64Login(req) });
  });
  router.get('/api/parent/me', pass('GET', '/api/me'));
  router.post('/api/parent/tick', pass('POST', '/api/tick'));
  return router;
}
