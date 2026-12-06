// A song's casting, played live (1 in 360). The page asks for the manifest until the brain has made the performance
// ("Preparing the stage…"); a judges-pending casting's judges' part is asked for once on load and again on each
// castingJudges event for the song, and handed to the player (a failed one, its message). `?rapper=<avatar id>` names the rapper of a rapped song (the brain asks
// for one: needs_rapper, and the page offers the user's avatars); `?stats` shows the frames drawn per second.
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

import { avatarsApi } from '../api/avatars';
import { talentApi, talentCastingsQueryKey, type TalentCasting } from '../api/talent';
import { BrainError } from '../api/client';
import { liveCasting, liveCastingJudges, type LiveCastingManifest, type LiveCastingPending } from '../api/liveCasting';
import { useCastingJudges } from '../state/castingJudges';
import { LiveCastingPlayer } from './LiveCastingPlayer';
import { LoadingCard, loadingSteps } from './LoadingCard';
import { TalentTop } from './TalentHeader';

/** The watch page's last crumb: the song's title from the castings list (while it loads, or for a casting not in it:
 *  "Casting"). */
export function castingCrumb(castings: readonly TalentCasting[] | undefined, songId: string): string {
  return castings?.find((c) => c.songId === songId)?.title ?? 'Casting';
}

/** How often the manifest is asked again while the brain makes the performance. */
export const MANIFEST_POLL_MS = 2000;

/** The manifest query's polling: on while the brain answers pending. */
export function manifestPollMs(data: LiveCastingManifest | LiveCastingPending | undefined): number | false {
  return data !== undefined && 'state' in data ? MANIFEST_POLL_MS : false;
}

/** What a failed judges' part says (null when it did not fail): the task's own message. */
export function judgesFailure(err: unknown): string | null {
  if (err === null || err === undefined) return null;
  const text = err instanceof Error ? err.message : String(err);
  return err instanceof BrainError && err.status === 409 ? `The judges’ part could not be made: ${text}` : `The judges’ part did not load: ${text}`;
}

/** A judges-pending casting's manifest: its judges' part comes later. */
function judgesPending(m: LiveCastingManifest): boolean {
  const props = m.props as { input?: { timeline?: { judgesPending?: unknown } } };
  return props.input?.timeline?.judgesPending === true;
}

/** While the brain makes the performance. */
export function PreparingStage() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4">
      <p className="text-[18px] text-white/85">Preparing the stage…</p>
      <LoadingCard steps={loadingSteps({ manifest: false, sound: false, pending: [], warm: null })} percent={0} />
    </div>
  );
}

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
  const manifest = useQuery({
    queryKey: ['talent', 'live', songId, rapperId],
    queryFn: ({ signal }) => liveCasting(songId, rapperId, signal),
    staleTime: Infinity,
    retry: false,
    refetchInterval: (query) => manifestPollMs(query.state.data),
  });
  const castings = useQuery({ queryKey: talentCastingsQueryKey, queryFn: ({ signal }) => talentApi.castings(signal) });
  const needsRapper = manifest.error instanceof BrainError && manifest.error.body?.error === 'needs_rapper';
  // The brain answers { state: 'pending' } while a casting's performance is being made.
  const ready = manifest.data && !('state' in manifest.data) ? manifest.data : undefined;
  const pendingJudges = ready !== undefined && judgesPending(ready);
  const judges = useQuery({
    queryKey: ['talent', 'live', songId, 'judges'],
    queryFn: ({ signal }) => liveCastingJudges(songId, signal),
    enabled: pendingJudges,
    staleTime: Infinity,
    retry: false,
  });
  // Asked again on each castingJudges event for the song (made, or failed: the brain then answers with the message).
  const news = useCastingJudges(songId);
  const { refetch } = judges;
  const judgesReady = judges.data !== undefined && !('state' in judges.data);
  useEffect(() => {
    if (news && pendingJudges && !judgesReady) void refetch();
  }, [news, pendingJudges, judgesReady, refetch]);
  const judgesPart = judges.data && !('state' in judges.data) ? judges.data : null;
  return (
    <div className="landing min-h-screen px-4 py-3">
      <TalentTop trail={[{ label: 'Your castings', to: '/talent' }, { label: castingCrumb(castings.data, songId) }]} className="mb-3" />
      {manifest.isPending || (manifest.data && !ready) ? <PreparingStage /> : null}
      {needsRapper && manifest.error ? <RapperChoice message={manifest.error.message} /> : manifest.isError ? <p className="text-red-300">{manifest.error.message}</p> : null}
      {ready ? <LiveCastingPlayer key={ready.key} manifest={ready} stats={search.has('stats')} judges={judgesPart} judgesError={judgesFailure(judges.error)} /> : null}
    </div>
  );
}
