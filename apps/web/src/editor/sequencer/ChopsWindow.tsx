// The vocal chops window (owner 2026-12-13: "The chop editing in the chops line is bad. Double-click needs to open a
// modal like for vocals but with the chops visualization"). A section's chops drawn large on a beat grid, each with
// its word; click one, or Shift/Ctrl-click several, then Mute, Unmute or Delete them: the section's chops are cut
// again without them (one undo). Design: docs/superpowers/specs/2026-12-13-chop-by-chop-design.md.
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@teamsuzie/ui';

import type { ChopAction } from './chopEdits';
import { followScrollLeft } from './ClipDetail';

export interface WindowChop {
  readonly key: string;
  /** Where it starts in the clip's file and how long it is (seconds). */
  readonly atSec: number;
  readonly lengthSec: number;
  readonly word: string;
  readonly muted: boolean;
  /** It runs into the start of the next sung word (else cut clean before it). */
  readonly overlap: boolean;
}

/** The part of the file the clip plays (it may be trimmed). */
export interface ClipWindow {
  readonly offsetSec: number;
  readonly lengthSec: number;
}

/** Each chop the clip plays, placed in pixels across `width` (the whole clip window). */
export function chopBlocks(chops: readonly WindowChop[], window: ClipWindow, width: number): (WindowChop & { x: number; w: number })[] {
  const pxPerSec = width / window.lengthSec;
  return chops
    .filter((c) => c.atSec + c.lengthSec > window.offsetSec && c.atSec < window.offsetSec + window.lengthSec)
    .map((c) => ({ ...c, x: (c.atSec - window.offsetSec) * pxPerSec, w: c.lengthSec * pxPerSec }));
}

/** How many of the echo's repeats are drawn: the first two (−6 and −13 dB) are heard clearly, later ones fade. */
const ECHOES_DRAWN = 2;

/** The echo's repeats after each sounding chop (Echo on: every `echoSec` seconds; undefined: no echo), placed as
 *  chopBlocks places chops (owner 2026-12-13: "shots" heard high, then low, but drawn once: the echo is darker). */
export function chopEchoes(chops: readonly WindowChop[], window: ClipWindow, width: number, echoSec: number | undefined): (WindowChop & { x: number; w: number; repeat: number })[] {
  if (echoSec === undefined) return [];
  const pxPerSec = width / window.lengthSec;
  return chopBlocks(chops.filter((c) => !c.muted), window, width).flatMap((c) =>
    Array.from({ length: ECHOES_DRAWN }, (_, k) => ({ ...c, repeat: k + 1, x: c.x + (k + 1) * echoSec * pxPerSec })).filter((e) => e.x < width),
  );
}

/** The clip second at `x` px across a timeline `width` px wide showing `lengthSec`, kept inside it. */
export function secAtX(x: number, width: number, lengthSec: number): number {
  return Math.min(lengthSec, Math.max(0, (x / width) * lengthSec));
}

/** A click on a chop: it alone is chosen; with Shift or Ctrl (`adding`) it joins the chosen ones, or leaves them. */
export function selectChop(selected: readonly string[], key: string, adding: boolean): string[] {
  if (!adding) return [key];
  return selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
}

/** What can be done to the chosen chops: Mute while any of them sounds, Unmute while any is muted, Into next word
 *  while any is cut clean, Clean cut while any runs into the next word, Delete. */
export function chopsActions(chops: readonly WindowChop[], selected: readonly string[]): ChopAction[] {
  const chosen = chops.filter((c) => selected.includes(c.key));
  if (chosen.length === 0) return [];
  return [
    ...(chosen.some((c) => !c.muted) ? (['mute'] as const) : []),
    ...(chosen.some((c) => c.muted) ? (['unmute'] as const) : []),
    ...(chosen.some((c) => !c.overlap) ? (['overlap'] as const) : []),
    ...(chosen.some((c) => c.overlap) ? (['clean'] as const) : []),
    'delete',
  ];
}

const LANE_H = 150;

/** The clip's chops on a beat grid (bars numbered from the clip's start). */
export function ChopsTimeline({
  chops,
  window,
  secondsPerBar,
  beatsPerBar,
  width,
  selected,
  echoSec,
  playheadSec,
  onSelect,
  onSeek,
}: {
  chops: readonly WindowChop[];
  window: ClipWindow;
  secondsPerBar: number;
  /** The song's beats a bar (the model's). */
  beatsPerBar: number;
  width: number;
  selected: readonly string[];
  /** The echo's spacing (seconds), when the chops have one. */
  echoSec?: number | undefined;
  /** Where the song plays, in seconds from the clip window's start, while it plays inside it. */
  playheadSec?: number | undefined;
  onSelect(key: string, adding: boolean): void;
  /** A click on empty space: the playhead to that clip second. */
  onSeek?(sec: number): void;
}) {
  const pxPerSec = width / window.lengthSec;
  const beatSec = secondsPerBar / beatsPerBar;
  const beats = Math.floor(window.lengthSec / beatSec + 1e-6);
  return (
    <div
      className={`relative select-none rounded-[8px] border border-line bg-[#141518] ${onSeek ? 'cursor-text' : ''}`}
      style={{ width, height: LANE_H }}
      title={onSeek ? 'Click empty space to move the playhead there' : undefined}
      onPointerDown={(e) => {
        if (!onSeek || e.button !== 0 || (e.target as Element).closest('[data-key]')) return;
        onSeek(secAtX(e.clientX - e.currentTarget.getBoundingClientRect().left, width, window.lengthSec));
      }}
    >
      {Array.from({ length: beats }, (_, b) => (
        <span
          key={b}
          data-beat={b}
          className={`absolute top-0 bottom-0 w-px ${b % beatsPerBar === 0 ? 'bg-white/25' : 'bg-white/8'}`}
          style={{ left: b * beatSec * pxPerSec }}
        >
          {b % beatsPerBar === 0 ? <span className="absolute top-1 left-1 font-mono text-[10px] text-white/45">{b / beatsPerBar + 1}</span> : null}
        </span>
      ))}
      {playheadSec !== undefined ? (
        <span data-playhead className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-[#ff0000]" style={{ left: playheadSec * pxPerSec }} />
      ) : null}
      {chopEchoes(chops, window, width, echoSec).map((e) => (
        <span
          key={`${e.key}:echo${e.repeat}`}
          data-echo={e.repeat}
          className="pointer-events-none absolute top-[40%] bottom-[4%] overflow-hidden rounded-[4px] border border-dashed border-white/25 px-1 text-[10px] text-white/40 italic"
          style={{ left: e.x, width: Math.max(4, e.w - 1), opacity: e.repeat === 1 ? 0.8 : 0.5 }}
          title={`The echo of "${e.word}" (it follows its chop)`}
        >
          {e.word}
        </span>
      ))}
      {chopBlocks(chops, window, width).map((c) => {
        const on = selected.includes(c.key);
        return (
          <button
            key={c.key}
            type="button"
            data-key={c.key}
            data-muted={c.muted}
            data-overlap={c.overlap}
            data-selected={on}
            className={`absolute top-[28%] bottom-[16%] overflow-hidden rounded-[4px] border px-1 text-left text-[11px] leading-tight ${
              on ? 'border-accent ring-2 ring-accent' : 'border-white/50'
            } ${
              c.muted
                ? `border-dashed bg-transparent ${c.overlap ? 'text-amber-200/50' : 'text-white/45'}`
                : c.overlap
                  ? 'bg-amber-400/45 bg-gradient-to-r from-transparent from-60% to-amber-200/60 text-white hover:bg-amber-400/60'
                  : 'bg-white/30 text-white hover:bg-white/45'
            }`}
            style={{ left: c.x, width: Math.max(4, c.w - 1) }}
            title={`"${c.word}"${c.muted ? ' (muted)' : ''}${c.overlap ? ', runs into the next word' : ', cut clean'}: click to choose it, Shift- or Ctrl-click to choose more`}
            onClick={(e) => onSelect(c.key, e.shiftKey || e.ctrlKey || e.metaKey)}
          >
            {c.word}
            {c.overlap ? <span className="ml-0.5 text-amber-200">›</span> : null}
          </button>
        );
      })}
    </div>
  );
}

const BUTTON = 'h-8 rounded-full border border-white/25 px-4 text-[13px] text-white hover:border-white disabled:opacity-35 disabled:hover:border-white/25';

/** The window: a section's chops, chosen and muted, unmuted or deleted; the full Edit vocal chops… one click away. */
export function ChopsWindow({
  section,
  chops,
  window,
  secondsPerBar,
  beatsPerBar,
  echoSec,
  playing,
  playheadSec,
  follow,
  onFollow,
  onPlay,
  onPause,
  onSeek,
  onChange,
  onEditAll,
  onClose,
}: {
  section: string;
  /** The echo's spacing (seconds), when the chops have one. */
  echoSec: number | undefined;
  /** Whether this window's Play plays (the section, looped). */
  playing: boolean;
  /** Where it plays, in seconds from the clip window's start, while it plays inside it. */
  playheadSec: number | undefined;
  /** Follow playhead, shared with the track view and the piano roll. */
  follow: boolean;
  onFollow(on: boolean): void;
  /** Loop the section, never outside it, as the piano roll does (owner 2026-12-13); resume: from where it paused. */
  onPlay(): void;
  onPause(): void;
  /** Move the playhead to this clip second (a click on empty space). */
  onSeek(sec: number): void;
  /** Undefined: chops made before they were listed (Edit vocal chops… → Apply lists them). */
  chops: readonly WindowChop[] | undefined;
  window: ClipWindow;
  secondsPerBar: number;
  /** The song's beats a bar (the model's). */
  beatsPerBar: number;
  /** The chosen chops changed: the section's chops cut again (resolves once the new ones are in). */
  onChange(keys: readonly string[], action: ChopAction): Promise<void>;
  onEditAll(): void;
  onClose(): void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const actions = chops ? chopsActions(chops, selected) : [];
  const width = Math.max(960, Math.round((window.lengthSec / secondsPerBar) * 240));
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  // Follow playhead, as the piano roll: the view turns when the playhead nears its edge
  useEffect(() => {
    if (!follow || !scrollEl || playheadSec === undefined) return;
    const left = followScrollLeft((playheadSec * width) / window.lengthSec, scrollEl.scrollLeft, scrollEl.clientWidth, 0);
    if (left !== undefined) scrollEl.scrollLeft = left;
  }, [follow, scrollEl, playheadSec, width, window.lengthSec]);
  // Space plays and pauses, as in the piano roll
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (playing) onPause();
      else onPlay();
    };
    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, [playing, onPlay, onPause]);
  const run = (action: ChopAction) => {
    setBusy(true);
    onChange(selected, action).finally(() => {
      setBusy(false);
      if (action === 'delete') setSelected([]);
    });
  };
  const label: Record<ChopAction, string> = { mute: 'Mute', unmute: 'Unmute', overlap: 'Into next word', clean: 'Clean cut', delete: 'Delete' };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent
        className="flex w-[min(1300px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white sm:max-w-none"
        onKeyDown={(e) => {
          if (busy || selected.length === 0) return;
          if (e.key === 'Delete' || e.key === 'Backspace') run('delete');
          else if (e.key === 'm' || e.key === 'M') run(actions.includes('mute') ? 'mute' : 'unmute');
          else if (e.key === 'o' || e.key === 'O') run(actions.includes('overlap') ? 'overlap' : 'clean');
        }}
      >
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Vocal chops · {section}</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Click a chop to choose it, Shift- or Ctrl-click to choose more; M mutes or unmutes them, O lets them run into the next word (amber) or cuts them clean (white), Delete takes them out. Click empty space to move the playhead. Each change cuts the chops again
            (Ctrl+Z undoes it).
          </DialogDescription>
        </div>
        <div ref={setScrollEl} className="overflow-x-auto px-5 py-4">
          {chops ? (
            <ChopsTimeline chops={chops} window={window} secondsPerBar={secondsPerBar} beatsPerBar={beatsPerBar} width={width} selected={selected} echoSec={echoSec} playheadSec={playheadSec} onSeek={onSeek} onSelect={(key, adding) => setSelected((s) => selectChop(s, key, adding))} />
          ) : (
            <p className="text-[13px] text-white/70">These chops were made before single chops could be changed. Click Edit vocal chops…, then Apply, to list them here.</p>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-line/60 px-5 py-3">
          <button
            type="button"
            onClick={playing ? onPause : onPlay}
            className={`inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold ${playing ? 'bg-sky-400/25 text-sky-200' : 'bg-white text-black hover:bg-white/85'}`}
            title={`Loop ${section}, with the rest of the song (Space)`}
          >
            <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span>
            {playing ? 'Pause' : 'Play pattern'}
          </button>
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-white/70" title="Keep the playhead in view while it plays (F)">
            <input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} className="accent-[#ff0000]" />
            Follow
          </label>
          {(['mute', 'unmute', 'overlap', 'clean', 'delete'] as const).map((a) => (
            <button key={a} type="button" className={`${BUTTON} ${a === 'delete' ? 'text-red-300' : ''}`} disabled={busy || !actions.includes(a)} onClick={() => run(a)}>
              {label[a]}
            </button>
          ))}
          <span className="ml-2 text-[12px] text-white/50">{busy ? 'Cutting the chops again…' : selected.length > 0 ? `${selected.length} chosen` : ''}</span>
          <span className="flex-1" />
          <button type="button" className={BUTTON} onClick={onEditAll}>
            Edit vocal chops…
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
