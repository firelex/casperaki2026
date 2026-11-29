import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import { songsApi, songsQueryKeys, type GeneratedSong } from '../api/songs';
import { setProMixVersionOf } from '../audio/proMix';
import type { Song } from '@casperaki/song-schema';
import { AUTOSAVE_DELAY_MS, Saver, warnBeforeUnload, type SaveStatus } from './saver';
import { useSession, type SessionState } from './session';

/**
 * The page's one saver of the editor's song (state/saver.ts): the autosave a short while after the last change, and
 * every other save of the working copy (Save, a task starting, a vocal-fx edit) through it. A save switches the editor
 * to the new version as a save always has: the caches primed, the URL on the new id. Leaving the page with unsaved
 * edits asks first.
 */

/** What adopting a save needs: the session as last rendered, the saver's versions, the song caches and the router. */
export interface AdoptContext {
  readonly session: Pick<SessionState, 'activeSong' | 'markSaved'>;
  versionOf(id: string): string;
  readonly cache: { set(song: GeneratedSong): void; forget(id: string): void; refreshList(): void };
  /** The address as it is now (the page may not have re-rendered since the save before). */
  readonly pathname: string;
  navigate(path: string): void;
}

/**
 * A save went through (`saved`, over `fromId`, the working copy `working`): the caches are primed (the old version's
 * forgotten) and the list refreshed; when the editor is still on that song, it goes on to the new version
 * (markSaved: not dirty unless edited meanwhile, undo kept) and the address moves to the new id on the same tab.
 * False, and the editor left alone, when another song was opened meanwhile.
 */
export function adoptSaved(c: AdoptContext, saved: GeneratedSong, working: Song, fromId: string): boolean {
  c.cache.set(saved);
  if (fromId !== saved.id) c.cache.forget(fromId);
  c.cache.refreshList();
  // the saver has already moved fromId on to saved.id: the open song is this one when its id leads there
  if (!c.session.activeSong || c.versionOf(c.session.activeSong.id) !== saved.id) return false;
  c.session.markSaved(saved, working);
  if (fromId !== saved.id && c.pathname.includes(`/editor/${fromId}`)) c.navigate(c.pathname.replace(`/editor/${fromId}`, `/editor/${saved.id}`));
  return true;
}

interface SaverState {
  readonly saver: Saver;
  readonly status: SaveStatus;
}

const SaverContext = createContext<SaverState | undefined>(undefined);

export function SaverProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const latest = useRef(session);
  latest.current = session;
  const [status, setStatus] = useState<SaveStatus>({ state: 'saved' });
  const ref = useRef<Saver | undefined>(undefined);
  ref.current ??= new Saver({
    editor: () => {
      const s = latest.current;
      if (!s.activeSong || !s.editor) return undefined;
      return { songId: s.activeSong.id, working: s.editor.working, dirty: s.editor.dirty };
    },
    put: (songId, song) => songsApi.save(songId, song),
    adopt: (saved, working, fromId) =>
      adoptSaved(
        {
          session: latest.current,
          versionOf: (id) => ref.current!.versionOf(id),
          cache: {
            set: (song) => queryClient.setQueryData(songsQueryKeys.song(song.id), song),
            forget: (id) => queryClient.removeQueries({ queryKey: songsQueryKeys.song(id) }),
            refreshList: () => void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list }),
          },
          pathname: window.location.pathname,
          navigate: (path) => navigate(path, { replace: true }),
        },
        saved,
        working,
        fromId,
      ),
    status: setStatus,
    delayMs: AUTOSAVE_DELAY_MS,
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
  });
  const saver = ref.current;
  // the pro mixer saves its changes on the version the editor is on now
  useEffect(() => setProMixVersionOf((id) => saver.versionOf(id)), [saver]);
  // every render of the editor: what editor() says is current again (saves waiting for it go on)
  useEffect(() => saver.rendered());

  // Every change of the working copy (an edit, undo, redo, a result merged in, another song opened).
  const working = session.editor?.working;
  useEffect(() => {
    saver.changed();
  }, [saver, working]);

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => warnBeforeUnload(e, saver.unsaved());
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [saver]);

  const value = useMemo(() => ({ saver, status }), [saver, status]);
  return <SaverContext.Provider value={value}>{children}</SaverContext.Provider>;
}

export function useSaver(): SaverState {
  const ctx = useContext(SaverContext);
  if (!ctx) throw new Error('useSaver must be used inside <SaverProvider>');
  return ctx;
}
