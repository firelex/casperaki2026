// A song's casting, played live (1 in 360). `?rapper=<avatar id>` names the rapper of a rapped song (the brain asks
// for one: needs_rapper, and the page offers the user's avatars); `?stats` shows the frames drawn per second.
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { avatarsApi } from '../api/avatars';
import { BrainError } from '../api/client';
import { liveCasting } from '../api/liveCasting';
import { LiveCastingPlayer } from './LiveCastingPlayer';
import { LoadingCard, loadingSteps } from './LoadingCard';

function RapperChoice({ message }: { message: string }) {
  const [search, setSearch] = useSearchParams();
  const avatars = useQuery({ queryKey: ['avatars'], queryFn: ({ signal }) => avatarsApi.list(signal) });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-white/80">{message}</p>
      {avatars.isError ? <p className="text-red-300">{avatars.error.message}</p> : null}
      <div className="flex flex-wrap gap-2">
        {avatars.data?.avatars.map((a) => (
          <button
            key={a.id}
            type="button"
            className="rounded-full bg-white/10 px-4 py-2 hover:bg-white/20"
            onClick={() => {
              const next = new URLSearchParams(search);
              next.set('rapper', a.id);
              setSearch(next);
            }}
          >
            {a.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LiveCastingPage() {
  const { songId } = useParams();
  if (!songId) throw new Error('LiveCastingPage: the route has no :songId');
  const [search] = useSearchParams();
  const rapperId = search.get('rapper');
  // Staging a casting the first time takes a while (people, packs, clips); later it is reused.
  const manifest = useQuery({ queryKey: ['talent', 'live', songId, rapperId], queryFn: ({ signal }) => liveCasting(songId, rapperId, signal), staleTime: Infinity, retry: false });
  const needsRapper = manifest.error instanceof BrainError && manifest.error.body?.error === 'needs_rapper';
  return (
    <div className="landing min-h-screen px-4 py-3">
      <div className="mb-2">
        <Link to="/talent" className="text-white/70 hover:text-white">
          ← 1 in 360 Talent
        </Link>
      </div>
      {manifest.isPending ? (
        <div className="flex min-h-[70vh] items-center justify-center">
          <LoadingCard steps={loadingSteps({ manifest: false, sound: false, pending: [], warm: null })} percent={0} />
        </div>
      ) : null}
      {needsRapper && manifest.error ? <RapperChoice message={manifest.error.message} /> : manifest.isError ? <p className="text-red-300">{manifest.error.message}</p> : null}
      {manifest.data ? <LiveCastingPlayer key={manifest.data.key} manifest={manifest.data} stats={search.has('stats')} /> : null}
    </div>
  );
}
