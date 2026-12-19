import type { PointerEvent as ReactPointerEvent } from 'react';

import type { TimeSignature } from '@casperaki/song-schema/time-signature';

import { snapUnit } from './layout';

export interface BarRange {
  /** In bars from the song start (fractions are beats). */
  readonly start: number;
  readonly end: number;
}

/** Movement (px) before a press counts as a drag rather than a click. */
export const DRAG_THRESHOLD = 4;

/** Snap a bar position to the zoom's grid (a pulse of `ts` or a bar), unless `exact`. */
export function snapBar(bar: number, pxPerBar: number, totalBars: number, exact: boolean, ts: TimeSignature): number {
  const clamped = Math.max(0, Math.min(totalBars, bar));
  if (exact) return clamped;
  const u = snapUnit(pxPerBar, ts);
  return Math.max(0, Math.min(totalBars, Math.round(clamped / u) * u));
}

/** The sequencer's snap (snapBar) for a surface of `totalBars` bars of `ts` at `pxPerBar`. */
export function barSnap(pxPerBar: number, totalBars: number, ts: TimeSignature): (value: number, exact: boolean) => number {
  return (v, exact) => snapBar(v, pxPerBar, totalBars, exact, ts);
}

/**
 * Press on a timeline surface (ruler or track lane): dragging sideways
 * selects a range of bars, as in a DAW; a press that doesn't move is a
 * click. Positions are measured against `el`, whose left edge is bar 0.
 * Alt turns snapping off.
 */
export function beginRangeDrag(
  e: ReactPointerEvent<HTMLElement>,
  opts: {
    el: HTMLElement;
    pxPerBar: number;
    totalBars: number;
    onRange(range: BarRange): void;
    onClick(bar: number, ev: PointerEvent): void;
    /** Snapping in this surface's units (the sequencer's: barSnap). */
    snap(value: number, exact: boolean): number;
    /** The mouse button that drags (default the main one; the piano roll selects with the right one, as Reaper). */
    button?: number;
  },
): void {
  if (e.button !== (opts.button ?? 0)) return;
  const { el, pxPerBar, totalBars } = opts;
  const snap = opts.snap;
  const x0 = e.clientX;
  const barAt = (clientX: number) => (clientX - el.getBoundingClientRect().left) / pxPerBar;
  const anchorRaw = barAt(x0);
  let dragging = false;
  const prevCursor = document.body.style.cursor;

  const move = (ev: PointerEvent) => {
    if (!dragging && Math.abs(ev.clientX - x0) < DRAG_THRESHOLD) return;
    if (!dragging) {
      dragging = true;
      document.body.style.cursor = 'col-resize';
    }
    ev.preventDefault();
    const a = snap(anchorRaw, ev.altKey);
    const b = snap(barAt(ev.clientX), ev.altKey);
    if (a !== b) opts.onRange({ start: Math.min(a, b), end: Math.max(a, b) });
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    document.body.style.cursor = prevCursor;
  };
  const up = (ev: PointerEvent) => {
    stop();
    if (!dragging) opts.onClick(Math.max(0, Math.min(totalBars, barAt(ev.clientX))), ev);
  };
  // A cancelled touch selects nothing, places nothing and leaves no listener behind.
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', stop);
}

/**
 * Press on one edge of the selection: dragging moves that edge while the
 * other stays put (dragging past it swaps them). `originX` gives the screen
 * x of bar 0.
 */
export function beginEdgeDrag(
  e: ReactPointerEvent<HTMLElement>,
  opts: {
    originX(): number;
    pxPerBar: number;
    totalBars: number;
    fixed: number;
    onRange(range: BarRange): void;
    /** Snapping in this surface's units (the sequencer's: barSnap). */
    snap(value: number, exact: boolean): number;
  },
): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const { pxPerBar, totalBars, fixed } = opts;
  const prevCursor = document.body.style.cursor;
  document.body.style.cursor = 'ew-resize';
  const move = (ev: PointerEvent) => {
    ev.preventDefault();
    const raw = (ev.clientX - opts.originX()) / pxPerBar;
    const b = opts.snap(raw, ev.altKey);
    if (b !== fixed) opts.onRange({ start: Math.min(b, fixed), end: Math.max(b, fixed) });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.style.cursor = prevCursor;
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}
