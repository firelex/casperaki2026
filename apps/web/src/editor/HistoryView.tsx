import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { songsApi, songsQueryKeys, type SongVersion } from '../api/songs';
import { TASK_LABELS, type TaskKind } from '../api/tasks';
import { useSaver } from '../state/autosave';
import { useSession } from '../state/session';

/** What made a version, in words. */
export function versionLabel(v: SongVersion): string {
  if (v.label === 'created') return 'Song made';
  if (v.label === 'edit') return 'Edited';
  if (v.label.startsWith('task:')) {
    const kind = v.label.slice('task:'.length) as TaskKind;
    const name = TASK_LABELS[kind];
    if (name === undefined) throw new Error(`a version made by an unknown task kind: ${kind}`);
    return name;
  }
  if (v.label.startsWith('back:')) return `Back to the version of ${versionTime(v.label.slice('back:'.length))}`;
  throw new Error(`a version with an unknown label: ${v.label}`);
}

export function versionTime(at: string): string {
  return new Date(at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * The song's kept versions, newest first (owner 2026-12-11: "a history tab where I can go back to a previous
 * version"): the last 20, each with when and what made it. Going back makes that version the newest, so it can be
 * undone by going back again.
 */
export function HistoryView() {
  const { activeSong, setActiveSong } = useSession();
  const { saver } = useSaver();
  const queryClient = useQueryClient();
  const projectId = activeSong?.project.projectId;
  const list = useQuery({
    queryKey: songsQueryKeys.versions(projectId ?? ''),
    queryFn: ({ signal }) => songsApi.versions(projectId!, signal),
    enabled: projectId !== undefined,
  });
  const [going, setGoing] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  if (!activeSong || !projectId) return null;

  const goBack = (v: SongVersion) => {
    if (saver.unsaved()) {
      setError('This song has edits that are not saved yet: wait for "Saved", then go back.');
      return;
    }
    setGoing(v.songId);
    setError(undefined);
    const fromId = saver.versionOf(activeSong.id);
    void saver
      .hold(async () => {
        const saved = await songsApi.back(projectId, v.songId);
        saver.wentBack(fromId, saved.id);
        saver.stateChanged();
        setActiveSong(saved);
        queryClient.setQueryData(songsQueryKeys.song(saved.id), saved);
        void queryClient.invalidateQueries({ queryKey: songsQueryKeys.versions(projectId) });
        void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
      })
      .then(
        () => setGoing(undefined),
        (err: unknown) => {
          setGoing(undefined);
          setError(`Could not go back: ${err instanceof Error ? err.message : String(err)}`);
        },
      );
  };

  return (
    <div className="h-full overflow-y-auto px-8 py-6 text-white">
      <h2 className="text-[18px] font-semibold">History</h2>
      <p className="mt-1 text-[13px] text-white/55">The song's last 20 versions. Going back to one makes it the newest version; the others stay.</p>
      {error ? <p className="mt-3 text-[13px] text-err">{error}</p> : null}
      {list.error ? <p className="mt-3 text-[13px] text-err">{list.error.message}</p> : null}
      <ol className="mt-5 flex max-w-[640px] flex-col gap-1.5">
        {(list.data?.versions ?? []).map((v, i) => {
          const current = v.songId === list.data!.current && i === 0;
          return (
            <li key={`${v.songId}-${v.at}`} className="flex items-center gap-4 rounded-[8px] border border-white/10 bg-white/[0.03] px-4 py-2.5">
              <span className="w-[170px] shrink-0 text-[13px] tabular-nums text-white/60">{versionTime(v.at)}</span>
              <span className="min-w-0 flex-1 truncate text-[14px]">{versionLabel(v)}</span>
              {current ? (
                <span className="text-[12px] font-semibold text-white/50">Now</span>
              ) : (
                <button
                  type="button"
                  disabled={going !== undefined}
                  onClick={() => goBack(v)}
                  className="h-8 rounded-full border border-white/20 px-3 text-[12px] text-white/85 hover:bg-white/10 disabled:opacity-40"
                >
                  {going === v.songId ? 'Going back…' : 'Go back to this'}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
