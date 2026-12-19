// Time: bar/beat arithmetic used by every generator.
//
// The engine's notes are keyed by beat-position-within-segment-bar as
// stringified decimals: "0.0", "0.5", "2.75". We treat positions as
// floats internally and stringify them only when emitting the engine
// envelope through `@casperaki/song-schema`. `formatBarBeat` produces
// the canonical form (always `<integer>.<decimal>`, no trailing zeros
// except a single `.0` for integer beats).

/** The three metres (a copy of @casperaki/song-schema's TIME_SIGNATURES: music-theory does not depend on it). The
 *  source is packages/song-schema/src/time-signature.ts; change both together. */
export type TimeSignature = '4/4' | '3/4' | '6/8';

/** Beats (quarter notes) in a bar: 4 in 4/4, 3 in 3/4 and 6/8 (song-schema beatsPerBar). Throws on any other value. */
export function beatsPerBar(ts: TimeSignature): 3 | 4 {
  if (ts === '4/4') return 4;
  if (ts === '3/4' || ts === '6/8') return 3;
  throw new Error(`unknown time signature "${String(ts)}"`);
}

/** Format a beat offset as the engine's bar-position key. */
export function formatBarBeat(beat: number): string {
  if (!Number.isFinite(beat)) throw new Error(`formatBarBeat: non-finite ${beat}`);
  if (beat === 0) return '0.0';
  // Strip trailing zeros, but keep at least one decimal digit.
  let s = beat.toFixed(8).replace(/0+$/u, '');
  if (s.endsWith('.')) s += '0';
  return s;
}

/** Parse a "0.5"-style key back to a float. */
export function parseBarBeat(key: string): number {
  const n = Number.parseFloat(key);
  if (!Number.isFinite(n)) throw new Error(`parseBarBeat: cannot parse "${key}"`);
  return n;
}

/** Bars × beats-per-bar = total beats. */
export function barsToBeats(bars: number, ts: TimeSignature): number {
  return bars * beatsPerBar(ts);
}

/** Bars × beats-per-bar × (60 / bpm) = total seconds. */
export function barsToSeconds(bars: number, bpm: number, ts: TimeSignature): number {
  if (bpm <= 0) throw new Error(`barsToSeconds: bpm ${bpm} must be positive`);
  return (bars * beatsPerBar(ts) * 60) / bpm;
}
