// Dragging on the timeline (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): an uploaded clip
// left or right, and a track up or down the list.

/** An uploaded clip's start after a drag of `dxPx`: on the sixteenth grid (a bar is 16 of them), or wherever it lands
 *  when `free` (Shift held). May be negative (before the song). */
export function nudgedStart(startSec: number, dxPx: number, pxPerBar: number, secPerBar: number, free: boolean): number {
  const raw = startSec + (dxPx / pxPerBar) * secPerBar;
  if (free) return raw;
  const sixteenth = secPerBar / 16;
  return Math.round(raw / sixteenth) * sixteenth;
}

/** The track list with `from` moved to index `toIndex` (clamped to the end). */
export function reordered(order: readonly string[], from: string, toIndex: number): string[] {
  const i = order.indexOf(from);
  if (i < 0) throw new Error(`reordered: "${from}" is not in the track list`);
  const rest = order.filter((n) => n !== from);
  const at = Math.max(0, Math.min(rest.length, toIndex));
  return [...rest.slice(0, at), from, ...rest.slice(at)];
}

/** An uploaded clip's window: from `startSec` in the song it plays its file from `offsetSec` for `lengthSec`
 *  (the file is `durationSec` long). */
export interface ClipWindow {
  readonly startSec: number;
  readonly offsetSec: number;
  readonly lengthSec: number;
  readonly durationSec: number;
}

/** The window after dragging an edge by `dxPx`: the left edge moves the start and the offset together (the end stays),
 *  the right edge the length. The edge lands on the sixteenth grid of the song unless `free`; the clip keeps at least
 *  a sixteenth and stays within its file. */
export function trimmedEdge(w: ClipWindow, edge: 'left' | 'right', dxPx: number, pxPerBar: number, secPerBar: number, free: boolean): { startSec: number; offsetSec: number; lengthSec: number } {
  const sixteenth = secPerBar / 16;
  const snap = (sec: number) => (free ? sec : Math.round(sec / sixteenth) * sixteenth);
  const dx = (dxPx / pxPerBar) * secPerBar;
  if (edge === 'left') {
    const end = w.startSec + w.lengthSec;
    const start = Math.min(end - sixteenth, Math.max(w.startSec - w.offsetSec, snap(w.startSec + dx)));
    const delta = start - w.startSec;
    return { startSec: start, offsetSec: w.offsetSec + delta, lengthSec: w.lengthSec - delta };
  }
  const end = Math.min(w.startSec + w.durationSec - w.offsetSec, Math.max(w.startSec + sixteenth, snap(w.startSec + w.lengthSec + dx)));
  return { startSec: w.startSec, offsetSec: w.offsetSec, lengthSec: end - w.startSec };
}

/** A fade's length after dragging its handle by `dxPx` (seconds, between 0 and `maxSec`). */
export function fadeFromDrag(fadeSec: number, dxPx: number, pxPerBar: number, secPerBar: number, maxSec: number): number {
  return Math.min(maxSec, Math.max(0, fadeSec + (dxPx / pxPerBar) * secPerBar));
}

/** The track rows' tops (px from the first row's top) from their heights, then the bottom of the last row. Rows can
 *  differ in height (the Vocal row with its Pro-mode send strip). */
export function rowTops(heights: readonly number[]): number[] {
  const tops = [0];
  for (const h of heights) tops.push(tops[tops.length - 1]! + h);
  return tops;
}

/** The row at `y` (px, as rowTops measures), the first or the last row past either end. */
export function trackIndexAt(tops: readonly number[], y: number): number {
  const n = tops.length - 1;
  if (n < 1) throw new Error('trackIndexAt: there are no rows');
  for (let i = 0; i < n; i++) if (y < tops[i + 1]!) return i;
  return n - 1;
}

/** Where a track dragged `dy` px from row `from` lands: the row under the dragged row's middle. With rows of one
 *  height this is Math.round(dy / height) rows away; a taller row takes a longer drag to cross. */
export function dragTargetIndex(tops: readonly number[], from: number, dy: number): number {
  if (!Number.isInteger(from) || from < 0 || from >= tops.length - 1) throw new Error(`dragTargetIndex: there is no row ${from}`);
  return trackIndexAt(tops, (tops[from]! + tops[from + 1]!) / 2 + dy);
}
