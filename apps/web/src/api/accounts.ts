// apps/web/src/api/accounts.ts
//
// casperaki.com's own accounts: the brain forwards /api/accounts/<path> to Casperaki 64's accounts server's
// /api/<path> (apps/brain/src/auth/accounts.ts; the calls are listed in casperaki64's docs/schools.md, "Billing and the
// two sites"). The session cookie (casperaki_account) is set and cleared by those answers; the brain then knows the
// login from it (/api/auth/me's `account`).
import { defaultBrainClient } from './client';

export type Product = 'c64' | 'casperaki';
export type Interval = 'month' | 'year';

export interface Subscription {
  readonly product: Product;
  readonly interval: Interval;
  readonly status: string;
  readonly usable: boolean;
  readonly currentPeriodEnd: number;
  readonly cancelAtPeriodEnd: boolean;
}

export interface Entitlements {
  readonly c64: boolean;
  readonly casperaki: boolean;
  readonly make: boolean;
}

export interface AccountState {
  readonly login: string;
  readonly name: string;
  readonly email: string;
  readonly verified: boolean;
  /** A Casperaki 64 family (with children), not only a Casperaki account. */
  readonly family: boolean;
  readonly entitlements: Entitlements;
  readonly trialDays: number;
  readonly subscriptions: { readonly c64: Subscription | null; readonly casperaki: Subscription | null };
}

const A = '/api/accounts';
const post = <T = { ok: true }>(path: string, body: unknown = {}) => defaultBrainClient.post<T>(`${A}${path}`, body);

export const accounts = {
  /** What the pages need: Cloudflare Turnstile's site key. */
  public: () => defaultBrainClient.get<{ turnstileSiteKey: string }>(`${A}/public`),
  register: (b: { name: string; email: string; password: string; agree: boolean; turnstile: string }) => post('/account/register', b),
  signIn: (email: string, password: string) => post<{ ok: true; kind: string }>('/signin', { name: email, password }),
  signOut: () => post('/signout'),
  verify: (token: string) => post<{ ok: true; kind: string; next: string }>('/verify', { token }),
  forgot: (email: string, turnstile: string) => post('/account/forgot', { email, turnstile }),
  reset: (token: string, password: string) => post<{ ok: true; next: string }>('/reset', { token, password }),
  account: () => defaultBrainClient.get<AccountState>(`${A}/account`),
  resend: () => post('/account/resend'),
  changePassword: (old: string, next: string) => post('/account/password', { old, new: next }),
  deleteAccount: (password: string) => post('/account/delete', { password }),
  checkout: (product: Product, interval: Interval) => post<{ url: string }>('/billing/checkout', { product, interval }),
  portal: () => post<{ url: string }>('/billing/portal'),
};

/** The prices on the pages (the landing page's; the amounts charged are Stripe's Prices, set on the accounts server). */
export const PRICES: Record<Interval, string> = { month: '£9.99 a month', year: '£79.99 a year' };

/** The emailed links carry their token after #token= (never sent to a server in the address). */
export function tokenFromHash(hash: string): string | null {
  const t = new URLSearchParams(hash.replace(/^#/u, '')).get('token');
  return t && /^[A-Za-z0-9_-]{16,200}$/u.test(t) ? t : null;
}
