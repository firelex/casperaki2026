import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import type { Song } from '@casperaki/song-schema';

import type { TrackEdit } from '../../api/tracks';
import { vocalFxPreviewUrl } from '../../api/vocalFx';
import { fnv1a } from '../../audio/useLiveTransport';
import { staleTakes } from '../singing';
import { editTicks, rejectOp, ROWS_CHANGED, sameRows, saveOp, toggleTick, vocalFxRows, type VocalFxRowData } from './vocalFxList';

// Add vocal FX's list (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, "What the person sees"): where each effect
// is, heard with and without it or in the song; Edit chooses which are used (no new render).

/** One audio element for the whole list (as in TaskSteps): playing a preview stops the one before. */
let preview: HTMLAudioElement | undefined;

function stopPreview(): void {
  preview?.pause();
}

/** Plays `url`, or stops it when it is the one playing. */
function togglePreview(url: string): Promise<void> {
  preview ??= new Audio();
  if (preview.src.endsWith(url) && !preview.paused) {
    preview.pause();
    return Promise.resolve();
  }
  preview.pause();
  preview.src = url;
  return preview.play();
}

const SMALL = 'h-7 rounded-full border border-white/25 bg-transparent px-3 text-[12px] text-white hover:border-white/60 hover:bg-transparent';

/** One effect: tick, section, words, effect, reason, its play buttons (none when it is out of date), and Reject
 *  (outside Edit: rejecting changes the rows, which would end Edit). */
export function VocalFxRow({
  row,
  editing,
  ticked,
  onTick,
  onPlay,
  onInSong,
  onReject,
  busy = false,
  highlighted = false,
}: {
  row: VocalFxRowData;
  editing: boolean;
  ticked: boolean;
  onTick(): void;
  onPlay(which: 'with' | 'without'): void;
  onInSong(): void;
  onReject(): void;
  /** An edit of the list is being sent: Reject waits. */
  busy?: boolean;
  /** The row of the effect clicked on the timeline (Pro mode): marked and scrolled to. */
  highlighted?: boolean;
}) {
  return (
    <li
      data-fx-id={row.id}
      className={`flex items-center gap-3 rounded-[8px] px-3 py-2 text-[13px] ${highlighted ? 'bg-white/[0.10] ring-1 ring-accent' : 'bg-white/[0.04]'}`}
      aria-label={`${row.effect} on “${row.words}” in ${row.section}`}
      {...(highlighted ? { 'aria-current': true } : {})}
    >
      <span className="flex w-5 shrink-0 justify-center">
        {editing ? (
          <Checkbox checked={ticked} onChange={onTick} disabled={row.state === 'outOfDate'} aria-label={`Use the ${row.effect.toLowerCase()} on “${row.words}”`} />
        ) : ticked ? (
          <span aria-label="used">✓</span>
        ) : null}
      </span>
      <span className="w-[84px] shrink-0 text-white/70">{row.section}</span>
      <span className="w-[140px] shrink-0 truncate text-white">“{row.words}”</span>
      <span className="w-[100px] shrink-0 font-medium text-white">{row.effect}</span>
      <span className="min-w-0 flex-1 truncate text-white/55">{row.reason}</span>
      {row.state === 'outOfDate' ? (
        <span className="shrink-0 text-[12px] text-white/45">{row.outOfDateNote !== undefined ? row.outOfDateNote : 'out of date: run Add vocal FX again'}</span>
      ) : (
        <span className="flex shrink-0 items-center gap-1">
          {row.state === 'takeMuted' ? <span className="mr-1 text-[12px] text-white/45">silent: its take is muted here (for example under the rap)</span> : null}
          {row.previewNote !== undefined ? (
            <span className="mr-1 text-[12px] text-white/45">{row.previewNote}</span>
          ) : (
            <>
              <Button type="button" size="sm" variant="outline" className={SMALL} onClick={() => onPlay('with')}>
                ▶ with
              </Button>
              <Button type="button" size="sm" variant="outline" className={SMALL} onClick={() => onPlay('without')}>
                ▶ without
              </Button>
            </>
          )}
          {row.state === 'playing' ? (
            <Button type="button" size="sm" variant="outline" className={SMALL} onClick={onInSong}>
              ▶ in song
            </Button>
          ) : null}
        </span>
      )}
      {editing ? null : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 shrink-0 rounded-full px-3 text-[12px] text-white/60 hover:bg-white/10 hover:text-white"
          disabled={busy}
          title="Remove this effect; Add vocal FX will not suggest it on these words here again"
          aria-label={`Reject the ${row.effect.toLowerCase()} on “${row.words}”`}
          onClick={onReject}
        >
          Reject
        </Button>
      )}
    </li>
  );
}

/** The song's vocal effects; Edit turns the ticks into checkboxes, Save stores the choice, Cancel throws it away. */
export function VocalFxWindow({
  song,
  songId,
  onClose,
  runEdit,
  playFrom,
  focusId,
}: {
  song: Song;
  /** The saved song the previews are made from. */
  songId: string;
  onClose(): void;
  runEdit: (op: TrackEdit, label: string) => Promise<void>;
  playFrom: (sec: number) => void;
  /** Opened from an effect's block on the timeline: its row is highlighted and scrolled into view. */
  focusId?: string | undefined;
}) {
  // Shared with the timeline's greyed takes (same key).
  const stale = useQuery({ queryKey: ['stale-takes', fnv1a(JSON.stringify(song))], queryFn: () => staleTakes(song) });
  /** Edit: the ticks, and the rows (ids, in order) it started on. */
  const [edit, setEdit] = useState<{ ticks: Set<string>; ids: string[] } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  useEffect(() => stopPreview, []);
  const rows = stale.data ? vocalFxRows(song, stale.data) : undefined;
  const listRef = useRef<HTMLUListElement>(null);
  /** The effect clicked on the timeline was not in the list when it opened (decided once: rejecting that effect
   *  afterwards removes its row, which is not this). */
  const [focusMissing, setFocusMissing] = useState(false);
  // Scroll to the row clicked on the timeline once the list is there.
  const rowsShown = rows !== undefined;
  useEffect(() => {
    if (focusId === undefined || !rowsShown) return;
    const el = listRef.current?.querySelector(`[data-fx-id="${CSS.escape(focusId)}"]`);
    setFocusMissing(el === null || el === undefined);
    el?.scrollIntoView({ block: 'center' });
    // Once, when the list first shows (or the focus changes): not again when its rows change.
  }, [focusId, rowsShown]);
  const ticks = edit?.ticks;
  const editing = edit !== undefined;
  // The rows changed under Edit (a result went in, an undo): leave Edit, so a new row is never switched off unseen.
  useEffect(() => {
    if (edit && rows && !saving && !sameRows(edit.ids, rows)) {
      setEdit(undefined);
      setError(ROWS_CHANGED);
    }
  }, [edit, rows, saving]);
  const setTicks = (t: Set<string> | undefined) => setEdit(t === undefined || !rows ? undefined : { ticks: t, ids: rows.map((r) => r.id) });

  const play = (row: VocalFxRowData, which: 'with' | 'without') => {
    setError(undefined);
    togglePreview(vocalFxPreviewUrl(songId, row.id, which)).catch((err: unknown) =>
      setError(`Could not play the ${row.effect.toLowerCase()} on “${row.words}” ${which} it: ${err instanceof Error ? err.message : String(err)}`),
    );
  };
  const reject = async (row: VocalFxRowData) => {
    stopPreview();
    setSaving(true);
    setError(undefined);
    try {
      await runEdit(rejectOp(row), 'Rejecting a vocal FX');
    } catch (err) {
      setError(`Rejecting the ${row.effect.toLowerCase()} on “${row.words}” failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };
  const save = async () => {
    if (!rows || !ticks) throw new Error('Save without the list in Edit');
    setSaving(true);
    setError(undefined);
    try {
      await runEdit(saveOp(rows, ticks), 'Choosing vocal FX');
      setEdit(undefined);
    } catch (err) {
      setError(`Choosing vocal FX failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="flex max-h-[90vh] w-[min(980px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white sm:max-w-none">
        <div className="flex items-start gap-3 border-b border-line/60 px-5 py-4 pr-12">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[17px] font-semibold text-white">Vocal FX</DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-white/55">
              Effects on the lead vocal, each on a word or line. Hear each with and without it; Edit chooses which are used; Reject removes one, and it is not suggested there again. Running Add vocal FX again keeps the ticked ones.
            </DialogDescription>
          </div>
          {rows && rows.length > 0 ? (
            editing ? (
              <span className="flex gap-2">
                <Button type="button" size="sm" variant="ghost" className="rounded-full text-white/80 hover:bg-white/10 hover:text-white" disabled={saving} onClick={() => setTicks(undefined)}>
                  Cancel
                </Button>
                <Button type="button" size="sm" className="rounded-full bg-white text-black hover:bg-white/90" disabled={saving} onClick={() => void save()}>
                  Save
                </Button>
              </span>
            ) : (
              <Button type="button" size="sm" variant="outline" className={SMALL} onClick={() => {
                  setError(undefined);
                  setTicks(editTicks(rows));
                }}>
                Edit
              </Button>
            )
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {stale.isError ? (
            <p className="text-[13px] text-err">Could not check the sung takes: {stale.error.message}</p>
          ) : !rows ? (
            <p className="text-[13px] text-white/55">Reading the effects…</p>
          ) : rows.length === 0 ? (
            <p className="text-[13px] text-white/55">No vocal FX yet. Use Add vocal FX on the Vocal track.</p>
          ) : (
            <ul ref={listRef} className="flex flex-col gap-1">
              {rows.map((r) => (
                <VocalFxRow
                  key={r.id}
                  row={r}
                  editing={editing}
                  ticked={ticks ? ticks.has(r.id) : r.on}
                  onTick={() => setEdit((e) => (e ? { ...e, ticks: toggleTick(e.ticks, r.id) } : e))}
                  onPlay={(which) => play(r, which)}
                  onInSong={() => {
                    stopPreview();
                    playFrom(r.inSongSec);
                  }}
                  onReject={() => void reject(r)}
                  busy={saving}
                  highlighted={r.id === focusId}
                />
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line/60 px-5 py-3 text-[12px]">
          <span className={error || (focusMissing && !saving) ? 'text-err' : 'text-white/55'} role={error || (focusMissing && !saving) ? 'alert' : 'status'}>
            {error ?? (saving ? (editing ? 'Choosing vocal FX…' : 'Rejecting…') : focusMissing ? 'The effect clicked on the timeline is no longer in the song.' : '')}
          </span>
          <button type="button" onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-white/80 hover:text-white">
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
