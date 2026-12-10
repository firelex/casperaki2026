// The Latin brass plays on the song's drum accents (docs/superpowers/specs/2026-12-09-brass-writer-design.md: horns
// against the drums' clave sound wrong). The Latin drums play a clave, partido alto, a bell rhythm or a library
// pattern; in each the accents are where the snare, clap and snap hit, so the brass reads those.

import { parseBarBeat } from '@casperaki/music-theory';

import type { BarPattern } from '../../patterns/types.js';
import { BEATS_PER_BAR } from './breaths.js';

/** The accent drums (MIDI, data/patterns/drums/bank-index.json): snareDrum1, snareDrum2, rim, clap, snap. */
const ACCENT_NOTES: ReadonlySet<number> = new Set([38, 40, 37, 39, 31]);
export const CYCLE_BEATS = 2 * BEATS_PER_BAR;

/** The beats (0–8, a two-bar cycle) where the drum part's first two bars hit an accent drum; a one-bar part repeats.
 *  Throws when there are none. */
export function latinAccentsOf(drumBars: readonly BarPattern[]): number[] {
  const out = accentsIn(drumBars);
  if (out.length === 0) throw new Error(`brass writer: the Latin drums have no accents (no snare, rim, clap or snap in their first two bars): ${JSON.stringify(drumBars.slice(0, 2))}`);
  return out;
}

/** The kick drums (MIDI, data/patterns/drums/bank-index.json): bassDrum2, bassDrum1. */
const KICK_NOTES: ReadonlySet<number> = new Set([35, 36]);

export interface DrumHits {
  /** Beats from the section's start, in order. */
  readonly kick: readonly number[];
  /** The snare and the other accent drums (rim, clap, snap). */
  readonly snare: readonly number[];
}

/** Where a section's drum part hits its kick and its snare, in beats from the section's start. */
export function drumHitsOf(drumBars: readonly BarPattern[]): DrumHits {
  const kick: number[] = [];
  const snare: number[] = [];
  drumBars.forEach((bar, b) => {
    for (const [key, evs] of Object.entries(bar.notes)) {
      const notes = (evs ?? []).filter((e) => e.type === 'note').map((e) => Number((e as { note: unknown }).note));
      const at = b * BEATS_PER_BAR + parseBarBeat(key);
      if (notes.some((n) => KICK_NOTES.has(n))) kick.push(at);
      if (notes.some((n) => ACCENT_NOTES.has(n))) snare.push(at);
    }
  });
  return { kick: kick.sort((x, y) => x - y), snare: snare.sort((x, y) => x - y) };
}

/** The accent beats of a drum part, as latinAccentsOf, empty when it has none (a groove of kick, hats and ride). */
export function accentsIn(drumBars: readonly BarPattern[]): number[] {
  const first = drumBars[0];
  if (!first) throw new Error('brass writer: the Latin drum part has no bars');
  const two = [first, drumBars[1] ?? first];
  const out = new Set<number>();
  two.forEach((bar, b) => {
    for (const [key, evs] of Object.entries(bar.notes)) {
      if ((evs ?? []).some((e) => e.type === 'note' && ACCENT_NOTES.has(Number((e as { note: unknown }).note)))) out.add(b * BEATS_PER_BAR + parseBarBeat(key));
    }
  });
  return [...out].sort((a, b) => a - b);
}
