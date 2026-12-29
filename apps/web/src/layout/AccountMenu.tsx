import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@teamsuzie/ui';

import { useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { accountMenuLinks } from './accountMenuLinks';
import { reloadsBetween } from './crossing';

const ITEM = 'cursor-pointer rounded-[6px] px-3 py-2 text-[14px] outline-none data-[highlighted]:bg-white/10';

/** Account button (the user's initial) opening a menu with the signed-in email, the links of `accountMenuLinks` and
 *  "Sign out": the same on every page (SiteHeader). */
export function AccountMenu() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  if (!user) return null;
  const initial = (user.name || user.email).trim().charAt(0).toUpperCase();
  // An app account's brain user has a made-up address (<login>@casperaki64.local): its name is shown instead.
  const label = user.account ? user.name : user.email;
  const links = accountMenuLinks({ isAdmin: user.isAdmin, accountHolder: user.account?.via === 'accounts' && user.account.kind === 'parent' });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex h-9 w-9 items-center justify-center rounded-full bg-panel-2 text-[14px] font-semibold text-white outline-none ring-white/60 hover:bg-line focus-visible:ring-2"
        aria-label={`Account: ${label}`}
      >
        {initial}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="z-50 min-w-[220px] rounded-[10px] border border-line bg-panel p-1 text-white shadow-2xl"
      >
        <DropdownMenuLabel className="px-3 py-2 text-[13px] font-normal text-white/60">{label}</DropdownMenuLabel>
        <DropdownMenuSeparator className="my-1 h-px bg-line" />
        {links.map((l) => (
          <DropdownMenuItem key={l.to} className={ITEM} onSelect={() => (reloadsBetween(pathname, l.to) ? window.location.assign(l.to) : navigate(l.to))}>
            <span className="max-w-[260px] truncate">{l.label}</span>
          </DropdownMenuItem>
        ))}
        {links.length > 0 ? <DropdownMenuSeparator className="my-1 h-px bg-line" /> : null}
        <DropdownMenuItem className={ITEM} onSelect={() => void signOut()}>
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
