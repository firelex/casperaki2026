import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { AccountMenu } from './AccountMenu';
import { under } from './crossing';
import { TasksMenu } from './TasksMenu';
import './casperaki64.css';

/** Where Casperaki 64 and its other programs live: the gateway, a host of its own (this app is casperaki.com). */
export const CASPERAKI64 = 'https://datigator.tail705b8f.ts.net';

/** Casperaki 64 and its programs (MAKE, BUILD, THINK, DISCOVER), as in the suite menu of the other programs (suite.js
 *  in firelex/casperaki64 packages/suite; change them together). In the menu each program is its verb (`label`, in its
 *  colour). Here Casperaki 64's home is its public page at /c64 (built in firelex/casperaki64 apps/site, served by the
 *  brain) and MAKE is this app's /make. */
export const SUITE_APPS = [
  { id: 'home', name: 'casperaki 64', label: 'casperaki 64', what: 'The computer: all four programs', href: '/c64' },
  { id: 'music', name: 'casperaki music', label: 'make', what: 'Music: songs, piano, drums and mixing', href: '/make' },
  { id: 'code', name: 'casperaki code', label: 'build', what: 'Code: your own games', href: `${CASPERAKI64}/code/` },
  { id: 'chess', name: 'casperaki chess', label: 'think', what: 'Chess: puzzles, openings, games', href: `${CASPERAKI64}/chess/` },
  { id: 'discover', name: 'casperaki discover', label: 'discover', what: 'An encyclopedia to explore', href: `${CASPERAKI64}/64/discover.html` },
] as const;

/** Casperaki 64's parent page (PIN-protected), the menu's last item below a hairline, as in suite.js. */
export const SUITE_PARENT = { name: 'for parents', label: 'for parents', what: 'Time, apps and the helper', href: `${CASPERAKI64}/parent/` } as const;

/** MAKE's places, in the bar. `match`: the addresses that light the link. */
export const MAKE_LINKS = [
  { name: 'Make', to: '/make', match: ['/make'] },
  { name: 'Studio', to: '/studio', match: ['/studio'] },
  { name: 'Piano', to: '/schools/piano', match: ['/schools/piano'] },
  { name: 'Drums', to: '/schools/drums', match: ['/schools/drums'] },
  { name: 'Production', to: '/schools/production', match: ['/schools/production'] },
] as const;

/**
 * The header of Casperaki 64's MAKE (the /make page and the schools): the Casperaki logo with "music", which opens the
 * menu of Casperaki 64's programs; MAKE's places; and on the right the tasks and the account menu when signed in, or
 * Sign in. Looks like the headers of casperaki code and chess.
 */
export function Casperaki64Bar() {
  const { pathname } = useLocation();
  const { user, signIn } = useAuth();
  return (
    <header className="c64-bar">
      <SuiteMenu />
      <nav aria-label="Make" className="c64-links">
        {MAKE_LINKS.map((l) => (
          <Link key={l.to} to={l.to} className="c64-link" aria-current={l.match.some((m) => under(pathname, m)) ? 'page' : undefined}>
            {l.name}
          </Link>
        ))}
      </nav>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {user ? (
          <>
            <TasksMenu />
            <AccountMenu />
          </>
        ) : (
          <button type="button" onClick={signIn} className="site-sign-in">
            Sign in
          </button>
        )}
      </div>
    </header>
  );
}

/** The brand button and its menu of Casperaki 64's programs; Esc or a click elsewhere closes it. */
function SuiteMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('click', click);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="suite suite-music" ref={root}>
      <button type="button" className="suite-brand" title="The Casperaki apps" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <img src="/brand/casperaki-logo.svg" alt="Casperaki" />
        <span>music</span>
        <i className="suite-caret" aria-hidden="true" />
      </button>
      <div className="suite-menu" role="menu" hidden={!open}>
        <div className="suite-strip" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        {SUITE_APPS.map((a) =>
          a.id === 'music' ? (
            <div key={a.id} className={`suite-item suite-item-${a.id} here`} role="menuitem">
              <b>{a.label}</b>
              <small>{a.what}</small>
            </div>
          ) : (
            <a key={a.id} className={`suite-item suite-item-${a.id}`} role="menuitem" href={a.href}>
              <b>{a.label}</b>
              <small>{a.what}</small>
            </a>
          ),
        )}
        <div className="suite-rule" aria-hidden="true" />
        <a className="suite-item suite-item-parent" role="menuitem" href={SUITE_PARENT.href}>
          <b>{SUITE_PARENT.label}</b>
          <small>{SUITE_PARENT.what}</small>
        </a>
      </div>
    </div>
  );
}
