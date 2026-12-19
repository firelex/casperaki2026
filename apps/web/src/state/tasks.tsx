import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import type { Song } from '@casperaki/song-schema';

import { songsApi, songsQueryKeys, type GeneratedSong } from '../api/songs';
import { tasksApi, tasksQueryKey, type AppliedTask, type BackgroundTask } from '../api/tasks';
import { tracksApi, type TrackEdit } from '../api/tracks';
import type { LiveStatus } from '../audio/livePlayer';
import { useLiveState } from '../audio/useLivePlayer';
import { useSaver } from './autosave';
import { useSession } from './session';

/**
 * Background tasks on the user's songs (apps/brain/src/tasks/tasks.ts): the list, and applying finished results.
 *
 * A finished task's result waits in the brain ("ready") until a page applies it, and pages apply results only while
 * nothing is playing, so a song never changes under playback
 * (docs/superpowers/specs/2026-11-25-vocal-tasks-design.md). While a result goes into the song open in the editor, an
 * hourglass covers the page.
 */

/** The user's tasks; polled every few seconds while one is running or ready, refreshed on the brain's task events. */
export function useTasks() {
  return useQuery({
    queryKey: tasksQueryKey,
    queryFn: ({ signal }) => tasksApi.list(signal).then((r) => r.tasks),
    refetchInterval: (q) => ((q.state.data ?? []).some((t) => t.state === 'running' || t.state === 'ready') ? 5000 : false),
  });
}

/** Whether a task's result goes into its song now: it is ready and nothing is playing (or loading to play). */
export function shouldApply(task: BackgroundTask, player: LiveStatus): boolean {
  return task.state === 'ready' && player !== 'playing' && player !== 'loading';
}

/** What applying a result needs: the session's parts, the brain and the router. */
export interface ApplyContext {
  readonly activeSong: GeneratedSong | undefined;
  readonly editorDirty: boolean;
  readonly viewSong: Song | undefined;
  readonly pathname: string;
  apply(id: string): Promise<AppliedTask>;
  getSong(id: string): Promise<GeneratedSong>;
  /** The working song with the result put in (the brain's applyLyrics / applySung edit). */
  mergeResult(song: Song, kind: BackgroundTask['kind'], result: AppliedTask['result'], saved: Song): Promise<Song>;
  setActiveSong(song: GeneratedSong): void;
  applyEdit(command: { kind: 'replaceSong'; song: Song }): void;
  cacheSong(saved: GeneratedSong, oldId: string): void;
  /** The brain saved the result as a new version of the song (the saver's later saves go over it). */
  switched(fromId: string, toId: string): void;
  navigate(path: string): void;
  refresh(): void;
}

/** The track edit that puts a task's result into a working song: written lyrics, or a sung result (Transcribe
 *  melody's covers its section only: `partial`, so the other sections keep their takes). */
export function mergeOp(kind: BackgroundTask['kind'], result: AppliedTask['result'], saved: Song): TrackEdit {
  // Sing covers the sections it sang: the other sections keep their takes.
  if (kind === 'sing') return { kind: 'applySung', result, sungOver: saved, partial: true, keepWritten: true };
  if (kind === 'writeRapLyrics') {
    const rap = (result as { rapLyrics?: Readonly<Record<string, readonly string[]>> } | null)?.rapLyrics;
    if (!rap) throw new Error('a Write rap lyrics result without its rapLyrics');
    return { kind: 'setRapLyrics', lyrics: rap };
  }
  if (kind === 'transcribe') return { kind: 'applySung', result, sungOver: saved, partial: true };
  // Sing ad-libs: its takes on the Ad-libs lane only (the brain refuses them when the song changed under them).
  if (kind === 'adlibs') return { kind: 'applyAdlibTakes', result };
  if (kind === 'aceLayer') return { kind: 'applyAceLayer', result };
  if (kind === 'vocalFx') return { kind: 'applyVocalFx', result };
  if (kind === 'cleanTrack') {
    const r = result as { track?: string; sha256?: string; durationSeconds?: number; lufs?: number } | null;
    if (!r?.track || !r.sha256 || r.durationSeconds === undefined || r.lufs === undefined) throw new Error('a clean-up result without its track and take');
    return { kind: 'setUserAudioTake', track: r.track, sha256: r.sha256, durationSeconds: r.durationSeconds, lufs: r.lufs };
  }
  if (kind === 'transcribeTrack') {
    const r = result as { track?: string; notes?: { onsetSec: number; offsetSec: number; midi: number }[] } | null;
    if (!r?.track || !r.notes) throw new Error('a transcribe track result without its track and notes');
    return { kind: 'setUserAudioNotes', track: r.track, notes: r.notes };
  }
  if (kind === 'aiMelody') {
    const r = result as { lyricsFirst?: Readonly<Record<string, readonly string[]>>; ai?: unknown } | null;
    if (!r?.ai) throw new Error("a Write melody with the AI result without the AI's melody");
    return { kind: 'applyAiMelody', ai: r.ai, ...(r.lyricsFirst ? { lyricsFirst: r.lyricsFirst } : {}) };
  }
  if (kind === 'addSinger') throw new Error('Add a singer has no result to put into a song');
  if (kind === 'speakingVoice') throw new Error('A speaking voice has no result to put into a song');
  if (kind !== 'writeLyrics') throw new Error(`a ${kind} result cannot be put into a song being edited`);
  // Lyrics written first ({ lyricsFirst }: section type → lines), or words written to a melody (section → lines).
  const first = (result as { lyricsFirst?: unknown } | null)?.lyricsFirst;
  if (first !== undefined) return { kind: 'applyLyricsFirst', lyrics: first as Readonly<Record<string, readonly string[]>> };
  return { kind: 'applyLyrics', lyrics: result as Readonly<Record<string, readonly string[]>> };
}

/**
 * Applies a ready task: the brain saves the result into the song as a new version. When that song is open in the
 * editor, the editor switches to the new version; unsaved edits stay, with the result put into them too.
 */
export async function applyReadyTask(task: BackgroundTask, c: ApplyContext): Promise<AppliedTask> {
  const songId = task.songId;
  if (songId === null) throw new Error(`a ${task.kind} task is on no song: it has nothing to apply`);
  const open = c.activeSong?.id === songId;
  const applied = await c.apply(task.id);
  c.switched(songId, applied.songId);
  if (open) {
    const saved = await c.getSong(applied.songId);
    const merged = c.editorDirty && c.viewSong ? await c.mergeResult(c.viewSong, task.kind, applied.result, saved.song) : undefined;
    c.setActiveSong(saved);
    if (merged) c.applyEdit({ kind: 'replaceSong', song: merged });
    c.cacheSong(saved, songId);
    if (c.pathname.includes(`/editor/${songId}`)) c.navigate(c.pathname.replace(`/editor/${songId}`, `/editor/${applied.songId}`));
  }
  c.refresh();
  return applied;
}

/**
 * A task on the open song whose result another page put in (owner 2026-12-11: If I was boss's Lyrics window kept the
 * old words; any page of the account applies ready results, and only that page moved to the new version). `seen` holds
 * each task's song while it ran or waited, as this page saw it; `own` the tasks this page applied.
 */
export function appliedElsewhere(tasks: readonly BackgroundTask[], seen: ReadonlyMap<string, string>, own: ReadonlySet<string>, activeId: string | undefined): BackgroundTask | undefined {
  if (activeId === undefined) return undefined;
  return tasks.find((t) => t.state === 'done' && !own.has(t.id) && seen.get(t.id) === activeId && t.songId !== null && t.songId !== activeId);
}

// ---- a result that just went into the open song (the editor reacts once: Add vocal FX opens its list) -------------

let justApplied: { readonly taskId: string; readonly kind: BackgroundTask['kind']; readonly songId: string } | undefined;
const appliedListeners = new Set<() => void>();

/** A task's result just went into the open song, now the version `songId`. */
export function announceApplied(a: { taskId: string; kind: BackgroundTask['kind']; songId: string }): void {
  justApplied = a;
  for (const l of appliedListeners) l();
}

/** Whether a `kind` result just went into the song `songId`; true once, then it is forgotten. */
export function takeJustApplied(kind: BackgroundTask['kind'], songId: string): boolean {
  if (justApplied?.kind !== kind || justApplied.songId !== songId) return false;
  justApplied = undefined;
  return true;
}

/** The last result that went into the open song (and not yet taken), re-rendering when one does. */
export function useJustApplied() {
  return useSyncExternalStore(
    (fn) => {
      appliedListeners.add(fn);
      return () => appliedListeners.delete(fn);
    },
    () => justApplied,
  );
}

// ---- what is being applied (the hourglass), and what failed --------------------------------------------------------

interface ApplyingState {
  /** The song whose result is going in, while it does. */
  readonly songId: string | undefined;
  /** Per ready task whose result could not go in: why. It is not tried again until the user asks (Tasks menu). */
  readonly failed: Readonly<Record<string, string>>;
}

let applying: ApplyingState = { songId: undefined, failed: {} };
const listeners = new Set<() => void>();
function setApplying(next: ApplyingState) {
  applying = next;
  for (const l of listeners) l();
}

/** Lets a ready task whose result could not go in try again. */
export function tryApplyAgain(taskId: string): void {
  const { [taskId]: _gone, ...failed } = applying.failed;
  setApplying({ ...applying, failed });
}

export function useApplying(): ApplyingState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => applying,
  );
}

/** Applies the user's ready tasks whenever nothing is playing (mounted once, inside the session and the router). */
export function useApplyReadyTasks(): void {
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const player = useLiveState();
  const { data: tasks } = useTasks();
  const { failed } = useApplying();
  const { saver } = useSaver();
  const latest = useRef({ session });
  latest.current = { session };
  const busy = useRef(false);
  const seen = useRef(new Map<string, string>());
  const own = useRef(new Set<string>());

  // The open song moved on to a version another page made with a task's result: this page goes to it too.
  useEffect(() => {
    const list = tasks ?? [];
    const { session: s } = latest.current;
    const activeId = s.activeSong ? saver.versionOf(s.activeSong.id) : undefined;
    const moved = appliedElsewhere(list, seen.current, own.current, activeId);
    for (const t of list) if ((t.state === 'running' || t.state === 'ready') && t.songId !== null) seen.current.set(t.id, saver.versionOf(t.songId));
    if (!moved || busy.current) return;
    seen.current.delete(moved.id);
    if (saver.unsaved()) {
      const message = 'Another page put this result into the song while this one had unsaved edits: reload the song from Songs (your unsaved edits are lost).';
      console.error(`[tasks] ${moved.kind} ${moved.id}: ${message}`);
      setApplying({ ...applying, failed: { ...applying.failed, [moved.id]: message } });
      return;
    }
    busy.current = true;
    const fromId = activeId!;
    const toId = moved.songId!;
    void saver.hold(async () => {
      const saved = await songsApi.get(toId);
      saver.switched(fromId, toId);
      saver.stateChanged();
      latest.current.session.setActiveSong(saved);
      queryClient.setQueryData(songsQueryKeys.song(saved.id), saved);
      queryClient.removeQueries({ queryKey: songsQueryKeys.song(fromId) });
      const path = window.location.pathname;
      if (path.includes(`/editor/${fromId}`)) navigate(path.replace(`/editor/${fromId}`, `/editor/${toId}`), { replace: true });
      void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
    }).then(
      () => undefined,
      (err: unknown) => {
        const message = `Could not open the new version of the song: ${err instanceof Error ? err.message : String(err)}`;
        console.error(`[tasks] ${moved.kind} ${moved.id}: ${message}`);
        setApplying({ ...applying, failed: { ...applying.failed, [moved.id]: message } });
      },
    ).finally(() => {
      busy.current = false;
    });
  }, [tasks, saver, queryClient, navigate]);

  useEffect(() => {
    if (busy.current) return;
    const next = (tasks ?? []).find((t) => shouldApply(t, player.status) && !failed[t.id]);
    if (!next) return;
    busy.current = true;
    own.current.add(next.id);
    // The result goes in on its own (saver.hold): every save asked for before it goes first, and none runs until it
    // is done (a later Save waits behind it): the brain saves the result over the project's version, and a save
    // meanwhile would race it. Unsaved edits get the result merged in,
    // and the autosave saves them over the new version afterwards.
    let open = false;
    void saver.hold(() => {
      const { session: s } = latest.current;
      // the ids as they are now: a save just made may not have re-rendered yet
      const activeSong = s.activeSong ? { ...s.activeSong, id: saver.versionOf(s.activeSong.id) } : undefined;
      const task = next.songId === null ? next : { ...next, songId: saver.versionOf(next.songId) };
      open = activeSong !== undefined && activeSong.id === task.songId;
      setApplying({ ...applying, songId: open && task.songId !== null ? task.songId : undefined });
      return applyReadyTask(task, {
        activeSong,
        editorDirty: saver.unsaved(),
        viewSong: s.viewSong,
        pathname: window.location.pathname,
        apply: (id) => tasksApi.apply(id),
        getSong: (id) => songsApi.get(id),
        mergeResult: async (song, kind, result, saved) => (await tracksApi.edit(song, mergeOp(kind, result, saved))).song,
        // the saver's later saves wait for the page to render the new version (what the editor says until then is old)
        setActiveSong: (song) => {
          saver.stateChanged();
          s.setActiveSong(song);
        },
        applyEdit: (command) => {
          saver.stateChanged();
          s.applyEdit(command);
        },
        cacheSong: (saved, oldId) => {
          queryClient.setQueryData(songsQueryKeys.song(saved.id), saved);
          queryClient.removeQueries({ queryKey: songsQueryKeys.song(oldId) });
        },
        switched: (fromId, toId) => saver.switched(fromId, toId),
        navigate: (path) => navigate(path, { replace: true }),
        refresh: () => {
          void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
          void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
        },
      });
    }).then(
      (applied) => {
        setApplying({ ...applying, songId: undefined });
        if (open) announceApplied({ taskId: next.id, kind: next.kind, songId: applied.songId });
      },
      (err: unknown) => {
        const message = `Could not go into the song: ${err instanceof Error ? err.message : String(err)}`;
        console.error(`[tasks] ${next.kind} ${next.id}: ${message}`);
        setApplying({ songId: undefined, failed: { ...applying.failed, [next.id]: message } });
        void queryClient.invalidateQueries({ queryKey: tasksQueryKey });
      },
    ).finally(() => {
      busy.current = false;
    });
  }, [tasks, player.status, queryClient, navigate, failed, saver]);
}

/** The hourglass over the page while a result goes into the open song. */
export function ApplyingOverlay() {
  const { songId } = useApplying();
  if (!songId) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50" role="status" aria-live="polite">
      <div className="flex items-center gap-3 rounded-[10px] border border-line bg-panel px-5 py-4 text-[15px] text-white shadow-2xl">
        <span className="animate-pulse text-[22px]" aria-hidden>
          ⏳
        </span>
        Updating the song…
      </div>
    </div>
  );
}

/** Seconds since `iso`, refreshed every second while `active`. */
export function useElapsed(iso: string, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
}
