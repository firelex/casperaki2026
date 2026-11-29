import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import { songsApi, songsQueryKeys } from '../api/songs';
import { AUTOSAVE_DELAY_MS, Saver, warnBeforeUnload, type SaveStatus } from './saver';
import { useSession } from './session';

/**
 * The page's one saver of the editor's song (state/saver.ts): the autosave a short while after the last change, and
 * every other save of the working copy (Save, a task starting, a vocal-fx edit) through it. A save switches the editor
 * to the new version as a save always has: the caches primed, the URL on the new id. Leaving the page with unsaved
 * edits asks first.
 */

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
    adopt: (saved, working, fromId) => {
      const s = latest.current;
      queryClient.setQueryData(songsQueryKeys.song(saved.id), saved);
      if (fromId !== saved.id) queryClient.removeQueries({ queryKey: songsQueryKeys.song(fromId) });
      void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
      // the person opened another song while it was saving: that one stays open
      if (!s.activeSong || ref.current!.versionOf(s.activeSong.id) !== saved.id) return;
      s.markSaved(saved, working);
      // the address as it is now (the page may not have re-rendered since the save before)
      const path = window.location.pathname;
      if (fromId !== saved.id && path.includes(`/editor/${fromId}`)) navigate(path.replace(`/editor/${fromId}`, `/editor/${saved.id}`), { replace: true });
    },
    status: setStatus,
    delayMs: AUTOSAVE_DELAY_MS,
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (h) => window.clearTimeout(h as number),
  });
  const saver = ref.current;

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

  return <SaverContext.Provider value={{ saver, status }}>{children}</SaverContext.Provider>;
}

export function useSaver(): SaverState {
  const ctx = useContext(SaverContext);
  if (!ctx) throw new Error('useSaver must be used inside <SaverProvider>');
  return ctx;
}
