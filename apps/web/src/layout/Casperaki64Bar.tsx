import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { AccountMenu } from './AccountMenu';
import { MAKE_PROGRAMS, tabIsHere, type MakeProgramId } from '../pages/make/programs';
import { SUITE_APPS, SUITE_PARENT } from './suite';
import { TasksMenu } from './TasksMenu';
import './casperaki64.css';

/**
 * The header of Casperaki 64's MAKE, laid out like casperaki code's and chess's (owner, 2026-12-28): the Casperaki logo
 * with "make·music" or "make·write", which opens the menu of Casperaki 64's programs; the LEARN tab (the program's
 * bookshelf) as a button, like casperaki code's; the program's tabs; and on the right the tasks and the account menu
 * when signed in, or Sign in.
 */
export function Casperaki64Bar({ program }: { program: MakeProgramId }) {
  const { pathname } = useLocation();
  const { user, signIn } = useAuth();
  const p = MAKE_PROGRAMS[program];
  const here = (t: (typeof p.tabs)[number]) => (tabIsHere(t, p, pathname) ? 'page' : undefined);
  return (
    <header className="c64-bar">
      <SuiteMenu program={program} />
      <nav aria-label={`make ${p.word}`} className="c64-links">
        <Link to={p.learn.to} className="c64-chip" aria-current={here(p.learn)}>
          {p.learn.name}
        </Link>
        {p.tabs.map((t) => (
          <Link key={t.to} to={t.to} className="c64-link" aria-current={here(t)}>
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

/** The brand button and its menu of Casperaki 64's programs, with MAKE's two in MAKE's place (the one you are in lit);
 *  Esc or a click elsewhere closes it. */
function SuiteMenu({ program }: { program: MakeProgramId }) {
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
        <span>
          make<span className="suite-dot">·</span>
          {MAKE_PROGRAMS[program].word}
        </span>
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
            Object.values(MAKE_PROGRAMS).map((m) =>
              m.id === program ? (
                <div key={m.id} className="suite-item suite-item-music here" role="menuitem">
                  <b>make·{m.word}</b>
                  <small>{m.what}</small>
                </div>
              ) : (
                <Link key={m.id} className="suite-item suite-item-music" role="menuitem" to={m.home}>
                  <b>make·{m.word}</b>
                  <small>{m.what}</small>
                </Link>
              ),
            )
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
