// apps/web/src/api/auth.ts
//
// Auth endpoints on the brain. me()/logout() go through the shared
// BrainClient (so 401 surfaces as a BrainError with .status). loginUrl()
// is a plain string the browser navigates to (full-page redirect to the
// OIDC provider), so it does NOT use fetch.
import type { Entitlements } from './accounts';
import { defaultBrainClient } from './client';

/** An app account the user is signed in as (casperaki.com's own accounts, or Casperaki 64's through the MAKE bridge):
 *  absent for the gateway's (the household's) logins, the demo account and OIDC users, who have no subscription check. */
export interface MeAccount {
  readonly login: string;
  readonly kind: 'parent' | 'child' | 'pupil' | 'teacher';
  readonly via: 'accounts' | 'bridge';
  readonly entitlements: Entitlements;
}

export interface MeResponse {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  /** May browse the sound catalog (BRAIN_ADMIN_EMAILS on the brain). */
  readonly isAdmin: boolean;
  readonly account?: MeAccount;
}

export const auth = {
  me: () => defaultBrainClient.get<MeResponse>('/api/auth/me'),
  /** The demo sign-in (brain BRAIN_DEMO_LOGIN=1): sets the session cookie or fails with 401. */
  demoLogin: (email: string, password: string) => defaultBrainClient.post<{ ok: true }>('/api/auth/login', { email, password }),
  /** Whether the sign-in page offers the demo account to this visitor (brain BRAIN_DEMO_LOGIN=gateway: gateway logins only). */
  demoAvailable: () => defaultBrainClient.get<{ available: boolean }>('/api/auth/demo'),
  /** The sign-in page's ways for this visitor: the demo account, and casperaki.com's own accounts (BRAIN_ACCOUNTS=1). */
  ways: () => defaultBrainClient.get<{ demo: boolean; accounts: boolean }>('/api/auth/ways'),
  logout: () => defaultBrainClient.post<{ ok: true }>('/api/auth/logout', {}),
  loginUrl: (returnTo?: string): string => {
    const q = returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : '';
    return `/api/auth/login${q}`;
  },
};
