// apps/brain/src/auth/gatewayAuth.ts
//
// Gateway sign-in (BRAIN_GATEWAY_LOGIN=1): the brain trusts the login a gateway in front of it names in the
// X-Gateway-Login header, as casperaki code and chess do. For Casperaki 64 on one computer (its scripts/dev.mjs), where
// a stand-in gateway signs everyone in as "local": no auth service, no password, no cookie. Only safe where the brain
// listens on 127.0.0.1 behind a gateway that strips any copy of the header a visitor sends.
//
// The user is gateway:<login>, with the email <login>@casperaki64.local (an admin when BRAIN_ADMIN_EMAILS lists it).
// Signing in and out happens at the gateway: /api/auth/login sends the browser back where it came from when the
// gateway names a login, and says so otherwise.

import { Router, type RequestHandler } from 'express';

import { appAccount } from './accounts.js';
import { demoReturnPath, gatewayLogin } from './demoAuth.js';

/** The user of a login: gateway:<login>, named `name` when the accounts server gave one (app accounts), else the login. */
export const gatewayUser = (login: string, name?: string) => ({ id: `gateway:${login}`, email: `${login}@casperaki64.local`, name: name ?? login });

export function attachGatewayUser(): RequestHandler {
  return (req, _res, next) => {
    // The gateway's login, or an app account's (the MAKE bridge's, c64Bridge.ts, or casperaki.com's own accounts
    // session, accounts.ts): the same user either way, with the account's name.
    const gw = gatewayLogin(req);
    const app = gw ? null : appAccount(req);
    if (gw) req.user = { ...gatewayUser(gw), accessToken: '' };
    else if (app) req.user = { ...gatewayUser(app.login, app.name), accessToken: '' };
    next();
  };
}

export function gatewayAuthRouter(deps: { isAdmin: (email: string) => boolean }): Router {
  const r = Router();
  r.get('/login', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'The gateway in front of this brain names no login: sign in there.' });
    res.redirect(demoReturnPath(req.query.return_to));
  });
  r.post('/logout', (_req, res) => {
    res.status(409).json({ error: 'You are signed in through the gateway: sign out there.' });
  });
  r.get('/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in' });
    res.json({ id: req.user.id, email: req.user.email, name: req.user.name, isAdmin: deps.isAdmin(req.user.email) });
  });
  return r;
}
