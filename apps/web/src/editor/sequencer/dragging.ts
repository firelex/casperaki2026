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
