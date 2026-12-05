// The top of 1 in 360's pages: the name (to the castings) and the two places, Your castings and Your singers.
import { Link, NavLink } from 'react-router-dom';

import { Breadcrumbs, type Crumb } from './Breadcrumbs';

const place = ({ isActive }: { isActive: boolean }) => (isActive ? 'text-white' : 'text-white/60 hover:text-white');

export function TalentHeader() {
  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-3">
      <Link to="/" aria-label="Casperaki start page" className="shrink-0">
        <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={140} height={16} className="block h-[16px] w-auto" />
      </Link>
      <Link to="/talent" className="landing-display text-[22px]">
        1 in 360 Talent
      </Link>
      <nav className="flex gap-6 text-[15px]" aria-label="1 in 360">
        <NavLink to="/talent" end className={place}>
          Your castings
        </NavLink>
        <NavLink to="/talent/singers" className={place}>
          Your singers
        </NavLink>
      </nav>
    </header>
  );
}

/** The top of every 1 in 360 page: the header, then the breadcrumbs (`trail`: the crumbs after "1 in 360"). */
export function TalentTop({ trail, className = 'mb-8' }: { trail: readonly Crumb[]; className?: string }) {
  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      <TalentHeader />
      <Breadcrumbs trail={trail} />
    </div>
  );
}
