// Pickups (owner 2026-12-13): lead notes sung up to a bar before their section, as the legacy app had them
// (casperaki2-engine-js MelodyClass._addUpbeat). A pickup belongs to the section it leads into: in a section's bars it
// sits in bar 0 under a negative beat key ("-1.5" = a beat and a half before the section); as a flat note its start is
// negative (beats from the section start). Browser-safe.

/** How far before its section a pickup may start: one bar. */
export const PICKUP_MAX_BEATS = 4;

const BEATS_PER_BAR = 4;
const EPS = 1e-9;

/** The bar and the beat in it of a note `start` beats from the section start: a pickup is in bar 0 at a negative beat. */
export function barAndBeat(start: number): { bar: number; beat: number } {
  if (start < -PICKUP_MAX_BEATS - EPS) throw new Error(`a note at beat ${start} starts more than a bar before its section`);
  const bar = Math.max(0, Math.floor(start / BEATS_PER_BAR + EPS));
  return { bar, beat: Math.round((start - bar * BEATS_PER_BAR) * 1e6) / 1e6 };
}
