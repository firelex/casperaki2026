import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@teamsuzie/ui';

import { useNavigate } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';

/** A link in the account menu; `narrowOnly`: shown below 1024 px only, where the header hides its page links. */
export interface AccountMenuLink {
  readonly label: string;
  readonly to: string;
  readonly narrowOnly: boolean;
}

/** The account menu's links: below 1024 px every page link the header hides there (the open song first), and for
 *  admins Suggestions and the sample catalog at every width. */
export function accountMenuLinks({ isAdmin, song }: { isAdmin: boolean; song: { to: string; title: string } | undefined }): AccountMenuLink[] {
  return [
    ...(song ? [{ label: `♪ ${song.title}`, to: song.to, narrowOnly: true }] : []),
    { label: 'Songs', to: '/studio', narrowOnly: true },
    { label: 'Sounds', to: '/sounds', narrowOnly: true },
    { label: 'Singers', to: '/singers', narrowOnly: true },
    { label: 'Avatars', to: '/avatars', narrowOnly: true },
    { label: 'Melodies', to: '/melodies', narrowOnly: true },
    { label: 'Schools', to: '/schools', narrowOnly: true },
    ...(isAdmin
      ? [
          { label: 'Suggestions', to: '/suggestions', narrowOnly: false },
          { label: 'Sample catalog', to: '/catalog', narrowOnly: false },
        ]
      : []),
  ];
}

const ITEM = 'cursor-pointer rounded-[6px] px-3 py-2 text-[14px] outline-none data-[highlighted]:bg-white/10';

/** Account button (the user's initial) opening a menu with the signed-in email, the links of `accountMenuLinks` and
 *  "Sign out". `song`: the open song's link (the header's "♪ title"). */
export function AccountMenu({ song }: { song: { to: string; title: string } | undefined }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  const initial = (user.name || user.email).trim().charAt(0).toUpperCase();
  const links = accountMenuLinks({ isAdmin: user.isAdmin, song });
  const wide = links.filter((l) => !l.narrowOnly);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex h-9 w-9 items-center justify-center rounded-full bg-panel-2 text-[14px] font-semibold text-white outline-none ring-white/60 hover:bg-line focus-visible:ring-2"
        aria-label={`Account: ${user.email}`}
      >
        {initial}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="z-50 min-w-[220px] rounded-[10px] border border-line bg-panel p-1 text-white shadow-2xl"
      >
        <DropdownMenuLabel className="px-3 py-2 text-[13px] font-normal text-white/60">{user.email}</DropdownMenuLabel>
        <DropdownMenuSeparator className="my-1 h-px bg-line" />
        {links.map((l) => (
          <DropdownMenuItem key={l.to} className={`${ITEM} ${l.narrowOnly ? 'lg:hidden' : ''}`} onSelect={() => navigate(l.to)}>
            <span className="max-w-[260px] truncate">{l.label}</span>
          </DropdownMenuItem>
        ))}
        {wide.length > 0 ? <DropdownMenuSeparator className="my-1 h-px bg-line" /> : null}
        <DropdownMenuItem className={ITEM} onSelect={() => void signOut()}>
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
