// Pickups (owner 2026-12-13): lead notes sung up to a bar before their section, as the legacy app had them
// (casperaki2-engine-js MelodyClass._addUpbeat). A pickup belongs to the section it leads into: in a section's bars it
// sits in bar 0 under a negative beat key ("-1.5" = a beat and a half before the section); as a flat note its start is
// negative (beats from the section start). Browser-safe.

import { beatsPerBar, type TimeSignature } from './time-signature.js';

/** How far before its section a pickup may start: one bar, at most the longest bar (four beats); in a song's metre
 *  the limit is its bar, beatsPerBar(ts). */
export const PICKUP_MAX_BEATS = 4;

const EPS = 1e-9;

/** The bar and the beat in it of a note `start` beats from the section start: a pickup is in bar 0 at a negative beat. */
export function barAndBeat(start: number, ts: TimeSignature): { bar: number; beat: number } {
  const per = beatsPerBar(ts);
  if (start < -per - EPS) throw new Error(`a note at beat ${start} starts more than a bar before its section`);
  const bar = Math.max(0, Math.floor(start / per + EPS));
  return { bar, beat: Math.round((start - bar * per) * 1e6) / 1e6 };
}
