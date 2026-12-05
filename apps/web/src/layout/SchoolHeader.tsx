import { Link, NavLink } from 'react-router-dom';

import { SCHOOL_ENTRIES } from '../schools/entries';

/** The schools' header: back to the start page, and from one school to the other. */
export function SchoolHeader() {
  return (
    <header className="flex h-11 shrink-0 items-center gap-6 border-b border-line/60 px-4 sm:gap-10">
      <Link to="/" className="shrink-0" aria-label="Casperaki start page">
        <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={140} height={16} className="block h-[16px] w-auto" />
      </Link>
      <nav className="flex h-full items-center gap-6 text-[15px]" aria-label="Schools">
        {SCHOOL_ENTRIES.map((s) => (
          <NavLink
            key={s.to}
            to={s.to}
            className={({ isActive }) =>
              `flex h-full items-center border-b-2 transition-colors ${isActive ? 'border-accent text-white' : 'border-transparent text-white/60 hover:text-white'}`
            }
          >
            {s.name}
          </NavLink>
        ))}
      </nav>
    </header>
  );
}
