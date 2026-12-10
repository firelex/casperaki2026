// Shared helpers of the brass writer specs.
import type { BarPattern } from '../../src/patterns/types.js';
import type { VocalBar } from '../../src/vocals/types.js';

/** A lead of `bars` bars sung over the given [start, end] beat spans (from the section's start). */
/** Whether a brass note [s, e) on `track` may sound with a vocal note [vs, ve): only a long figure ("PopBrass Long")
 *  under the last two beats of a note held a beat and a half or more, from a beat after it starts (owner 2026-12-10). */
export const underHeldNote = (track: string, s: number, vs: number, ve: number): boolean =>
  / Long( \d+)?$/u.test(track) && ve - vs >= 1.5 - 1e-9 && s >= Math.max(vs + 1, ve - 2) - 1e-9;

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
