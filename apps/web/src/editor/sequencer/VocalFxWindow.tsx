import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@teamsuzie/ui';

import type { Song } from '@casperaki/song-schema';
import { vocalFxOf } from '@casperaki/song-schema/vocal-fx';
import { linesOf, type PlaceMoment } from '@casperaki/song-schema/vocal-fx-moments';

import type { TrackEdit } from '../../api/tracks';
import { vocalFxPreviewUrl } from '../../api/vocalFx';
import { previewStarts } from '../../audio/livePlayer';
import { fnv1a } from '../../audio/useLiveTransport';
import { staleTakes } from '../singing';
import {
  chooseOp,
  deactivateOps,
  deleteOp,
  selectedOf,
  VOCAL_FX_STATES_HINT,
  vocalFxGroups,
  vocalFxRows,
  type VocalFxGroupData,
  type VocalFxRowData,
} from './vocalFxList';
import { approveEveryMessage, approvePlan, everyLabel, planMessage, playingTakes, rerenderPlan, type PlaceContext } from './vocalFxPlace';

// Add vocal FX's list (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, "What the person sees"): where each effect
// is, heard with and without it or in the song; each Active or Inactive (no new render), or deleted.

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
  previewStarts(preview);
  return preview.play();
}

/** "▶ in song" on an inactive effect: the song mutes it ("▶ with" plays its preview regardless). */
export const IN_SONG_OFF_HINT = 'inactive — make it active to hear it in the song';

/** What the list says after an edit it saved at once took other unsaved edits along (owner 2026-11-29: nothing is
 *  lost). */
export function savedNotice(r: { readonly withOtherEdits: boolean }): string | undefined {
  return r.withOtherEdits ? 'Saved, including your other changes.' : undefined;
}

const SMALL = 'h-7 rounded-full border border-white/25 bg-transparent px-3 text-[12px] text-white hover:border-white/60 hover:bg-transparent';

/** The Active button's look when on, and the hint on each state. */
const ACTIVE = 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300 hover:border-emerald-300 hover:bg-emerald-500/25';
const ACTIVE_HINT = 'Active: it plays, and every new run of Add vocal FX keeps it. Click to make it inactive.';
const INACTIVE_HINT = 'Inactive: it is silent, and a new run of Add vocal FX may replace it. Click to make it active.';

/** What a row's buttons do (outside the list's own state): Active or Inactive, and Delete. */
export interface RowButtons {
  onActivate(): void;
  onDeactivate(): void;
  onDelete(): void;
  /** "Make active in every Chorus" (owner 2026-11-29): the type's sections' label and what it does; absent when the
   *  section's type can't be told or it has no other section of its type. Making it active then offers "here" or there. */
  activateEvery?: { readonly label: string; onSelect(): void };
  /** Re-render (owner 2026-11-29): an effect made by an older version, rendered again in its place with full previews
   *  (arriving active); offered only where its moment still fits. `note`: what it will warn about or displace. */
  rerender?: { readonly note: string; onSelect(): void } | { readonly why: string };
  /** An edit of the list is being sent: the buttons wait. */
  busy?: boolean;
}

/** One effect, on two lines (owner 2026-12-05: too many buttons, Delete ran past the edge): the section, the effect
 *  and its words, its play buttons (none when it is out of date), Active or Inactive and a Delete icon on top; why it
 *  is there, any note and Re-render small underneath. */
export function VocalFxRow({
  row,
  onPlay,
  onInSong,
  highlighted = false,
  ...buttons
}: {
  row: VocalFxRowData;
  onPlay(which: 'with' | 'without'): void;
  onInSong(): void;
  /** The row of the effect clicked on the timeline (Pro mode): marked and scrolled to. */
  highlighted?: boolean;
} & RowButtons) {
  const { rerender, ...actions } = buttons;
  return (
    <li
      data-fx-id={row.id}
      className={`flex min-w-0 flex-col gap-0.5 rounded-[8px] px-3 py-2 text-[13px] ${highlighted ? 'bg-white/[0.10] ring-1 ring-accent' : 'bg-white/[0.04]'}`}
      aria-label={`${row.effect} on “${row.words}” in ${row.section}`}
      {...(highlighted ? { 'aria-current': true } : {})}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="w-[72px] shrink-0 truncate text-white/70">{row.section}</span>
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium text-white">{row.effect}</span>
          <span className="text-white/70"> on “{row.words}”</span>
        </span>
        <RowPreviews row={row} onPlay={onPlay} onInSong={onInSong} />
        <RowActions row={row} producerKey={row.id} active={row.on} what={`the ${row.effect.toLowerCase()} on “${row.words}”`} {...actions} />
      </div>
      <RowNotes row={row} {...(rerender !== undefined ? { rerender } : {})} busy={buttons.busy ?? false} />
    </li>
  );
}

/** Why the effect is there, and what to know about it (out of date, its take muted, no previews, the backing vocals
 *  silent under it), with Re-render for one made by an older version: one small line under the effect. */
function RowNotes({ row, rerender, busy }: { row: VocalFxRowData; rerender?: RowButtons['rerender']; busy: boolean }) {
  const notes = [
    row.state === 'outOfDate' ? (row.outOfDateNote ?? 'out of date: run Add vocal FX again') : undefined,
    row.state === 'takeMuted' ? 'silent: its take is muted here (for example under the rap)' : undefined,
    row.state !== 'outOfDate' ? row.previewNote : undefined,
    row.backingsNote,
  ].filter((n): n is string => n !== undefined);
  return (
    <div className="flex min-w-0 items-baseline gap-2 pl-[84px] text-[12px] text-white/50">
      <span className="min-w-0 flex-1 truncate" title={row.reason}>
        {row.reason}
      </span>
      {notes.map((n) => (
        <span key={n} className="shrink-0 text-white/45">
          {n}
        </span>
      ))}
      <Rerender row={row} rerender={rerender} busy={busy} />
    </div>
  );
}

/** Re-render as a small link, or why there is none (absent: not made by an older version). */
function Rerender({ row, rerender, busy }: { row: VocalFxRowData; rerender: RowButtons['rerender']; busy: boolean }) {
  if (rerender === undefined) return null;
  if (!('onSelect' in rerender)) {
    return (
      <span className="shrink-0 text-white/45" title="Made by an older version: it plays as it is, but cannot be rendered again">
        no re-render: {rerender.why}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="shrink-0 text-white/70 underline underline-offset-2 hover:text-white disabled:opacity-50"
      disabled={busy}
      title={`Made by an older version (its preview is the old kind): render it again in its place, with full previews; it arrives active.${rerender.note ? ` ${rerender.note}` : ''}`}
      aria-label={`Re-render the ${row.effect.toLowerCase()} on “${row.words}”`}
      onClick={rerender.onSelect}
    >
      Re-render
    </button>
  );
}

/** The play buttons joined in one small pill: "▶ with", "▶ without", and "▶ in song" when `onInSong` is given. None
 *  when it is out of date or has no previews (RowNotes says why). */
function RowPreviews({ row, onPlay, onInSong }: { row: VocalFxRowData; onPlay(which: 'with' | 'without'): void; onInSong?: (() => void) | undefined }) {
  if (row.state === 'outOfDate') return null;
  const previews = row.previewNote === undefined;
  const inSong = onInSong !== undefined && row.state === 'playing';
  if (!previews && !inSong) return null;
  return (
    <span className="flex shrink-0 items-center divide-x divide-white/20 overflow-hidden rounded-full border border-white/25 text-[12px]">
      {previews ? (
        <>
          <button type="button" className={PILL} onClick={() => onPlay('with')}>
            ▶ with
          </button>
          <button type="button" className={PILL} onClick={() => onPlay('without')}>
            ▶ without
          </button>
        </>
      ) : null}
      {inSong ? (
        <button type="button" className={PILL} onClick={onInSong} disabled={!row.on} {...(row.on ? {} : { title: IN_SONG_OFF_HINT })}>
          ▶ in song
        </button>
      ) : null}
    </span>
  );
}

/** One part of the joined play pill. */
const PILL = 'h-7 px-2.5 text-white hover:bg-white/10 disabled:cursor-default disabled:text-white/35 disabled:hover:bg-transparent';

/** The Delete icon: a bin. */
function BinIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
    </svg>
  );
}

/** An effect's Active or Inactive, and Delete (a bin icon). `row`: the effect they act on (a position's chosen one);
 *  undefined at a position with none chosen. `active`: whether it plays. `what`: it in words, for the labels.
 *  `producerKey`: the id of the effect Active/Inactive acts on (the chosen one, or the first when none is), which the
 *  producer's click path names the buttons by. */
function RowActions({
  row,
  producerKey,
  active,
  what,
  onActivate,
  onDeactivate,
  onDelete,
  activateEvery,
  busy = false,
}: { row: VocalFxRowData | undefined; producerKey: string; active: boolean; what: string } & Omit<RowButtons, 'rerender'>) {
  const outOfDate = row?.state === 'outOfDate';
  const toggle = 'h-7 w-[92px] shrink-0 rounded-full px-0 text-[12px]';
  return (
    <>
      {active ? (
        <Button type="button" data-producer="vocal-fx-toggle" data-producer-key={producerKey} size="sm" variant="outline" className={`${toggle} ${ACTIVE}`} disabled={busy} title={ACTIVE_HINT} aria-pressed aria-label={`Make ${what} inactive`} onClick={onDeactivate}>
          ● Active
        </Button>
      ) : activateEvery === undefined ? (
        <Button
          type="button"
          data-producer="vocal-fx-toggle"
          data-producer-key={producerKey}
          size="sm"
          variant="outline"
          className={`${toggle} ${SMALL}`}
          disabled={busy || outOfDate}
          title={outOfDate ? 'Out of date: it cannot be made active' : INACTIVE_HINT}
          aria-pressed={false}
          aria-label={`Make ${what} active`}
          onClick={onActivate}
        >
          Inactive
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              data-producer="vocal-fx-toggle"
              data-producer-key={producerKey}
              size="sm"
              variant="outline"
              className={`${toggle} ${SMALL}`}
              disabled={busy || outOfDate}
              title={outOfDate ? 'Out of date: it cannot be made active' : INACTIVE_HINT}
              aria-pressed={false}
              aria-label={`Make ${what} active here, or in ${activateEvery.label}`}
            >
              Inactive ▾
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-[220px] rounded-[8px] border border-line bg-[#232429] p-1 text-[13px] text-white">
            <DropdownMenuItem data-producer="vocal-fx-make-active-here" className="cursor-pointer rounded-[6px] px-3 py-1.5 hover:bg-white/10" onSelect={onActivate}>
              Make active here
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer rounded-[6px] px-3 py-1.5 hover:bg-white/10" onSelect={activateEvery.onSelect}>
              {`Make active in ${activateEvery.label}`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button
        type="button"
        data-producer="vocal-fx-delete"
        data-producer-key={producerKey}
        size="sm"
        variant="ghost"
        className="size-7 shrink-0 rounded-full p-0 text-white/50 hover:bg-red-500/15 hover:text-red-300"
        disabled={busy}
        title={row === undefined ? 'Delete all these alternatives; Add vocal FX will not suggest them on these words here again' : 'Delete this effect; Add vocal FX will not suggest it on these words here again'}
        aria-label={`Delete ${what}`}
        onClick={onDelete}
      >
        <BinIcon />
      </Button>
    </>
  );
}

/** What "▶ in song" says at a position with none of its alternatives chosen. */
export const IN_SONG_NONE_HINT = 'none chosen — choose one of the alternatives to hear it in the song';

/** One position (vocalFxGroups): a group of one is VocalFxRow; a group of alternatives shows the position (section,
 *  words, time) once, then each alternative as a radio-style choice with its name and its own "▶ with" and
 *  "▶ without", the playing one selected (none when all are off). Choosing another one (`onChoose`) switches which
 *  plays; Active or Inactive and Delete act on the selected one (with none chosen: Inactive makes the first active,
 *  Delete removes them all). */
export function VocalFxGroupRow({
  group,
  onPlay,
  onChoose,
  onInSong,
  highlighted = false,
  ...buttons
}: {
  group: VocalFxGroupData;
  onPlay(row: VocalFxRowData, which: 'with' | 'without'): void;
  onChoose(id: string): void;
  onInSong(): void;
  highlighted?: boolean;
} & RowButtons) {
  const busy = buttons.busy ?? false;
  const { rerender, ...actions } = buttons;
  if (group.members.length === 1) {
    const row = group.members[0]!;
    return <VocalFxRow row={row} onPlay={(which) => onPlay(row, which)} onInSong={onInSong} highlighted={highlighted} {...buttons} />;
  }
  const selected = selectedOf(group);
  // the members share their section's take, so they share whether it plays
  const state = group.members[0]!.state;
  const where = `“${group.words}” in ${group.section}`;
  return (
    <li
      className={`flex min-w-0 flex-col gap-1 rounded-[8px] px-3 py-2 text-[13px] ${highlighted ? 'bg-white/[0.10] ring-1 ring-accent' : 'bg-white/[0.04]'}`}
      aria-label={`${group.members.length} alternative effects on ${where}`}
      {...(highlighted ? { 'aria-current': true } : {})}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="w-[72px] shrink-0 truncate text-white/70">{group.section}</span>
        <span className="min-w-0 flex-1 truncate">
          <span className="text-white">“{group.words}”</span>
          <span className="text-white/55">
            {' '}
            · <span className="font-mono text-[12px]">{group.time}</span> · {group.members.length} alternatives
          </span>
        </span>
        {selected !== undefined ? <Rerender row={selected} rerender={rerender} busy={busy} /> : null}
        {state === 'playing' ? (
          <span className="flex shrink-0 overflow-hidden rounded-full border border-white/25 text-[12px]">
            <button type="button" className={PILL} onClick={onInSong} disabled={selected === undefined} {...(selected === undefined ? { title: IN_SONG_NONE_HINT } : {})}>
              ▶ in song
            </button>
          </span>
        ) : null}
        <RowActions
          row={selected}
          producerKey={(selected ?? group.members[0]!).id}
          active={selected !== undefined}
          what={selected !== undefined ? `the ${selected.effect.toLowerCase()} on ${where}` : `the alternatives on ${where}`}
          {...actions}
        />
      </div>
      <div role="radiogroup" aria-label={`The alternatives on ${where}`} className="flex min-w-0 flex-col gap-1 pl-[72px]">
        {group.members.map((m) => {
          const isSelected = m.id === group.selectedId;
          return (
            <div key={m.id} data-fx-id={m.id} className="flex min-w-0 items-center gap-3">
              <Button
                type="button"
                data-producer="vocal-fx-choose"
                data-producer-key={m.id}
                size="sm"
                variant="ghost"
                role="radio"
                aria-checked={isSelected}
                className={`h-7 w-[170px] shrink-0 justify-start gap-2 rounded-full px-2 text-[12px] ${isSelected ? 'bg-white/10 font-medium text-white' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}
                disabled={busy || m.state === 'outOfDate'}
                title={isSelected ? 'This one plays' : 'Play this one instead'}
                onClick={() => {
                  if (!isSelected) onChoose(m.id);
                }}
              >
                <span aria-hidden className={`inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border ${isSelected ? 'border-white' : 'border-white/40'}`}>
                  {isSelected ? <span className="size-1.5 rounded-full bg-white" /> : null}
                </span>
                {m.effect}
              </Button>
              <span className="min-w-0 flex-1 truncate text-[12px] text-white/50" title={m.reason}>
                {m.words !== group.words ? <span className="text-white/70">“{m.words}” </span> : null}
                {m.reason}
              </span>
              {m.state === 'outOfDate' ? <span className="shrink-0 text-[12px] text-white/45">{m.outOfDateNote ?? 'out of date: run Add vocal FX again'}</span> : null}
              {m.state !== 'outOfDate' && m.previewNote !== undefined ? <span className="shrink-0 text-[12px] text-white/45">{m.previewNote}</span> : null}
              {m.backingsNote !== undefined ? <span className="shrink-0 text-[12px] text-white/45">{m.backingsNote}</span> : null}
              <RowPreviews row={m} onPlay={(which) => onPlay(m, which)} />
            </div>
          );
        })}
      </div>
    </li>
  );
}

/** The window's line under its title: what it shows, and what the states mean (VOCAL_FX_STATES_HINT). */
export function VocalFxWindowDescription() {
  return (
    <>
      Effects on the lead vocal, each on a word or line. Hear each with and without it.{' '}
      {VOCAL_FX_STATES_HINT}
    </>
  );
}

/** The song's vocal effects: each Active or Inactive, saved at once, and Delete (owner 2026-12-05). */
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

  const play = (row: VocalFxRowData, which: 'with' | 'without') => {
    setError(undefined);
    togglePreview(vocalFxPreviewUrl(songId, row.id, which)).catch((err: unknown) =>
      setError(`Could not play the ${row.effect.toLowerCase()} on “${row.words}” ${which} it: ${err instanceof Error ? err.message : String(err)}`),
    );
  };
  /** What the last edit did besides (the copies an Approve started, the sections it left out, other edits saved). */
  const [notice, setNotice] = useState<string | undefined>(undefined);
  /** One row's edits (Active, Inactive, Delete, choosing an alternative), saved at once. */
  const rowEdit = async (what: string, ops: readonly TrackEdit[], label: string, doing: string) => {
    stopPreview();
    setSending(`${doing}…`);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice(savedNotice(await runEdit(ops, label)));
    } catch (err) {
      setError(`${doing} ${what} failed: ${err instanceof Error ? err.message : String(err)}`);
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
      return { ctx: { song, lines: linesOf(song), playing: playingTakes(song, stale.data) } };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  })();
  const placeCtx = place !== undefined && 'ctx' in place ? place.ctx : undefined;
  /** Make active (approve) as it is (an effect made by an older version too), here or in every section of the type
   *  (`everywhere`): the copies, pre-checked as the brain will check them, are rendered by a task started first (when
   *  it cannot start, nothing changes); what is placed anyway, displaced or skipped is said at once. */
  const approve = async (row: VocalFxRowData, everywhere: boolean) => {
    stopPreview();
    setSending('Making it active…');
    setError(undefined);
    setNotice(undefined);
    try {
      if (!everywhere) {
        // approved as it is: no lines or checks needed
        setNotice(savedNotice(await runEdit([{ kind: 'approveVocalFx', id: row.id }], 'Making a vocal FX active')));
        return;
      }
      if (place === undefined) throw new Error('the sung takes are still being checked');
      if ('error' in place) throw new Error(place.error);
      const plan = approvePlan(place.ctx, artifactOf(row.id), true);
      // the copies to render first (when the task cannot start, nothing is approved); then this one and the pending
      // copies already in the other sections approved, and saved
      if (plan.place.length > 0) await startPlace(plan.place);
      const saved = await runEdit([plan.approveId, ...plan.alsoApprove].map((id) => ({ kind: 'approveVocalFx' as const, id })), 'Making a vocal FX active');
      setNotice([approveEveryMessage(plan), planMessage(plan), savedNotice(saved)].filter(Boolean).join(' ') || undefined);
    } catch (err) {
      setError(`Making the ${row.effect.toLowerCase()} on “${row.words}” active failed: ${err instanceof Error ? err.message : String(err)}`);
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
      setNotice([`Rendering the ${row.effect.toLowerCase()} on “${row.words}” again (Tasks menu); it arrives active, in its place.`, note].filter(Boolean).join(' '));
    } catch (err) {
      setError(`Re-rendering the ${row.effect.toLowerCase()} on “${row.words}” failed: ${err instanceof Error ? err.message : String(err)}`);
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
        </div>

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-4">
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
                const where = `“${g.words}” in ${g.section}`;
                const what = sel !== undefined ? `the ${sel.effect.toLowerCase()} on ${where}` : `the alternatives on ${where}`;
                return (
                  <VocalFxGroupRow
                    key={g.key}
                    group={g}
                    onPlay={(r, which) => play(r, which)}
                    onChoose={(id) => {
                      const chosen = g.members.find((m) => m.id === id)!;
                      void rowEdit(`the ${chosen.effect.toLowerCase()} on ${where}`, [chooseOp(rows, g, id)], 'Choosing a vocal FX', 'Choosing');
                    }}
                    onInSong={() => {
                      if (sel === undefined) throw new Error(`none of the alternatives on ${where} is chosen`);
                      stopPreview();
                      playFrom(sel.inSongSec);
                    }}
                    onActivate={() => void approve(sel ?? g.members[0]!, false)}
                    onDeactivate={() => {
                      if (sel === undefined) throw new Error(`none of the alternatives on ${where} is active`);
                      void rowEdit(what, deactivateOps(rows, sel), 'Making a vocal FX inactive', 'Making inactive');
                    }}
                    onDelete={() => void rowEdit(what, (sel !== undefined ? [sel] : g.members).map(deleteOp), 'Deleting a vocal FX', 'Deleting')}
                    {...(() => {
                      const target = sel ?? g.members[0]!;
                      const every = everyLabel(song, target.segment);
                      return every !== undefined ? { activateEvery: { label: every, onSelect: () => void approve(target, true) } } : {};
                    })()}
                    {...(() => {
                      if (sel === undefined) return {};
                      const plan = placeCtx ? rerenderPlan(placeCtx, artifactOf(sel.id)) : undefined;
                      if (plan === undefined) return {};
                      if (plan.refusal !== undefined) return { rerender: { why: plan.refusal } };
                      const note = planMessage(plan);
                      return { rerender: { note, onSelect: () => void rerender(sel, plan.place, note) } };
                    })()}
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
          <button type="button" data-producer="vocal-fx-done" onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-white/80 hover:text-white">
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
