// 1 in 360 Talent (docs/superpowers/specs/2026-12-05-talent-submit-design.md): the user's castings (in the making
// with their progress, ready to watch live, or failed with the reason) and a New casting button.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { talentApi, talentCastingsQueryKey, type TalentCasting } from '../api/talent';
import { TalentHeader, TalentTop } from './TalentHeader';

/** How often the list is asked again while a casting is in the making. */
export const POLL_MS = 5000;

/** True while any casting is still being written or voiced (the list is then polled). */
export function anyInTheMaking(castings: readonly TalentCasting[]): boolean {
  return castings.some((c) => c.state === 'writing' || c.state === 'voicing');
}

/** A casting's live player (with the rapper of a rapped song, whom the player's manifest names). */
export function castingPlayerPath(c: { readonly songId: string; readonly rapperId?: string | null }): string {
  return `/talent/casting/${encodeURIComponent(c.songId)}${c.rapperId ? `?rapper=${encodeURIComponent(c.rapperId)}` : ''}`;
}

const STATE_WORDS: Readonly<Record<'writing' | 'voicing', string>> = { writing: 'Writing the script', voicing: 'Voicing the casting' };

function Progress({ casting: c }: { casting: TalentCasting & { state: 'writing' | 'voicing' } }) {
  return (
    <div className="flex flex-col gap-2" data-state={c.state}>
      <p className="text-[14px] text-white/70">
        {STATE_WORDS[c.state]}
        {c.step ? `: ${c.step}` : ''}
      </p>
      {c.percent !== undefined ? (
        <div className="flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={c.percent} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-[#ff3d6e] transition-[width] duration-300" style={{ width: `${c.percent}%` }} />
          </div>
          <span className="w-10 text-right font-mono text-[12px] text-white/70">{c.percent}%</span>
        </div>
      ) : null}
    </div>
  );
}

export function CastingsList({ castings }: { castings: readonly TalentCasting[] }) {
  if (castings.length === 0) return <p className="text-white/70">No casting yet. Start one with New casting: choose your singer and a song they sing.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {castings.map((c) => (
        <li key={c.songId} className="flex flex-col gap-3 rounded-lg bg-white/5 px-5 py-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[18px]">{c.title}</p>
            <p className="text-[14px] text-white/55">Sung by {c.singerName}</p>
          </div>
          <div className="flex flex-col gap-3 sm:w-[300px]">
            {c.state === 'failed' ? (
              <p className="text-[14px] text-red-300" data-state="failed" role="alert">
                Failed{c.message ? `: ${c.message}` : ''}
              </p>
            ) : c.state === 'ready' ? null : (
              <Progress casting={c as TalentCasting & { state: 'writing' | 'voicing' }} />
            )}
            {c.state !== 'failed' && c.playable ? (
              <Link to={castingPlayerPath({ songId: c.songId, rapperId: c.rapperId })} className="landing-btn landing-btn-quiet self-start" data-state={c.state}>
                Watch
              </Link>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function TalentPage() {
  const castings = useQuery({
    queryKey: talentCastingsQueryKey,
    queryFn: ({ signal }) => talentApi.castings(signal),
    refetchInterval: (query) => (query.state.data && anyInTheMaking(query.state.data) ? POLL_MS : false),
  });
  return (
    <div className="landing min-h-screen">
      <TalentHeader />
      <div className="mx-auto box-content max-w-[960px] px-5 py-8 sm:px-8">
        <TalentTop trail={[{ label: 'Your castings' }]} />
        <div className="mb-6 flex flex-wrap items-end gap-4">
          <h1 className="landing-display min-w-0 flex-1 text-[30px]">Your castings</h1>
          <Link to="/talent/singers" className="landing-btn landing-btn-quiet">
            Your singers
          </Link>
          <Link to="/talent/new" className="landing-btn landing-btn-primary">
            New casting
          </Link>
        </div>
        {castings.isPending ? <p className="text-white/70">Loading…</p> : null}
        {castings.isError ? (
          <p className="text-red-300" role="alert">
            Your castings could not be loaded: {castings.error.message}
          </p>
        ) : null}
        {castings.data ? <CastingsList castings={castings.data} /> : null}
      </div>
    </div>
  );
}
