// The Latin brass plays on the song's drum accents (docs/superpowers/specs/2026-12-09-brass-writer-design.md: horns
// against the drums' clave sound wrong). The Latin drums play a clave, partido alto, a bell rhythm or a library
// pattern; in each the accents are where the snare, clap and snap hit, so the brass reads those.

import { parseBarBeat } from '@casperaki/music-theory';

import type { BarPattern } from '../../patterns/types.js';
import { BEATS_PER_BAR } from './breaths.js';

/** The accent drums (MIDI, data/patterns/drums/bank-index.json): snareDrum1, snareDrum2, rim, clap, snap. */
const ACCENT_NOTES: ReadonlySet<number> = new Set([38, 40, 37, 39, 31]);
export const CYCLE_BEATS = 2 * BEATS_PER_BAR;

/** The beats (0–8, a two-bar cycle) where the drum part's first two bars hit an accent drum; a one-bar part repeats. */
export function latinAccentsOf(drumBars: readonly BarPattern[]): number[] {
  const first = drumBars[0];
  if (!first) throw new Error('brass writer: the Latin drum part has no bars');
  const two = [first, drumBars[1] ?? first];
  const out = new Set<number>();
  two.forEach((bar, b) => {
    for (const [key, evs] of Object.entries(bar.notes)) {
      if ((evs ?? []).some((e) => e.type === 'note' && ACCENT_NOTES.has(Number((e as { note: unknown }).note)))) out.add(b * BEATS_PER_BAR + parseBarBeat(key));
    }
  });
  if (out.size === 0) throw new Error(`brass writer: the Latin drums have no accents (no snare, rim, clap or snap in their first two bars): ${JSON.stringify(two)}`);
  return [...out].sort((a, b) => a - b);
}
