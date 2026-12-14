import { useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { useSession } from '../state/session';
import { SectionNav, SiteHeader, type SectionLink } from './SiteHeader';

/**
 * The header of Studio's pages: the site's header (SiteHeader, as on every page) and Studio's own row under it: Songs,
 * the open song, Sounds, Singers, Melodies (Suggestions for admins), with Hum a song and New song on the right.
 * `compact`: the editor's: the site's header only, as the editor's own control bar sits below. While a song is open,
 * its title in the row is a link back to it (the view it was left in).
 */
let lastSongPath: string | undefined;

export function AppHeader({ compact = false }: { compact?: boolean }) {
  const { pathname } = useLocation();
  if (pathname.startsWith('/editor/')) lastSongPath = pathname;
  return <SiteHeader>{compact ? null : <StudioNav />}</SiteHeader>;
}

function StudioNav() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { activeSong } = useSession();
  const songPath = activeSong ? (lastSongPath?.startsWith(`/editor/${activeSong.project.projectId}/`) ? lastSongPath : `/editor/${activeSong.project.projectId}/timeline`) : undefined;
  const links: SectionLink[] = [
    { label: 'Songs', to: '/studio', end: true },
    ...(activeSong && songPath ? [{ label: `♪ ${activeSong.project.title}`, to: songPath, title: `Back to ${activeSong.project.title}` }] : []),
    { label: 'Sounds', to: '/sounds', end: true },
    { label: 'Singers', to: '/singers', end: true },
    { label: 'Melodies', to: '/melodies', end: true },
    ...(user?.isAdmin ? [{ label: 'Suggestions', to: '/suggestions', end: true }] : []),
  ];
  return (
    <SectionNav
      label="Studio"
      links={links}
      actions={
        <>
          <button
            type="button"
            onClick={() => navigate('/hum')}
            className="h-8 whitespace-nowrap rounded-full border border-white/30 px-4 text-[14px] font-semibold text-white transition-colors hover:border-white/60"
          >
            Hum a song
          </button>
          <button
            type="button"
            onClick={() => navigate('/studio?create=1')}
            data-producer="new-song"
            className="h-8 whitespace-nowrap rounded-full bg-accent px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#e00000]"
          >
            New song
          </button>
        </>
      }
    />
  );
}
