import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@teamsuzie/ui';
import { useLocation, useNavigate } from 'react-router-dom';

import { reloadsBetween } from './crossing';
import { SECTIONS, type SectionName } from './SiteHeader';

/** Below 1024 px: the sections in a menu. */
export function SectionsMenu({ current }: { current: SectionName | undefined }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const go = (to: string) => {
    if (reloadsBetween(pathname, to)) window.location.assign(to);
    else navigate(to);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="site-menu-button lg:hidden" aria-label="Sections">
        <span aria-hidden="true">☰</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="z-50 min-w-[220px] rounded-[10px] border border-line bg-panel p-1 text-white shadow-2xl">
        {SECTIONS.map((s) => (
          <DropdownMenuItem
            key={s.name}
            className={`cursor-pointer rounded-[6px] px-3 py-2 text-[15px] outline-none data-[highlighted]:bg-white/10 ${s.name === current ? 'text-white' : 'text-white/75'}`}
            onSelect={() => go(s.to)}
          >
            {s.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

