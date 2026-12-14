import { useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';

import { AppHeader } from '../layout/AppHeader';
import { EditorHeader } from '../layout/EditorHeader';
import { StatusBar } from '../layout/StatusBar';
import { MusicVideoView } from '../editor/MusicVideoView';
import { AssistantPanel } from '../editor/AssistantPanel';
import { useSongFacts } from '../editor/useSongFacts';
import { PRODUCER_FLAG } from '../producer/bridge';
import { useProducerBridge } from '../producer/useProducerBridge';
import { useProducerState } from '../producer/useProducerState';
import { TimelineView } from '../editor/TimelineView';
import { HistoryView } from '../editor/HistoryView';
import { songsApi, songsQueryKeys } from '../api/songs';
import { useSession } from '../state/session';
import { projectAddressFor } from '../editor/songAddress';

export type EditorTab = 'timeline' | 'video' | 'history';

/**
 * Editor screen, laid out like a DAW window:
 *   - top:    <AppHeader>     the app's navigation, as on every page (compact)
 *             <EditorHeader>  control bar (song · transport · views · export)
 *   - main:   the view (tracks with the mixer, or the music video)
 *   - bottom: <StatusBar>     playback status and downloads
 *
 * The view is route-driven so the URL is the source of truth (1/2
 * keyboard shortcuts also work).
 */
export function EditorPage({ tab }: { tab: EditorTab }) {
  const { songId } = useParams<{ songId: string }>();
  const navigate = useNavigate();
  const { activeSong, setActiveSong, applyEdit, canUndo, canRedo } = useSession();

  // The address is the song's own id (owner 2026-12-11: "Can we not stay on a song?"); saves change only the version
  // it is on. An old address (a version id) finds the song as it is now and is replaced by the song's.
  const open = activeSong !== undefined && (activeSong.project.projectId === songId || activeSong.id === songId);
  const deepLink = useQuery({
    queryKey: songsQueryKeys.at(songId ?? ''),
    queryFn: ({ signal }) => songsApi.getAt(songId as string, signal),
    enabled: Boolean(songId) && !open,
    retry: 0,
    staleTime: 0,
    gcTime: 0,
  });

  // A song opened by its version id (New song) moves to the song's own address at once.
  useEffect(() => {
    if (!songId) return;
    const address = projectAddressFor(songId, activeSong);
    if (address !== undefined) navigate(`/editor/${address}/${tab}`, { replace: true });
  }, [songId, activeSong, tab, navigate]);

  useEffect(() => {
    if (!deepLink.data || open) return;
    setActiveSong(deepLink.data);
    if (songId !== deepLink.data.project.projectId) navigate(`/editor/${deepLink.data.project.projectId}/${tab}`, { replace: true });
  }, [deepLink.data, open, setActiveSong, songId, tab, navigate]);

  // Keyboard tab switching — rory-fe Editor.vue `Digit1/2` (Song, Music Video) — plus
  // standard undo/redo for the edit session.
  useEffect(() => {
    if (!songId) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(input|textarea|select)$/i.test(t.tagName)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && (e.code === 'KeyZ' || e.key === 'z')) {
        e.preventDefault();
        if (canUndo) applyEdit({ kind: 'undo' });
        return;
      }
      if (
        (mod && e.shiftKey && (e.code === 'KeyZ' || e.key === 'Z')) ||
        (mod && (e.code === 'KeyY' || e.key === 'y'))
      ) {
        e.preventDefault();
        if (canRedo) applyEdit({ kind: 'redo' });
        return;
      }
      if (e.code === 'Digit1') navigate(`/editor/${songId}/timeline`);
      if (e.code === 'Digit2') navigate(`/editor/${songId}/video`);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navigate, songId, applyEdit, canUndo, canRedo]);

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#1b1c1f]">
      <AppHeader compact />
      <EditorHeader tab={tab} />

      <div className="flex-1 min-h-0 relative flex">
        {!activeSong ? (
          <LoadingState error={deepLink.error} loading={deepLink.isLoading} />
        ) : (
          <div className="relative min-w-0 flex-1">
            <TabBody tab={tab} />
          </div>
        )}
      </div>

      <StatusBar />
      {window.sessionStorage.getItem(PRODUCER_FLAG) === '1' ? <ProducerBridgeMount /> : null}
    </div>
  );
}

function TabBody({ tab }: { tab: EditorTab }) {
  if (tab === 'video') return <MusicVideoView />;
  if (tab === 'history') return <HistoryView />;
  // The Song tab: the tracks, with the song assistant alongside (collapsible).
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <TimelineView />
      </div>
      <AssistantPanel />
    </div>
  );
}

/** The AI producer's bridge, for as long as the editor page is open on any tab (only with the producer's session flag): the song facts the assistant
 *  gets, whether an edit is settling and the Tasks menu's jobs. */
function ProducerBridgeMount() {
  const { songId } = useParams<{ songId: string }>();
  if (!songId) throw new Error('The producer bridge: no song id in the route');
  const { facts } = useSongFacts(songId);
  // The song's title is the saved project's (songs themselves carry none), as the Studio's header shows it.
  const { activeSong } = useSession();
  const title = activeSong?.project.title;
  const withTitle = useMemo(() => ({ ...facts, title }), [facts, title]);
  const { state, tasks } = useProducerState();
  useProducerBridge(withTitle, state, tasks);
  return null;
}

function LoadingState({
  error,
  loading,
}: {
  error: Error | null;
  loading: boolean;
}) {
  return (
    <div className="flex-1 h-full flex flex-col items-center justify-center text-center px-8 gap-3">
      {loading ? (
        <>
          <div
            className="h-3 w-3 rounded-full bg-accent animate-pulse"
            aria-hidden="true"
          />
          <p className="text-muted text-[14px]">Loading song from brain…</p>
        </>
      ) : error ? (
        <>
          <p className="text-err text-[14px] font-mono">{error.message}</p>
          <p className="text-dim text-[12px]">
            This song is not in your projects (it may have been deleted, or
            saved under a new id). Go back to Projects and open it from there.
          </p>
        </>
      ) : (
        <p className="text-muted text-[14px]">No song selected.</p>
      )}
    </div>
  );
}
