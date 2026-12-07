// 1 in 360: a new casting, three steps on one page (docs/superpowers/specs/2026-12-05-talent-submit-design.md):
// 1 your singer, 2 the song (only songs this singer's voice has sung, with a chorus), 3 an optional back story and,
// when the performance has a rap part, the rapper. Submit → back to /talent.
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { talentApi, talentCastingsQueryKey, talentSingersQueryKey, talentSongsQueryKey, type NewCasting, type TalentSinger, type TalentSong } from '../api/talent';
import { liveCastingQueriesKey } from '../api/liveCasting';
import { TalentHeader, TalentTop } from './TalentHeader';
import { castingPlayerPath } from './TalentPage';

import { BACKSTORY_MAX } from '../api/avatars';

export { BACKSTORY_MAX };

/** The back story a casting starts with when this singer is chosen: the singer's own (empty when none was written). */
export function singerBackstory(singers: readonly TalentSinger[] | undefined, id: string): string {
  const s = singers?.find((x) => x.id === id);
  if (!s) throw new Error(`singerBackstory: the singer "${id}" is not among your singers`);
  return s.backstory ?? '';
}

/** A singer can perform only with a voice. */
export function canPerform(s: TalentSinger): boolean {
  return s.singerId !== null && s.voiceName !== null;
}

/** Who can rap beside the chosen singer: the user's other singers with a voice. */
export function rapperChoices(singers: readonly TalentSinger[], avatarId: string): TalentSinger[] {
  return singers.filter((s) => s.id !== avatarId && canPerform(s));
}

export interface CastingDraft {
  readonly avatarId: string | null;
  readonly song: TalentSong | null;
  readonly backstory: string;
  readonly rapperId: string | null;
}

/** What still stops the casting from being submitted, in plain words, or null when it can go. */
export function draftProblem(d: CastingDraft): string | null {
  if (d.avatarId === null) return 'Choose your singer.';
  if (d.song === null) return 'Choose the song.';
  if (d.backstory.length > BACKSTORY_MAX) return `The back story is longer than ${BACKSTORY_MAX} characters.`;
  if (d.song.rapInPerformance && d.rapperId === null) return 'Choose who raps.';
  return null;
}

/** The request for a draft with no problem: the back story only when written, the rapper only when the song needs one. */
export function castingRequest(d: CastingDraft): NewCasting {
  const problem = draftProblem(d);
  if (problem !== null) throw new Error(`castingRequest: the casting is not ready: ${problem}`);
  const backstory = d.backstory.trim();
  return {
    songId: d.song!.songId,
    avatarId: d.avatarId!,
    ...(backstory === '' ? {} : { backstory }),
    ...(d.song!.rapInPerformance ? { rapperId: d.rapperId! } : {}),
  };
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-white/10 pt-6 sm:flex-row sm:gap-8">
      <span className="landing-step-number w-12 shrink-0">{n}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <h2 className="landing-subheading">{title}</h2>
        {children}
      </div>
    </section>
  );
}

const card = (chosen: boolean, enabled: boolean) =>
  `flex w-full flex-col overflow-hidden rounded-[12px] border text-left ${chosen ? 'border-[#ff3d6e] ring-2 ring-[#ff3d6e]/60' : 'border-white/10'} ${
    enabled ? 'bg-white/5 hover:bg-white/10' : 'cursor-not-allowed bg-white/[0.02] opacity-60'
  }`;

/** Step 1: the user's singers; one without a voice is shown but cannot be chosen. */
export function SingerChoice({ singers, chosen, onChoose }: { singers: readonly TalentSinger[]; chosen: string | null; onChoose: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-4">
      {singers.length === 0 ? <p className="text-white/70">You have no singers yet: design one first.</p> : null}
      {singers.length > 0 ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
          {singers.map((s) => {
            const ok = canPerform(s);
            return (
              <li key={s.id}>
                <button type="button" disabled={!ok} aria-pressed={chosen === s.id} data-singer={s.id} className={card(chosen === s.id, ok)} onClick={() => onChoose(s.id)}>
                  <div className="aspect-square w-full bg-[radial-gradient(circle_at_50%_35%,#3a3d4a,#1b1c22_75%)]">
                    <img src={s.portraitUrl} alt={`${s.name}'s portrait`} className="h-full w-full object-cover" />
                  </div>
                  <span className="flex flex-col gap-1 p-3">
                    <span className="truncate text-[16px] font-semibold">{s.name}</span>
                    {ok ? (
                      <span className="truncate text-[13px] text-white/60">Voice: {s.voiceName}</span>
                    ) : (
                      <span className="text-[13px] text-white/60">No voice yet: give it one in the dressing room to cast it.</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div>
        <Link to="/talent/singers/new" className="landing-btn landing-btn-quiet">
          Design a new singer
        </Link>
      </div>
    </div>
  );
}

/** Step 2: the songs this singer can perform, or what to do when there are none. */
export function SongChoice({ songs, chosen, onChoose }: { songs: readonly TalentSong[]; chosen: string | null; onChoose: (song: TalentSong) => void }) {
  if (songs.length === 0) {
    return (
      <p className="text-white/70">
        This singer has no song to perform yet. A song can be cast once it has a chorus and is sung by this singer's voice: sing one in{' '}
        <Link to="/studio" className="underline hover:text-white">
          Studio
        </Link>{' '}
        first.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {songs.map((song) => (
        <li key={song.songId}>
          <button
            type="button"
            aria-pressed={chosen === song.songId}
            data-song={song.songId}
            className={`flex w-full items-center justify-between rounded-lg border px-5 py-3 text-left hover:bg-white/10 ${chosen === song.songId ? 'border-[#ff3d6e] bg-white/10' : 'border-white/10 bg-white/5'}`}
            onClick={() => onChoose(song)}
          >
            <span className="text-[17px]">{song.title}</span>
            {song.rapInPerformance ? <span className="text-[13px] text-white/55">with a rap part</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Step 3: the optional back story (with its counter) and, when the performance has a rap part, the rapper. */
export function StoryAndRapper({
  backstory,
  onBackstory,
  song,
  rappers,
  rapperId,
  onRapper,
}: {
  backstory: string;
  onBackstory: (text: string) => void;
  song: TalentSong;
  rappers: readonly TalentSinger[];
  rapperId: string | null;
  onRapper: (id: string) => void;
}) {
  const over = backstory.length > BACKSTORY_MAX;
  return (
    <div className="flex flex-col gap-6">
      <label className="flex flex-col gap-2">
        <span className="text-[14px] text-white/70">Back story (optional): who your singer is, what brought them here. The judges hear it.</span>
        <textarea
          value={backstory}
          maxLength={BACKSTORY_MAX}
          rows={5}
          className="rounded-lg border border-white/15 bg-white/5 px-4 py-3 text-[15px] text-white outline-none focus:border-white/40"
          onChange={(e) => onBackstory(e.target.value)}
        />
        <span className={`self-end font-mono text-[12px] ${over ? 'text-red-300' : 'text-white/55'}`} data-counter>
          {backstory.length} / {BACKSTORY_MAX}
        </span>
      </label>
      {song.rapInPerformance ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-[14px] text-white/70">The performance has a rap part: who raps it?</legend>
          {rappers.length === 0 ? <p className="text-white/70">You need a second singer with a voice to rap: design one first.</p> : null}
          <div className="flex flex-wrap gap-2">
            {rappers.map((r) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={rapperId === r.id}
                data-rapper={r.id}
                className={`rounded-full px-4 py-2 ${rapperId === r.id ? 'bg-[#ff3d6e] text-white' : 'bg-white/10 hover:bg-white/20'}`}
                onClick={() => onRapper(r.id)}
              >
                {r.name}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

/** After a casting is submitted: the song's live queries of an earlier casting are forgotten (else the player would
 *  play that casting, or take its judges' part), the castings list refreshes, and the user goes to the player. */
export async function afterSubmit(queryClient: QueryClient, navigate: (to: string) => void, body: Pick<NewCasting, 'songId' | 'rapperId'>): Promise<void> {
  queryClient.removeQueries({ queryKey: liveCastingQueriesKey(body.songId) });
  await queryClient.invalidateQueries({ queryKey: talentCastingsQueryKey });
  navigate(castingPlayerPath(body));
}

export function NewCastingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [avatarId, setAvatarId] = useState<string | null>(null);
  const [song, setSong] = useState<TalentSong | null>(null);
  const [backstory, setBackstory] = useState('');
  const [rapperId, setRapperId] = useState<string | null>(null);
  const singers = useQuery({ queryKey: talentSingersQueryKey, queryFn: ({ signal }) => talentApi.singers(signal) });
  const songs = useQuery({
    queryKey: talentSongsQueryKey(avatarId ?? ''),
    queryFn: ({ signal }) => talentApi.songs(avatarId!, signal),
    enabled: avatarId !== null,
  });
  const submit = useMutation({
    mutationFn: (body: NewCasting) => talentApi.submit(body),
    // Straight to the player, which says "Preparing the stage…" until the performance is made.
    onSuccess: (_casting, body) => afterSubmit(queryClient, navigate, body),
  });
  const draft: CastingDraft = { avatarId, song, backstory, rapperId };
  const problem = draftProblem(draft);
  const chooseSinger = (id: string) => {
    setAvatarId(id);
    // The singer's own backstory, still editable for this casting.
    setBackstory(singerBackstory(singers.data, id));
    setSong(null);
    setRapperId(null);
  };
  return (
    <div className="landing min-h-screen">
      <TalentHeader />
      <div className="mx-auto box-content flex max-w-[960px] flex-col gap-8 px-5 py-8 sm:px-8">
        <TalentTop trail={[{ label: 'New casting' }]} className="" />
        <h1 className="landing-display text-[30px]">New casting</h1>
        <Step n={1} title="Your singer">
          {singers.isPending ? <p className="text-white/70">Loading your singers…</p> : null}
          {singers.isError ? (
            <p className="text-red-300" role="alert">
              Your singers could not be loaded: {singers.error.message}
            </p>
          ) : null}
          {singers.data ? <SingerChoice singers={singers.data} chosen={avatarId} onChoose={chooseSinger} /> : null}
        </Step>
        <Step n={2} title="The song">
          {avatarId === null ? <p className="text-white/55">Choose your singer first.</p> : null}
          {avatarId !== null && songs.isPending ? <p className="text-white/70">Loading the songs…</p> : null}
          {songs.isError ? (
            <p className="text-red-300" role="alert">
              The songs could not be loaded: {songs.error.message}
            </p>
          ) : null}
          {avatarId !== null && songs.data ? (
            <SongChoice
              songs={songs.data}
              chosen={song?.songId ?? null}
              onChoose={(s) => {
                setSong(s);
                setRapperId(null);
              }}
            />
          ) : null}
        </Step>
        <Step n={3} title="The back story">
          {song === null || avatarId === null || !singers.data ? (
            <p className="text-white/55">Choose the song first.</p>
          ) : (
            <StoryAndRapper backstory={backstory} onBackstory={setBackstory} song={song} rappers={rapperChoices(singers.data, avatarId)} rapperId={rapperId} onRapper={setRapperId} />
          )}
        </Step>
        <div className="flex flex-col gap-3 border-t border-white/10 pt-6">
          {submit.isError ? (
            <p className="text-red-300" role="alert">
              The casting was not submitted: {submit.error.message}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              className="landing-btn landing-btn-primary disabled:cursor-not-allowed disabled:opacity-50"
              disabled={problem !== null || submit.isPending}
              onClick={() => submit.mutate(castingRequest(draft))}
            >
              {submit.isPending ? 'Submitting…' : 'Submit'}
            </button>
            {problem !== null ? <span className="text-[14px] text-white/55">{problem}</span> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
