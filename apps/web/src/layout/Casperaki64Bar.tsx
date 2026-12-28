import type { CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';

import '@casperaki64/suite/menu.js';
import '@casperaki64/suite/suite.css';

import { useAuth } from '../auth/AuthContext';
import { AccountMenu } from './AccountMenu';
import { MAKE_PROGRAMS, tabIsHere, type MakeProgramId } from '../pages/make/programs';
import { useMakeGuard } from './makeGuard';
import { CASPERAKI64 } from './suite';
import { TasksMenu } from './TasksMenu';
import './casperaki64.css';

/**
 * The header of Casperaki 64's MAKE, the bar of every Casperaki 64 program (owner, 2026-12-28): Casperaki 64's menu
 * (<casperaki-menu> from firelex/casperaki64 packages/suite, the one copy for every program), the LEARN button (the
 * program's bookshelf) and the program's tabs in suite.css's styles, MAKE's purple; on the right the tasks and the
 * account menu when signed in, or Sign in. While it is on screen the parents' rules apply to MAKE (useMakeGuard).
 */
export function Casperaki64Bar({ program }: { program: MakeProgramId }) {
  const { pathname } = useLocation();
  const { user, signIn } = useAuth();
  useMakeGuard();
  const p = MAKE_PROGRAMS[program];
  const here = (t: (typeof p.tabs)[number]) => (tabIsHere(t, p, pathname) ? 'page' : undefined);
  return (
    <header className="suite-bar c64-bar" style={{ '--suite-colour': '#c040ff', '--suite-tab-size': '18px' } as CSSProperties}>
      <casperaki-menu key={program} current={program} logo="/brand/casperaki-logo.svg" home={CASPERAKI64} make="" />
      <nav aria-label={`make ${p.word}`} className="c64-links">
        <Link to={p.learn.to} className="suite-learn" aria-current={here(p.learn)}>
          {p.learn.name}
        </Link>
        {p.tabs.map((t) => (
          <Link key={t.to} to={t.to} className="suite-tab" aria-current={here(t)}>
            {t.name}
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
