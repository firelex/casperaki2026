// A song's casting, played live (1 in 360). The page asks for the manifest until the brain has made the performance
// ("Preparing the stage…"); a judges-pending casting's judges' part (keyed by the casting: its script task) is asked for
// on load, every JUDGES_POLL_MS while it is pending, and again on each castingJudges event for the song (the event is
// the fast way; the polling covers a missed one), and handed to the player (a failed one, its message). `?rapper=<avatar id>` names the rapper of a rapped song (the brain asks
// for one: needs_rapper, and the page offers the user's avatars); `?stats` shows the frames drawn per second.
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';

import { avatarsApi } from '../api/avatars';
import { talentApi, talentCastingsQueryKey, type TalentCasting } from '../api/talent';
import { BrainError } from '../api/client';
import { liveCasting, liveCastingJudges, liveCastingQueryKey, liveJudgesQueryKey, type LiveCastingJudges, type LiveCastingManifest, type LiveCastingPending } from '../api/liveCasting';
import { useCastingJudges } from '../state/castingJudges';
import { LiveCastingPlayer } from './LiveCastingPlayer';
import { LoadingCard, loadingSteps } from './LoadingCard';
import { TalentHeader, TalentTop } from './TalentHeader';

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

/** How often a pending judges' part is asked again (besides the castingJudges event, which can be missed: the event
 *  stream reconnecting, the brain restarting). */
export const JUDGES_POLL_MS = 5000;

/** The judges' part query's polling: on while the brain answers pending. */
export function judgesPollMs(data: LiveCastingJudges | LiveCastingPending | undefined): number | false {
  return data !== undefined && 'state' in data ? JUDGES_POLL_MS : false;
}

/** The judges' part query of the casting whose script task is `scriptTaskId` (null: the manifest is not a judges-pending
 *  one, so there is nothing to ask for). */
export function judgesQueryOptions(
  songId: string,
  scriptTaskId: string | null,
  fetchJudges: (songId: string, signal: AbortSignal) => Promise<LiveCastingJudges | LiveCastingPending> = liveCastingJudges,
) {
  return {
    queryKey: liveJudgesQueryKey(songId, scriptTaskId),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchJudges(songId, signal),
    enabled: scriptTaskId !== null,
    staleTime: Infinity,
    retry: false,
    // A failed fetch keeps the last data (pending): no more asking once the query is in error.
    refetchInterval: (query: { state: { status: string; data: LiveCastingJudges | LiveCastingPending | undefined } }) =>
      query.state.status === 'error' ? false : judgesPollMs(query.state.data),
  } as const;
}

/** What a failed judges' part says (null when it did not fail): the task's own message. */
export function judgesFailure(err: unknown): string | null {
  if (err === null || err === undefined) return null;
  const text = err instanceof Error ? err.message : String(err);
  return err instanceof BrainError && err.status === 409 ? `The judges’ part could not be made: ${text}` : `The judges’ part did not load: ${text}`;
}

/** A judges-pending casting's script task (its judges' part comes later, keyed by it), or null for a casting whose
 *  judges are in its manifest already. */
export function pendingCastingScript(m: LiveCastingManifest): string | null {
  const props = m.props as { input?: { timeline?: { judgesPending?: unknown; scriptTaskId?: unknown } } };
  const timeline = props.input?.timeline;
  if (timeline?.judgesPending !== true) return null;
  if (typeof timeline.scriptTaskId !== 'string' || timeline.scriptTaskId === '') throw new Error('The live casting: its judges-pending timeline names no casting script.');
  return timeline.scriptTaskId;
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
    queryKey: liveCastingQueryKey(songId, rapperId),
    queryFn: ({ signal }) => liveCasting(songId, rapperId, signal),
    staleTime: Infinity,
    retry: false,
    refetchInterval: (query) => manifestPollMs(query.state.data),
  });
  const castings = useQuery({ queryKey: talentCastingsQueryKey, queryFn: ({ signal }) => talentApi.castings(signal) });
  const needsRapper = manifest.error instanceof BrainError && manifest.error.body?.error === 'needs_rapper';
  // The brain answers { state: 'pending' } while a casting's performance is being made.
  const ready = manifest.data && !('state' in manifest.data) ? manifest.data : undefined;
  const scriptTaskId = ready === undefined ? null : pendingCastingScript(ready);
  const pendingJudges = scriptTaskId !== null;
  const judges = useQuery(judgesQueryOptions(songId, scriptTaskId));
  // Asked again on each castingJudges event for the song (made, or failed: the brain then answers with the message).
  const news = useCastingJudges(songId);
  const { refetch } = judges;
  const judgesReady = judges.data !== undefined && !('state' in judges.data);
  useEffect(() => {
    if (news && pendingJudges && !judgesReady) void refetch();
  }, [news, pendingJudges, judgesReady, refetch]);
  const judgesPart = judges.data && !('state' in judges.data) ? judges.data : null;
  return (
    <div className="landing min-h-screen">
      <TalentHeader />
      <div className="px-4 py-3">
      <TalentTop trail={[{ label: 'Your castings', to: '/talent' }, { label: castingCrumb(castings.data, songId) }]} className="mb-3" />
      {manifest.isPending || (manifest.data && !ready) ? <PreparingStage /> : null}
      {needsRapper && manifest.error ? <RapperChoice message={manifest.error.message} /> : manifest.isError ? <p className="text-red-300">{manifest.error.message}</p> : null}
      {ready ? <LiveCastingPlayer key={ready.key} manifest={ready} stats={search.has('stats')} judges={judgesPart} judgesError={judgesFailure(judges.error)} /> : null}
      </div>
    </div>
  );
}
