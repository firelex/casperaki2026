// 1 in 360 Talent (docs/superpowers/specs/2026-12-05-realtime-casting-design.md): the songs with a casting, each to
// watch live. Admins only for now (as the casting itself).
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { castingsOf, type CastingEntry } from '../api/liveCasting';
import { songsApi } from '../api/songs';

export function TalentList({ castings }: { castings: readonly CastingEntry[] }) {
  if (castings.length === 0) return <p className="text-white/70">No casting yet: write one for a song in Studio (Video tab).</p>;
  return (
    <ul className="flex flex-col gap-3">
      {castings.map((c) => (
        <li key={c.songId}>
          <Link to={`/talent/casting/${c.songId}`} className="flex items-center justify-between rounded-lg bg-white/5 px-5 py-4 hover:bg-white/10">
            <span className="text-[18px]">{c.title}</span>
            <span className="text-white/70">Watch live</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function TalentPage() {
  const castings = useQuery({
    queryKey: ['talent', 'castings'],
    queryFn: async ({ signal }) => castingsOf((await songsApi.list(signal)).projects, signal),
  });
  return (
    <div className="landing min-h-screen px-5 py-8 sm:px-8">
      <h1 className="landing-display mb-6 text-[30px]">1 in 360 Talent</h1>
      {castings.isPending ? <p className="text-white/70">Loading…</p> : null}
      {castings.isError ? <p className="text-red-300">{castings.error.message}</p> : null}
      {castings.data ? <TalentList castings={castings.data} /> : null}
    </div>
  );
}
