import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';

import { renderInFlight, renderLabel, songsApi, songsQueryKeys, type ReplayResult } from '../api/songs';
import { useSession } from '../state/session';
import { useSaver } from '../state/autosave';
import { saveStatusLabel, type SaveStatus } from '../state/saver';
import { useRenderStatus, useSaveSong, useStartRender } from '../state/useSongActions';
import type { EditorTab } from '../pages/EditorPage';
import { genreLabel } from '../types/genres';
import { ExportDialog } from '../export/ExportDialog';

/**
 * The editor's control bar, laid out like a DAW's, below the app's
 * navigation (AppHeader): a way back to the songs, song name and save state, undo/redo on the left;
 * the views, Save and Export on the right. (The Song tab's transport sits
 * above its mixer; the music video page has none.) The ⟳ button replays the
 * generator to verify determinism.
 */
export function EditorHeader({ tab }: { tab: EditorTab }) {
  const navigate = useNavigate();
  const { songId } = useParams<{ songId: string }>();
  const {
    activeSong,
    viewSong,
    setLastReplay,
    lastReplay,
    canUndo,
    canRedo,
    editorDirty,
    applyEdit,
  } = useSession();

  const save = useSaveSong();
  const { status: saveStatus } = useSaver();
  const renderStatus = useRenderStatus(activeSong?.id);
  const startRender = useStartRender();
  const rendering = renderInFlight(renderStatus.data) || startRender.isPending;
  const [exportOpen, setExportOpen] = useState(false);
  // a failed save shows in the indicator (Not saved: why)
  const actionError = startRender.error;

  const replay = useMutation<ReplayResult, Error>({
    mutationFn: () => songsApi.replay(activeSong!.id),
    onSuccess: (data) => setLastReplay(data),
  });

  const setTab = (t: EditorTab) => {
    if (songId) navigate(`/editor/${songId}/${tab2Path(t)}`);
  };

  const pill =
    'h-8 rounded-[5px] border border-black/60 bg-gradient-to-b from-[#3b3d43] to-[#2b2c31] px-3 text-[12px] font-semibold text-[#e2e3e7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:from-[#45474e] disabled:opacity-45';

  return (
    <header className="relative z-40 flex h-[56px] w-full shrink-0 items-center gap-4 border-b border-black/80 bg-gradient-to-b from-[#36383e] to-[#2a2b30] px-4 text-[#e2e3e7]">
      {/* Left: back to the song list, song, undo/redo (the app's navigation is above). */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('/studio')}
          data-producer="songs"
          className="shrink-0 rounded-[6px] border border-black/60 bg-[#1f2023] px-2.5 py-1 text-[12px] font-semibold text-[#e2e3e7] hover:bg-[#2c2d32]"
          title="Back to your songs"
        >
          ← Songs
        </button>
        <div className="flex min-w-0 flex-col leading-tight">
          {activeSong ? <EditableTitle songId={activeSong.id} title={activeSong.project.title} /> : <span className="text-[13px] font-semibold text-white">Untitled</span>}
          <span className="text-[10px] text-[#9a9ba3]">
            {viewSong ? <span title="Genre · key · tempo">{songMeta(viewSong)}</span> : null}
            {lastReplay ? (
              <span className={lastReplay.ok ? 'text-ok' : 'text-err'} title={lastReplay.hash}>
                {' '}· replay {lastReplay.ok ? 'ok' : 'mismatch'}
              </span>
            ) : null}
          </span>
        </div>
        <div className="ml-2 flex shrink-0 items-center">
          <IconBtn label={canUndo ? 'Undo (Ctrl+Z)' : 'Nothing to undo'} onClick={() => applyEdit({ kind: 'undo' })} disabled={!canUndo}>
            ↶
          </IconBtn>
          <IconBtn label={canRedo ? 'Redo (Ctrl+Shift+Z)' : 'Nothing to redo'} onClick={() => applyEdit({ kind: 'redo' })} disabled={!canRedo}>
            ↷
          </IconBtn>
        </div>
      </div>


      {/* Right: views, save, export. */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
        <nav className="flex rounded-[6px] border border-black/60 bg-[#1f2023] p-0.5" aria-label="Editor views">
          <TabLink active={tab === 'timeline'} onClick={() => setTab('timeline')}>Song</TabLink>
          <TabLink active={tab === 'video'} onClick={() => setTab('video')}>Music Video</TabLink>
          <TabLink active={tab === 'history'} onClick={() => setTab('history')}>History</TabLink>
        </nav>
        <IconBtn label={replay.isPending ? 'Verifying…' : 'Verify determinism (replay)'} onClick={() => replay.mutate()} disabled={!activeSong || replay.isPending}>
          ⟳
        </IconBtn>
        {actionError ? (
          <span className="max-w-[180px] truncate text-[11px] text-err" title={actionError.message}>
            {actionError.message}
          </span>
        ) : null}
        <SaveIndicator status={saveStatus} />
        {editorDirty ? (
          <>
            <button type="button" onClick={() => applyEdit({ kind: 'revertToOriginal' })} className={pill} title="Discard the edits made since the last save">
              Revert
            </button>
            <button type="button" data-producer="save" onClick={() => save.mutate()} disabled={save.isPending || saveStatus.state === 'saving'} className={pill} title="Save the edited song now (it also saves by itself 2 seconds after the last change)">
              Save
            </button>
          </>
        ) : null}
        <button
          type="button"
          onClick={() => setExportOpen(true)}
          data-producer="export"
          disabled={!activeSong}
          className="h-8 rounded-[5px] border border-black/60 bg-gradient-to-b from-[#e0322b] to-[#b5221d] px-3.5 text-[12px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)] hover:from-[#ec3d35] disabled:opacity-50"
          title="Mix, stems, MIDI, REAPER and Logic exports"
        >
          {rendering ? `Exporting: ${renderLabel(renderStatus.data)}` : 'Export…'}
        </button>
        {exportOpen ? <ExportDialog onClose={() => setExportOpen(false)} /> : null}
      </div>
    </header>
  );
}

/** The song's genre, key and tempo under its title ("Bright Pop · A major · 120 BPM"), as the Projects page shows
 *  them; a song without a genre shows only its key and tempo. */
export function songMeta(song: { readonly genre?: string | undefined; readonly key: string; readonly bpm: number }): string {
  return [song.genre === undefined ? null : genreLabel(song.genre), song.key, `${song.bpm} BPM`].filter((x) => x !== null).join(' · ');
}

/** The song's title: click to rename (Enter saves, Escape cancels). */
function EditableTitle({ songId, title }: { songId: string; title: string }) {
  const { setActiveTitle } = useSession();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const rename = useMutation({
    mutationFn: (t: string) => songsApi.rename(songId, t),
    onSuccess: ({ project }) => {
      setActiveTitle(project.title);
      void queryClient.invalidateQueries({ queryKey: songsQueryKeys.list });
      setDraft(undefined);
    },
  });
  const commit = () => {
    if (draft === undefined) return;
    const t = draft.trim();
    if (!t || t === title) {
      setDraft(undefined);
      return;
    }
    rename.mutate(t);
  };
  if (draft !== undefined) {
    return (
      <span className="flex items-center gap-2">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            else if (e.key === 'Escape') setDraft(undefined);
          }}
          maxLength={120}
          disabled={rename.isPending}
          aria-label="Song title"
          className="h-6 w-[240px] rounded-[4px] border border-white/40 bg-black/40 px-1.5 text-[13px] font-semibold text-white outline-none focus:border-white"
        />
        {rename.isError ? <span className="text-[11px] text-err" title={rename.error.message}>Not renamed</span> : null}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setDraft(title)}
      className="max-w-[260px] truncate rounded-[4px] px-1 -mx-1 text-left text-[13px] font-semibold text-white hover:bg-white/10"
      title="Rename the song"
    >
      {title}
    </button>
  );
}

/** Saved, Saving…, ● Unsaved edits (the autosave is due), or Not saved: why. */
function SaveIndicator({ status }: { status: SaveStatus }) {
  const label = saveStatusLabel(status);
  const tone = status.state === 'failed' ? 'text-err' : status.state === 'pending' ? 'text-accent' : 'text-[#9a9ba3]';
  return (
    <span className={`max-w-[220px] truncate text-[11px] ${tone}`} title={label} role={status.state === 'failed' ? 'alert' : 'status'}>
      {label}
    </span>
  );
}

function TabLink({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`h-7 rounded-[4px] px-3 text-[12px] font-semibold ${active ? 'bg-[#4a4c53] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]' : 'text-[#a9aab1] hover:text-white'}`}
    >
      {children}
    </button>
  );
}

function IconBtn({
  label,
  children,
  onClick,
  disabled,
}: {
  label: string;
  children: React.ReactNode;
  onClick?(): void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`mx-0.5 flex h-8 w-8 items-center justify-center rounded-[5px] text-[16px] ${
        disabled ? 'cursor-not-allowed text-white/25' : 'text-[#d9dade] hover:bg-white/10 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

function tab2Path(t: EditorTab): string {
  return t;
}
