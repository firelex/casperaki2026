import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

import { auth } from '../api/auth';
import { useAuth } from '../auth/AuthContext';
import { AccountMenu } from './AccountMenu';
import { reloadsBetween, under } from './crossing';
import { SectionsMenu } from './SectionsMenu';
import { TasksMenu } from './TasksMenu';

/** Casperaki's sections, in the header of every page. `match`: the addresses that belong to the section (its link is
 *  lit there). Since 2026-12-21 (owner) the music platform is Studio and Showcase: the schools are Casperaki 64's MAKE
 *  (/make, with its own header, Casperaki64Bar), and 1 in 360 Talent is not linked for now (its pages still work).
 *  Team is not linked either (owner, 2026-12-21; /team still works). */
export const SECTIONS = [
  { name: 'Studio', to: '/studio', match: ['/studio', '/editor', '/sounds', '/singers', '/melodies', '/suggestions', '/catalog', '/hum', '/lab'] },
  { name: 'Showcase', to: '/showcase', match: ['/showcase'] },
] as const;

export type SectionName = (typeof SECTIONS)[number]['name'];

let accountsOn: Promise<boolean> | null = null;
/** Whether the brain has casperaki.com's own accounts (GET /api/auth/ways), asked once per page load; undefined while
 *  it is asked. A failure is shown in the console and offers no sign-up (the sign-in page says what failed). */
function useAccountsOn(ask: boolean): boolean | undefined {
  const [on, setOn] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (!ask) return;
    accountsOn ??= auth.ways().then((w) => w.accounts);
    accountsOn.then(setOn, (err: unknown) => console.error('GET /api/auth/ways failed:', err));
  }, [ask]);
  return on;
}

/** The section an address belongs to; none for the start page, the legal pages and sign-in. */
export function sectionOf(pathname: string): SectionName | undefined {
  return SECTIONS.find((s) => s.match.some((m) => under(pathname, m)))?.name;
}

/**
 * The header of every page: the logo (to the start page), the sections (the one you are in lit with the red line),
 * and on the right the tasks and the account menu when signed in, or Sign in. Below 1024 px the sections are in a menu
 * button. `children`: the section's own row under it (SectionNav), when the section has places of its own.
 * `overlay`: over a full-bleed opening (the start page): see-through until `solid`.
 */
export function SiteHeader({ overlay = false, solid = true, children }: { overlay?: boolean; solid?: boolean; children?: ReactNode }) {
  const { pathname } = useLocation();
  const { user, signIn } = useAuth();
  const current = sectionOf(pathname);
  const signUp = useAccountsOn(!user) === true && pathname !== '/account/signup';
  const onSignIn = pathname === '/sign-in' || pathname === '/account/signin';
  return (
    <header className="site-header" data-overlay={overlay ? 'true' : undefined} data-solid={!overlay || solid ? 'true' : undefined}>
      <div className="site-bar">
        <Link to="/" reloadDocument={reloadsBetween(pathname, '/')} aria-label="Casperaki start page" className="shrink-0">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
        <nav aria-label="Casperaki" className="site-links">
          {SECTIONS.map((s) => (
            <Link
              key={s.name}
              to={s.to}
              reloadDocument={reloadsBetween(pathname, s.to)}
              className="site-link"
              aria-current={s.name === current ? 'page' : undefined}
            >
              {s.name}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <SectionsMenu current={current} />
          {user ? (
            <>
              {/* An app account without a subscription has no tasks (the brain answers 402 there). */}
              {!user.account || user.account.entitlements.make ? <TasksMenu /> : null}
              <AccountMenu />
            </>
          ) : (
            <>
              {/* casperaki.com's own accounts: Sign up next to Sign in (pages/account). */}
              {signUp ? (
                <Link to="/account/signup" className="site-link">
                  Sign up
                </Link>
              ) : null}
              {onSignIn ? null : (
                <button type="button" onClick={signIn} className="site-sign-in">
                  Sign in
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {children}
    </header>
  );
}

export interface SectionLink {
  readonly label: string;
  readonly to: string;
  /** Lit only on exactly this address (not on the addresses under it). */
  readonly end?: boolean;
  readonly title?: string;
  /** Lit even when the address does not match (the open song, while in the editor). */
  readonly lit?: boolean;
}

/* A link whose `to` starts with # is a section of the same page (a plain link, never lit). */

/** A section's own row under the header: its places (lit with the red line, as the sections are) and, on the right,
 *  its actions. On a phone the row scrolls sideways. */
export function SectionNav({ label, links, actions }: { label: string; links: readonly SectionLink[]; actions?: ReactNode }) {
  return (
    <div className="site-section">
      <nav aria-label={label} className="site-section-links">
        {links.map((l) =>
          l.to.startsWith('#') ? (
            <a key={l.to} href={l.to} className="site-link">
              {l.label}
            </a>
          ) : (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.end}
            title={l.title}
            className={({ isActive }) => (isActive || l.lit ? 'site-link is-on' : 'site-link')}
          >
            <span className="max-w-[220px] truncate">{l.label}</span>
          </NavLink>
          ),
        )}
      </nav>
      {actions ? <div className="ml-auto flex shrink-0 items-center gap-3">{actions}</div> : null}
    </div>
  );
}
