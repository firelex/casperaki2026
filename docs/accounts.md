# casperaki.com's own accounts: sign-up, sign-in and the subscription

Owner, 2026-12-29: one account service for casperaki64.com and casperaki.com (Casperaki 64's accounts server,
firelex/casperaki64 `apps/schools`), with SendGrid mail, Cloudflare Turnstile and Stripe as jeffhub.ai has them. People
sign up on casperaki.com for a Casperaki account; a Casperaki 64 family's parent signs in here with the same email and
password. The accounts server's side (its API, the session check, billing, the Stripe stand-in and its own settings) is
written down in casperaki64's `docs/schools.md`, "Billing and the two sites". This page is casperaki2026's side: the
brain (`apps/brain/src/auth/accounts.ts`) and the web app's pages (`apps/web/src/pages/account/`).

## How a request flows

```
browser ── casperaki.com ──> gateway (app "casperaki", open) ──> brain 127.0.0.1:16500
                                                                   ├─ /api/accounts/<rest> ──> accounts server 127.0.0.1:8811 /api/<rest>
                                                                   └─ every other /api: the session check
                                                                        GET /internal/session ──> accounts server
```

- **The forward.** The brain sends `/api/accounts/<rest>` (with its query and its body untouched) to
  `<BRAIN_C64_ACCOUNTS_URL>/api/<rest>`. It passes in only Cookie, Content-Type, Accept, Accept-Language, User-Agent
  and Origin (the accounts server checks the Origin against `SCHOOLS_CASPERAKI_SITE`), and adds `X-Casperaki-Site:
  casperaki` and the visitor's address in `X-C64-Client-IP` (read as `BRAIN_C64_CLIENT_IP` says: the last
  X-Forwarded-For entry on datigator). Anything else a visitor sends, a forged `X-Casperaki-Site`, `X-C64-Client-IP`,
  `X-C64-Session` or `X-Gateway-Login` included, never reaches the accounts server. The answer comes back with its
  status, its cookies (`casperaki_account`, casperaki.com's own session cookie) and its Content-Type, Cache-Control,
  Location and Retry-After. Only plain path segments are forwarded (no dot segments, no encoded characters), so
  nothing outside the public API (`/internal/`) can be reached.
- **The session check.** On every other `/api` request with a `casperaki_account` cookie, the brain asks the accounts
  server who it is (`GET /internal/session`, `X-C64-Session` and `X-C64-Client-IP`): the login (`f.<id>`), its kind,
  its name and what it may use (`entitlements: {c64, casperaki, make}`). An answer is used for at most 10 seconds,
  and is dropped at once whenever the account is asked or changed through the forward (signing in or out, the account
  page waiting for Stripe), so a new subscription opens straight away. A check that cannot be made is a 502, never
  read as signed in or signed out.

## Which login a request is

The first that applies:

1. **The gateway's** (`X-Gateway-Login`, the owner's household): untouched. With `BRAIN_GATEWAY_LOGIN=1` it is the user
   `gateway:<login>`; with `BRAIN_DEMO_LOGIN=gateway` it is offered the demo account. Never a subscription check.
2. **The MAKE bridge's** (`c64_make`, from casperaki64.com's desktop: `src/auth/c64Bridge.ts`). It wins over the
   accounts session, because it is the latest hand-over in that browser: a child sent from Casperaki 64 is never taken
   for the parent signed in here. Signing in here clears it.
3. **casperaki.com's accounts session** (`casperaki_account`).

For 2 and 3 the brain's user is `gateway:<login>` (as the bridge's has been, so a family's songs are the same however
they arrive), named with the account's name. With the demo sign-in, bridge logins stay as before (no user); an
accounts session becomes the user.

- **What it may use: `entitlements.make`** (a Casperaki or a Casperaki 64 subscription, or a school login). Without it,
  every `/api` address but `/api/auth/`, `/api/accounts/` and `/api/parent/` answers
  `402 {error: "subscription_needed", message, kind}`, and `/api/auth/me` still answers, with `account: {login, kind,
  via, entitlements}`, so the web app shows the subscribe page instead of the paid pages.
- **`entitlements.casperaki` on its own is not checked.** make·music is the Studio's own pages and song addresses
  (MAKE's desk opens `/studio` and `/editor`), so nothing tells the Studio apart from make·music: a Casperaki 64
  subscription opens the Studio too. Making them two things would need make·music to have its own pages.
- **A Casperaki-only account has no parent controls.** It is a Casperaki 64 login (`c64Login`: MAKE's guard
  `/api/parent/`, the household's helper model, the class plays) only when `entitlements.c64` is true (a family with a
  Casperaki 64 subscription). A Casperaki-only `f.<id>` is therefore never sent to Casperaki 64's parent server: MAKE's
  bar does not guard it, and its helpers use this brain's own model (`ASSISTANT_LLM_*`).

## The pages (apps/web/src/pages/account)

| Address | What |
| --- | --- |
| `/account/signup` | name, email, password (10 or more), the bot check, the tick "I am 18 or over, and I agree to the terms"; then "check your email" |
| `/account/verify#token=` | the emailed link: confirms the email |
| `/account/signin` (and `/sign-in`) | email and password; Forgotten your password, Create an account; the gateway's Team sign-in; the demo account for those the brain offers it to |
| `/account/forgot`, `/account/reset#token=` | a link to choose a new password, and the new password |
| `/account` | the account holder's page: the subscription (£9.99 a month or £79.99 a year through Stripe Checkout, Manage billing through Stripe's portal), sign out, delete |
| `/account/terms` | the terms for an account and its subscription: a draft for the lawyer, gaps in [brackets] |
| any paid page | the subscribe page, for an app account without `make` (a child or a bridge login: "ask your parent", never prices) |

The site's header has Sign up next to Sign in when the brain has the accounts (`GET /api/auth/ways`), and the account
menu links "Your account" for the holder.

## Settings

The brain's (`~/.config/casperaki/brain.env` on datigator). Required, no defaults: `BRAIN_ACCOUNTS` must be `1` or
`0` when set; `1` needs the MAKE bridge's four settings and either `BRAIN_GATEWAY_LOGIN=1` or `BRAIN_DEMO_LOGIN`
(with OIDC sign-in, or none, the brain does not start).

| Setting | Local stack | datigator |
| --- | --- | --- |
| `BRAIN_ACCOUNTS` | `1` (casperaki64's `scripts/dev.mjs`) | `1` |
| `BRAIN_C64_ACCOUNTS_URL` | `http://127.0.0.1:6473` | `http://127.0.0.1:8811` |
| `BRAIN_C64_CLIENT_IP` | `socket` | `x-forwarded-for-last` |
| `BRAIN_C64_BRIDGE_KEY`, `BRAIN_C64_URL` | as the bridge (casperaki64's docs/schools.md) | as the bridge |
| `BRAIN_DEMO_LOGIN` / `BRAIN_GATEWAY_LOGIN` | `BRAIN_GATEWAY_LOGIN=1` | unchanged (`BRAIN_DEMO_LOGIN=gateway`, check brain.env) |

The accounts server needs, for casperaki.com: `SCHOOLS_CASPERAKI_SITE=https://casperaki.com`,
`SCHOOLS_CASPERAKI_MAIL_FROM`, the Stripe settings and `BILLING_TRIAL_DAYS` (casperaki64's docs/schools.md, with
where each value comes from). No key or secret is kept in the brain for this.

## The gateway and Cloudflare (datigator: to be done by the owner, nothing here changes them)

- **The gateway.** casperaki.com is the gateway's hosted app `casperaki`. A hosted app's paths all go to it, except the
  gateway's own `/_gateway/...` (`gateway/app.py`, `ProxiedApps.hosted`). Visitors without a gateway login reach the
  app only on its `public_paths`, or everywhere when the app is `"open": true`. casperaki64's docs/schools.md records
  `casperaki` as `open: true`; then **nothing needs changing**. Check it once in `~/gateway/gateway.json`
  (`apps[id="casperaki"].open`). If it is not open, `"public_paths": ["/"]` is what sign-up needs: the sign-up and
  sign-in pages are the web app itself (any address: `/account/...`, its `/assets/`, `/landing/`, `/brand/`), and a
  signed-in account then uses the Studio, MAKE and `/api/...` without a gateway login. A shorter list (`/account/`,
  `/api/accounts/`, `/api/auth/`) would let visitors sign up but not use what they paid for. The gateway passes cookies
  both ways and removes any `X-Gateway-Login` a visitor sends; it does not know `X-Casperaki-Site` or
  `X-C64-Client-IP`, which is why the brain removes and sets them itself.
- **Cloudflare Turnstile.** One widget lists both hostnames, `casperaki64.com` and `casperaki.com` (Cloudflare
  dashboard, Turnstile, the widget's hostnames); its keys are the accounts server's `SCHOOLS_TURNSTILE_*`.
- **SendGrid.** casperaki.com as a verified sender (SPF and DKIM) for `SCHOOLS_CASPERAKI_MAIL_FROM`.
- **Stripe** returns to `https://casperaki.com/account?billing=done|cancelled`; the webhook is on casperaki64.com.

## Deploy order

casperaki64 first (the accounts server with its new settings), then casperaki music (this brain with
`BRAIN_ACCOUNTS=1`), as always. Check once: sign up on casperaki.com, confirm the email, see "A subscription is
needed", subscribe, open the Studio; and sign in on casperaki.com as a Casperaki 64 family's parent.
