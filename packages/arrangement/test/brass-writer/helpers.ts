// Shared helpers of the brass writer specs.
import type { BarPattern } from '../../src/patterns/types.js';
import type { VocalBar } from '../../src/vocals/types.js';

/** A lead of `bars` bars sung over the given [start, end] beat spans (from the section's start). */
export const lead = (bars: number, spans: [number, number][]): VocalBar[] => {
  const out: VocalBar[] = Array.from({ length: bars }, () => ({ notes: {} }) as VocalBar);
  for (const [s, e] of spans) {
    const b = Math.floor(s / 4);
    const at = s - b * 4;
    (out[b]!.notes as Record<string, unknown[]>)[at === 0 ? '0.0' : String(at)] = [{ type: 'vocalNote', note: 60, duration: e - s, fullWord: 'la' }];
  }
  return out;
};
/** Every note as [start, end] in beats from the section's start. */
export const spansOf = (bars: readonly BarPattern[]) =>
  bars.flatMap((b, i) => Object.entries(b.notes).flatMap(([k, evs]) => (evs as { duration: number }[]).map((e) => [i * 4 + Number(k), i * 4 + Number(k) + e.duration] as const)));
