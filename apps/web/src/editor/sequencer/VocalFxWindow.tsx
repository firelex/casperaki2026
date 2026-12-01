import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@teamsuzie/ui';

import type { Song } from '@casperaki/song-schema';
import { vocalFxOf } from '@casperaki/song-schema/vocal-fx';
import { leadAndRapLinesOf, type PlaceMoment } from '@casperaki/song-schema/vocal-fx-moments';

import type { TrackEdit } from '../../api/tracks';
import { vocalFxPreviewUrl } from '../../api/vocalFx';
import { fnv1a } from '../../audio/useLiveTransport';
import { staleTakes } from '../singing';
import {
  APPROVED_TICK_HINT,
  editTicks,
  rejectOp,
  ROWS_CHANGED,
  chooseOp,
  groupTicked,
  sameRows,
  saveOp,
  selectedOf,
  toggleGroupTick,
  unapproveOp,
  VOCAL_FX_STATES_HINT,
  vocalFxGroups,
  vocalFxRows,
  type VocalFxGroupData,
  type VocalFxRowData,
} from './vocalFxList';
import { approveEveryMessage, approvePlan, everyLabel, planMessage, playingTakes, rapTakePlays, rerenderPlan, type PlaceContext } from './vocalFxPlace';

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

/** "▶ in song" on an unticked suggestion: the song mutes it ("▶ with" plays its preview regardless). */
export const IN_SONG_OFF_HINT = 'switched off — tick it or approve it to hear it in the song';

/** What the list says after an edit it saved at once took other unsaved edits along (owner 2026-11-29: nothing is
 *  lost). */
export function savedNotice(r: { readonly withOtherEdits: boolean }): string | undefined {
  return r.withOtherEdits ? 'Saved, including your other changes.' : undefined;
}

const SMALL = 'h-7 rounded-full border border-white/25 bg-transparent px-3 text-[12px] text-white hover:border-white/60 hover:bg-transparent';

/** One effect: tick, section, words, effect, reason, Pending or Approved, its play buttons (none when it is out of
 *  date), and Approve or Unapprove and Reject (outside Edit: they change the rows, which would end Edit). In Edit an
 *  approved row's tick is locked on. */
export function VocalFxRow({
  row,
  editing,
  ticked,
  onTick,
  onPlay,
  onInSong,
  onReject,
  onApprove,
  onUnapprove,
  approveEvery,
  rerender,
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
  onApprove(): void;
  onUnapprove(): void;
  /** "Approve in every Chorus" (owner 2026-11-29): the type's sections' label and what it does; absent when the
   *  section's type can't be told or it has no other section of its type. Approve then offers "here" or there. */
  approveEvery?: { readonly label: string; onSelect(): void };
  /** Re-render (owner 2026-11-29): an effect made by an older version, rendered again in its place with full previews
   *  (arriving approved); offered only where its moment still fits. `note`: what it will warn about or displace. */
  rerender?: { readonly note: string; onSelect(): void } | { readonly why: string };
  /** An edit of the list is being sent: Reject, Approve and Unapprove wait. */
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
          row.approved ? (
            <Checkbox checked disabled readOnly title={APPROVED_TICK_HINT} aria-label={`The ${row.effect.toLowerCase()} on “${row.words}” is used: ${APPROVED_TICK_HINT}`} />
          ) : (
            <Checkbox checked={ticked} onChange={onTick} disabled={row.state === 'outOfDate'} aria-label={`Use the ${row.effect.toLowerCase()} on “${row.words}”`} />
          )
        ) : ticked ? (
          <span aria-label="used">✓</span>
        ) : null}
      </span>
      <span className="w-[84px] shrink-0 text-white/70">{row.section}</span>
      <span className="w-[140px] shrink-0 truncate text-white">“{row.words}”</span>
      <span className="w-[100px] shrink-0 font-medium text-white">{row.effect}</span>
      <span className="min-w-0 flex-1 truncate text-white/55">{row.reason}</span>
      {row.backingsNote !== undefined ? <span className="shrink-0 text-[12px] text-white/45">{row.backingsNote}</span> : null}
      {row.bandNote !== undefined ? <span className="shrink-0 text-[12px] text-white/45">{row.bandNote}</span> : null}
      {row.approved ? (
        <Badge variant="success" className="shrink-0 border-emerald-400/40 bg-emerald-500/15 text-emerald-300" title="Approved: it always plays, and every new run of Add vocal FX keeps it">
          ✓ Approved
        </Badge>
      ) : (
        <Badge variant="outline" className="shrink-0 border-white/25 text-white/60" title="Pending: a suggestion; a new run of Add vocal FX may replace it">
          Pending
        </Badge>
      )}
      <RowPreviews row={row} onPlay={onPlay} onInSong={onInSong} />
      <RowActions row={row} editing={editing} onReject={onReject} onApprove={onApprove} onUnapprove={onUnapprove} {...(approveEvery !== undefined ? { approveEvery } : {})} {...(rerender !== undefined ? { rerender } : {})} busy={busy} />
    </li>
  );
}

/** An effect's play buttons ("▶ with", "▶ without", and "▶ in song" when `onInSong` is given), or why it has none. */
function RowPreviews({ row, onPlay, onInSong }: { row: VocalFxRowData; onPlay(which: 'with' | 'without'): void; onInSong?: (() => void) | undefined }) {
  return (
    <>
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
          {onInSong !== undefined && row.state === 'playing' ? (
            <Button type="button" size="sm" variant="outline" className={SMALL} onClick={onInSong} disabled={!row.on} {...(row.on ? {} : { title: IN_SONG_OFF_HINT })}>
              ▶ in song
            </Button>
          ) : null}
        </span>
      )}
    </>
  );
}

const QUIET = 'h-7 shrink-0 rounded-full px-3 text-[12px] text-white/60 hover:bg-white/10 hover:text-white';

/** An effect's Approve or Unapprove, Re-render and Reject (none in Edit). */
function RowActions({
  row,
  editing,
  onReject,
  onApprove,
  onUnapprove,
  approveEvery,
  rerender,
  busy,
}: {
  row: VocalFxRowData;
  editing: boolean;
  onReject(): void;
  onApprove(): void;
  onUnapprove(): void;
  approveEvery?: { readonly label: string; onSelect(): void };
  rerender?: { readonly note: string; onSelect(): void } | { readonly why: string };
  busy: boolean;
}) {
  return (
    <>
      {editing ? null : row.approved ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 shrink-0 rounded-full px-3 text-[12px] text-white/60 hover:bg-white/10 hover:text-white"
          disabled={busy}
          title="Back to a pending suggestion: it keeps playing, but a new run of Add vocal FX may replace it"
          aria-label={`Unapprove the ${row.effect.toLowerCase()} on “${row.words}”`}
          onClick={onUnapprove}
        >
          Unapprove
        </Button>
      ) : (
        approveEvery === undefined ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={SMALL}
            disabled={busy || row.state === 'outOfDate'}
            title={approveTitle(row)}
            aria-label={`Approve the ${row.effect.toLowerCase()} on “${row.words}”`}
            onClick={onApprove}
          >
            Approve
          </Button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={SMALL}
                disabled={busy || row.state === 'outOfDate'}
                title={approveTitle(row)}
                aria-label={`Approve: the ${row.effect.toLowerCase()} on “${row.words}” here, or in ${approveEvery.label}`}
              >
                Approve ▾
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="min-w-[200px] rounded-[8px] border border-line bg-[#232429] p-1 text-[13px] text-white">
              <DropdownMenuItem className="cursor-pointer rounded-[6px] px-3 py-1.5 hover:bg-white/10" onSelect={onApprove}>
                Approve here
              </DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer rounded-[6px] px-3 py-1.5 hover:bg-white/10" onSelect={approveEvery.onSelect}>
                {`Approve in ${approveEvery.label}`}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      )}
      {editing || rerender === undefined || !('onSelect' in rerender) ? null : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 shrink-0 rounded-full px-3 text-[12px] text-white/60 hover:bg-white/10 hover:text-white"
          disabled={busy}
          title={`Made by an older version (its preview is the old kind): render it again in its place, with full previews; it arrives approved.${rerender.note ? ` ${rerender.note}` : ''}`}
          aria-label={`Re-render the ${row.effect.toLowerCase()} on “${row.words}”`}
          onClick={rerender.onSelect}
        >
          Re-render
        </Button>
      )}
      {editing || rerender === undefined || 'onSelect' in rerender ? null : (
        <span className="shrink-0 text-[12px] text-white/45" title="Made by an older version: it plays as it is, but cannot be rendered again">
          no re-render: {rerender.why}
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
    </>
  );
}

/** What "▶ in song" says at a position with none of its alternatives chosen. */
export const IN_SONG_NONE_HINT = 'none chosen — choose one of the alternatives to hear it in the song';

/** One position (vocalFxGroups): a group of one is VocalFxRow; a group of alternatives shows the position (section,
 *  words, time) once, then each alternative as a radio-style choice with its name and its own "▶ with" and
 *  "▶ without", the playing one selected (none when all are off). Choosing another one (`onChoose`, outside Edit)
 *  switches which plays; Approve, Unapprove and Reject act on the selected one and wait while none is. In Edit the
 *  tick is the position's (toggleGroupTick). */
export function VocalFxGroupRow({
  group,
  editing,
  ticked,
  onTick,
  onPlay,
  onChoose,
  onInSong,
  onReject,
  onApprove,
  onUnapprove,
  approveEvery,
  rerender,
  busy = false,
  highlighted = false,
}: {
  group: VocalFxGroupData;
  editing: boolean;
  ticked: boolean;
  onTick(): void;
  onPlay(row: VocalFxRowData, which: 'with' | 'without'): void;
  onChoose(id: string): void;
  onInSong(): void;
  onReject(): void;
  onApprove(): void;
  onUnapprove(): void;
  /** For the selected alternative, as VocalFxRow's. */
  approveEvery?: { readonly label: string; onSelect(): void };
  /** For the selected alternative, as VocalFxRow's. */
  rerender?: { readonly note: string; onSelect(): void } | { readonly why: string };
  busy?: boolean;
  highlighted?: boolean;
}) {
  if (group.members.length === 1) {
    const row = group.members[0]!;
    return (
      <VocalFxRow
        row={row}
        editing={editing}
        ticked={ticked}
        onTick={onTick}
        onPlay={(which) => onPlay(row, which)}
        onInSong={onInSong}
        onReject={onReject}
        onApprove={onApprove}
        onUnapprove={onUnapprove}
        {...(approveEvery !== undefined ? { approveEvery } : {})}
        {...(rerender !== undefined ? { rerender } : {})}
        busy={busy}
        highlighted={highlighted}
      />
    );
  }
  const selected = selectedOf(group);
  const approved = selected !== undefined && selected.approved;
  // the members share their section's take, so they share whether it plays
  const state = group.members[0]!.state;
  const where = `“${group.words}” in ${group.section}`;
  return (
    <li
      className={`flex flex-col gap-1.5 rounded-[8px] px-3 py-2 text-[13px] ${highlighted ? 'bg-white/[0.10] ring-1 ring-accent' : 'bg-white/[0.04]'}`}
      aria-label={`${group.members.length} alternative effects on ${where}`}
      {...(highlighted ? { 'aria-current': true } : {})}
    >
      <div className="flex items-center gap-3">
        <span className="flex w-5 shrink-0 justify-center">
          {editing ? (
            approved ? (
              <Checkbox checked disabled readOnly title={APPROVED_TICK_HINT} aria-label={`An effect on ${where} is used: ${APPROVED_TICK_HINT}`} />
            ) : (
              <Checkbox checked={ticked} onChange={onTick} disabled={state === 'outOfDate'} aria-label={`Use an effect on ${where}`} />
            )
          ) : ticked ? (
            <span aria-label="used">✓</span>
          ) : null}
        </span>
        <span className="w-[84px] shrink-0 text-white/70">{group.section}</span>
        <span className="w-[140px] shrink-0 truncate text-white">“{group.words}”</span>
        <span className="w-[100px] shrink-0 font-mono text-[12px] text-white/55">{group.time}</span>
        <span className="min-w-0 flex-1 truncate text-white/55">{group.members.length} alternatives</span>
        {selected === undefined ? (
          <Badge variant="outline" className="shrink-0 border-white/25 text-white/45" title="None of the alternatives plays: choose one">
            None chosen
          </Badge>
        ) : approved ? (
          <Badge variant="success" className="shrink-0 border-emerald-400/40 bg-emerald-500/15 text-emerald-300" title="Approved: it always plays, and every new run of Add vocal FX keeps it">
            ✓ Approved
          </Badge>
        ) : (
          <Badge variant="outline" className="shrink-0 border-white/25 text-white/60" title="Pending: a suggestion; a new run of Add vocal FX may replace it">
            Pending
          </Badge>
        )}
        {state === 'playing' ? (
          <Button type="button" size="sm" variant="outline" className={SMALL} onClick={onInSong} disabled={selected === undefined} {...(selected === undefined ? { title: IN_SONG_NONE_HINT } : {})}>
            ▶ in song
          </Button>
        ) : null}
        {selected !== undefined ? (
          <RowActions row={selected} editing={editing} onReject={onReject} onApprove={onApprove} onUnapprove={onUnapprove} {...(approveEvery !== undefined ? { approveEvery } : {})} {...(rerender !== undefined ? { rerender } : {})} busy={busy} />
        ) : editing ? null : (
          <>
            <Button type="button" size="sm" variant="outline" className={SMALL} disabled title="Choose one of the alternatives first" aria-label={`Approve an effect on ${where}: choose one first`}>
              Approve
            </Button>
            <Button type="button" size="sm" variant="ghost" className={QUIET} disabled title="Choose one of the alternatives first" aria-label={`Reject an effect on ${where}: choose one first`}>
              Reject
            </Button>
          </>
        )}
      </div>
      <div role="radiogroup" aria-label={`The alternatives on ${where}`} className="flex flex-col gap-1 pl-8">
        {group.members.map((m) => {
          const isSelected = m.id === group.selectedId;
          return (
            <div key={m.id} data-fx-id={m.id} className="flex items-center gap-3">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                role="radio"
                aria-checked={isSelected}
                className={`h-7 w-[184px] shrink-0 justify-start gap-2 rounded-full px-2 text-[12px] ${isSelected ? 'bg-white/10 font-medium text-white' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}
                disabled={editing || busy || m.state === 'outOfDate'}
                title={editing ? 'Save or cancel Edit first' : isSelected ? 'This one plays' : 'Play this one instead'}
                onClick={() => {
                  if (!isSelected) onChoose(m.id);
                }}
              >
                <span aria-hidden className={`inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border ${isSelected ? 'border-white' : 'border-white/40'}`}>
                  {isSelected ? <span className="size-1.5 rounded-full bg-white" /> : null}
                </span>
                {m.effect}
              </Button>
              {m.words !== group.words ? <span className="w-[140px] shrink-0 truncate text-white/70">“{m.words}”</span> : null}
              <span className="min-w-0 flex-1 truncate text-white/55">{m.reason}</span>
              {m.backingsNote !== undefined ? <span className="shrink-0 text-[12px] text-white/45">{m.backingsNote}</span> : null}
              {m.bandNote !== undefined ? <span className="shrink-0 text-[12px] text-white/45">{m.bandNote}</span> : null}
              <RowPreviews row={m} onPlay={(which) => onPlay(m, which)} />
            </div>
          );
        })}
      </div>
    </li>
  );
}

/** The Approve button's hint. */
function approveTitle(row: VocalFxRowData): string {
  return row.state === 'outOfDate' ? 'Out of date: a new run of Add vocal FX would not keep it' : 'Keep this effect: it always plays, and every new run of Add vocal FX keeps it';
}

/** The window's line under its title: what it shows, and what the states mean (VOCAL_FX_STATES_HINT). */
export function VocalFxWindowDescription() {
  return (
    <>
      Effects on the lead vocal, each on a word or line. Hear each with and without it; Edit chooses which are used.{' '}
      {VOCAL_FX_STATES_HINT}
    </>
  );
}

/** The song's vocal effects; Edit turns the ticks into checkboxes, Save stores the choice, Cancel throws it away. */
export function VocalFxWindow({
  song,
  songId,
  onClose,
  runEdit,
  startPlace,
  playFrom,
  focusId,
}: {
  song: Song;
  /** The saved song the previews are made from. */
  songId: string;
  onClose(): void;
  /** The edits in order, then the song saved at once (useTrackEdits.runAndSave); errors go to the caller. */
  runEdit: (ops: readonly TrackEdit[], label: string) => Promise<{ withOtherEdits: boolean }>;
  /** Starts Add vocal FX on exactly these moments (they arrive approved, added beside the others). */
  startPlace: (place: readonly PlaceMoment[]) => Promise<void>;
  playFrom: (sec: number) => void;
  /** Opened from an effect's block on the timeline: its row is highlighted and scrolled into view. */
  focusId?: string | undefined;
}) {
  // Shared with the timeline's greyed takes (same key).
  const stale = useQuery({ queryKey: ['stale-takes', fnv1a(JSON.stringify(song))], queryFn: () => staleTakes(song) });
  /** Edit: the ticks, and the rows (ids, in order) it started on. */
  const [edit, setEdit] = useState<{ ticks: Set<string>; ids: string[] } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  /** An edit being sent: what the footer says meanwhile ("Rejecting…"). */
  const [sending, setSending] = useState<string | undefined>(undefined);
  const saving = sending !== undefined;
  useEffect(() => stopPreview, []);
  const rows = stale.data ? vocalFxRows(song, stale.data) : undefined;
  /** One row per position (its alternatives together). */
  const groups = rows ? vocalFxGroups(song, rows) : undefined;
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
  /** What the last edit did besides (the copies an Approve started, the sections it left out, other edits saved). */
  const [notice, setNotice] = useState<string | undefined>(undefined);
  /** Reject, Approve or Unapprove one row (outside Edit). */
  const rowEdit = async (row: VocalFxRowData, op: TrackEdit, label: string, doing: string) => {
    stopPreview();
    setSending(`${doing}…`);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice(savedNotice(await runEdit([op], label)));
    } catch (err) {
      setError(`${doing} the ${row.effect.toLowerCase()} on “${row.words}” failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(undefined);
    }
  };
  const artifactOf = (id: string) => {
    const a = vocalFxOf(song).find((x) => x.id === id);
    if (!a) throw new Error(`"${id}" is not one of the song's vocal FX`);
    return a;
  };
  /** The checks of a placement, as the brain will run them: undefined until the sung takes are checked, `error` when
   *  the sung lines cannot be read (a sung note without a word: linesOf says which). */
  const place = ((): { ctx: PlaceContext } | { error: string } | undefined => {
    if (!stale.data) return undefined;
    try {
      return { ctx: { song, lines: leadAndRapLinesOf(song, rapTakePlays(stale.data)), playing: playingTakes(song, stale.data) } };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  })();
  const placeCtx = place !== undefined && 'ctx' in place ? place.ctx : undefined;
  /** Approve as it is (an effect made by an older version too), here or in every section of the type (`everywhere`):
   *  the copies, pre-checked as the brain will check them, are rendered by a task started first (when it cannot
   *  start, nothing is approved); what is placed anyway, displaced or skipped is said at once. */
  const approve = async (row: VocalFxRowData, everywhere: boolean) => {
    stopPreview();
    setSending('Approving…');
    setError(undefined);
    setNotice(undefined);
    try {
      if (!everywhere) {
        // approved as it is: no lines or checks needed
        setNotice(savedNotice(await runEdit([{ kind: 'approveVocalFx', id: row.id }], 'Approving a vocal FX')));
        return;
      }
      if (place === undefined) throw new Error('the sung takes are still being checked');
      if ('error' in place) throw new Error(place.error);
      const plan = approvePlan(place.ctx, artifactOf(row.id), true);
      // the copies to render first (when the task cannot start, nothing is approved); then this one and the pending
      // copies already in the other sections approved, and saved
      if (plan.place.length > 0) await startPlace(plan.place);
      const saved = await runEdit([plan.approveId, ...plan.alsoApprove].map((id) => ({ kind: 'approveVocalFx' as const, id })), 'Approving a vocal FX');
      setNotice([approveEveryMessage(plan), planMessage(plan), savedNotice(saved)].filter(Boolean).join(' ') || undefined);
    } catch (err) {
      setError(`Approving the ${row.effect.toLowerCase()} on “${row.words}” failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(undefined);
    }
  };
  /** Re-render an effect made by an older version (rerenderPlan, pre-checked). */
  const rerender = async (row: VocalFxRowData, place: readonly PlaceMoment[], note: string) => {
    stopPreview();
    setSending('Starting the render…');
    setError(undefined);
    setNotice(undefined);
    try {
      await startPlace(place);
      setNotice([`Rendering the ${row.effect.toLowerCase()} on “${row.words}” again (Tasks menu); it arrives approved, in its place.`, note].filter(Boolean).join(' '));
    } catch (err) {
      setError(`Re-rendering the ${row.effect.toLowerCase()} on “${row.words}” failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(undefined);
    }
  };
  const save = async () => {
    if (!rows || !ticks) throw new Error('Save without the list in Edit');
    setSending('Choosing vocal FX…');
    setError(undefined);
    try {
      const saved = await runEdit([saveOp(rows, ticks)], 'Choosing vocal FX');
      setEdit(undefined);
      setNotice(savedNotice(saved));
    } catch (err) {
      setError(`Choosing vocal FX failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(undefined);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="flex max-h-[90vh] w-[min(980px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white sm:max-w-none">
        <div className="flex items-start gap-3 border-b border-line/60 px-5 py-4 pr-12">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[17px] font-semibold text-white">Vocal FX</DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-white/55">
              <VocalFxWindowDescription />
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
              {groups!.map((g) => {
                const sel = selectedOf(g);
                return (
                  <VocalFxGroupRow
                    key={g.key}
                    group={g}
                    editing={editing}
                    ticked={ticks ? groupTicked(ticks, g) : sel !== undefined}
                    onTick={() => setEdit((e) => (e ? { ...e, ticks: toggleGroupTick(e.ticks, g) } : e))}
                    onPlay={(r, which) => play(r, which)}
                    onChoose={(id) => {
                      const chosen = g.members.find((m) => m.id === id)!;
                      void rowEdit(chosen, chooseOp(rows, g, id), 'Choosing a vocal FX', 'Choosing');
                    }}
                    onInSong={() => {
                      if (sel === undefined) throw new Error(`none of the alternatives on “${g.words}” in ${g.section} is chosen`);
                      stopPreview();
                      playFrom(sel.inSongSec);
                    }}
                    onReject={() => {
                      if (sel === undefined) throw new Error(`none of the alternatives on “${g.words}” in ${g.section} is chosen`);
                      void rowEdit(sel, rejectOp(sel), 'Rejecting a vocal FX', 'Rejecting');
                    }}
                    onApprove={() => {
                      if (sel === undefined) throw new Error(`none of the alternatives on “${g.words}” in ${g.section} is chosen`);
                      void approve(sel, false);
                    }}
                    {...(() => {
                      if (sel === undefined) return {};
                      const every = everyLabel(song, sel.segment);
                      // a dropout (one per song) is approved alone
                      return every !== undefined && sel.bandNote === undefined ? { approveEvery: { label: every, onSelect: () => void approve(sel, true) } } : {};
                    })()}
                    {...(() => {
                      if (sel === undefined) return {};
                      const plan = placeCtx ? rerenderPlan(placeCtx, artifactOf(sel.id)) : undefined;
                      if (plan === undefined) return {};
                      if (plan.refusal !== undefined) return { rerender: { why: plan.refusal } };
                      const note = planMessage(plan);
                      return { rerender: { note, onSelect: () => void rerender(sel, plan.place, note) } };
                    })()}
                    onUnapprove={() => {
                      if (sel === undefined) throw new Error(`none of the alternatives on “${g.words}” in ${g.section} is chosen`);
                      void rowEdit(sel, unapproveOp(sel), 'Unapproving a vocal FX', 'Unapproving');
                    }}
                    busy={saving}
                    highlighted={focusId !== undefined && g.members.some((m) => m.id === focusId)}
                  />
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line/60 px-5 py-3 text-[12px]">
          <span className={error || (focusMissing && !saving) ? 'text-err' : 'text-white/55'} role={error || (focusMissing && !saving) ? 'alert' : 'status'}>
            {error ?? (sending !== undefined ? sending : focusMissing ? 'The effect clicked on the timeline is no longer in the song.' : (notice ?? ''))}
          </span>
          <button type="button" onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-white/80 hover:text-white">
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
