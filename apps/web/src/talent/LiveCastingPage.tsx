// A song's casting, played live (1 in 360). `?stats` shows the frames drawn per second.
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { liveCasting } from '../api/liveCasting';
import { LiveCastingPlayer } from './LiveCastingPlayer';

export function LiveCastingPage() {
  const { songId } = useParams();
  if (!songId) throw new Error('LiveCastingPage: the route has no :songId');
  const [search] = useSearchParams();
  // Staging a casting the first time takes a while (people, packs, clips); later it is reused.
  const manifest = useQuery({ queryKey: ['talent', 'live', songId], queryFn: ({ signal }) => liveCasting(songId, signal), staleTime: Infinity, retry: false });
  return (
    <div className="landing min-h-screen px-4 py-3">
      <div className="mb-2">
        <Link to="/talent" className="text-white/70 hover:text-white">
          ← 1 in 360 Talent
        </Link>
      </div>
      {manifest.isPending ? <p className="text-white/70">Getting the show ready…</p> : null}
      {manifest.isError ? <p className="text-red-300">{manifest.error.message}</p> : null}
      {manifest.data ? <LiveCastingPlayer manifest={manifest.data} stats={search.has('stats')} /> : null}
    </div>
  );
}
