// The learn view's keyboard (owner 2026-11-29: a piano under the score "so the user can actually learn how to play
// things"): which keys to draw, where, and which sound at the playhead.

const BLACK = new Set([1, 3, 6, 8, 10]);
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function isBlackKey(midi: number): boolean {
  return BLACK.has(((midi % 12) + 12) % 12);
}

/** Whole octaves (C to B) around the notes, at least two. Throws with no notes. */
export function keyboardRange(pitches: readonly number[]): { low: number; high: number } {
  if (pitches.length === 0) throw new Error('keyboardRange: no notes to show');
  let low = Math.floor(Math.min(...pitches) / 12) * 12;
  let high = Math.floor(Math.max(...pitches) / 12) * 12 + 11;
  while (high - low + 1 < 24) {
    if (low >= 12) low -= 12;
    else high += 12;
  }
  return { low, high };
}

export interface KeyShape {
  readonly midi: number;
  readonly black: boolean;
  /** Left edge in white-key widths from the lowest key. */
  readonly x: number;
  /** "C4" on every C (the octave marks). */
  readonly label?: string;
}

/** The keys from low to high: white keys one width apart, black keys 0.6 wide over the line after their white key. */
export function keysOf(r: { low: number; high: number }): KeyShape[] {
  const out: KeyShape[] = [];
  let white = -1;
  for (let m = r.low; m <= r.high; m++) {
    const black = isBlackKey(m);
    if (!black) white++;
    out.push({ midi: m, black, x: black ? white + 0.65 : white, ...(m % 12 === 0 ? { label: `${NAMES[0]}${m / 12 - 1}` } : {}) });
  }
  return out;
}

/** The pitches sounding at `beat` (a note sounds from its start until just before its end); none when stopped. A note
 *  played again right after (the same pitch starting where it ends) goes dark `releaseBeats` before its end, so the
 *  repeat shows as a new press (owner 2026-11-29). */
export function soundingAt(notes: readonly { pitch: number; start: number; length: number }[], beat: number | undefined, releaseBeats = 0): Set<number> {
  const on = new Set<number>();
  if (beat === undefined) return on;
  for (const n of notes) {
    const end = n.start + n.length;
    const repeated = releaseBeats > 0 && notes.some((m) => m !== n && m.pitch === n.pitch && m.start >= end - 1e-6 && m.start < end + releaseBeats);
    if (beat >= n.start && beat < (repeated ? end - Math.min(releaseBeats, n.length / 2) : end)) on.add(n.pitch);
  }
  return on;
}

/** The 3D keyboard's keys (owner 2026-11-29: "we need to show more keys"): the notes' octaves and one more either side,
 *  at least four octaves (grown upwards first), within a real piano (A0 to C8). */
export function wideKeyboardRange(pitches: readonly number[]): { low: number; high: number } {
  if (pitches.length === 0) throw new Error('wideKeyboardRange: no notes to show');
  let low = Math.max(21, Math.floor(Math.min(...pitches) / 12) * 12 - 12);
  let high = Math.min(107, Math.floor(Math.max(...pitches) / 12) * 12 + 23);
  while (high - low + 1 < 48) {
    if (high + 12 <= 107) high += 12;
    else low = Math.max(21, low - 12);
  }
  return { low, high };
}

/** The piano school's keyboard (owner 2026-11-29: "middle C centred on the keyboard"): whole octaves either side of
 *  middle C, as many below as above, so middle C is the centre key; at least two each side, and one more beyond the
 *  note farthest from middle C. Throws with no notes, or when that does not fit a real piano (A0 to C8). */
export function middleCKeyboardRange(pitches: readonly number[]): { low: number; high: number } {
  if (pitches.length === 0) throw new Error('middleCKeyboardRange: no notes to show');
  const far = Math.max(...pitches.map((p) => Math.abs(p - 60)));
  const octaves = Math.max(2, Math.ceil(far / 12) + 1);
  const range = { low: 60 - 12 * octaves, high: 60 + 12 * octaves };
  if (range.low < 21 || range.high > 108) {
    throw new Error(`middleCKeyboardRange: ${octaves} octaves either side of middle C (${range.low}-${range.high}) is more than a real piano (21-108)`);
  }
  return range;
}
