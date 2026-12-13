// A part that will not sound where it is written on a new sound (owner 2026-12-13: "For changing to an instrument
// that's not supported, we should display a warning when you change"). The engine moves every note outside a sound's
// playable range by whole octaves into it, the two semitones past each end played stretched (Tonal.h
// foldIntoPlayableRange): a violin part on double basses sounds two or three octaves down.
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const octaves = (n: number) => `${n} octave${n === 1 ? '' : 's'}`;

export interface NoteRange {
  /** MIDI note numbers (C4 = 60), both ends included. */
  readonly low: number;
  readonly high: number;
}

/** What happens to a part (its lowest and highest note; null: no notes) on a sound with this playable range
 *  (undefined: plays every note), or undefined when every note stays where it is. */
export function rangeWarning(part: NoteRange | null, range: NoteRange | undefined): string | undefined {
  if (part === null || range === undefined) return undefined;
  const lo = range.low - 2;
  const hi = range.high + 2;
  const up = part.low < lo ? Math.ceil((lo - part.low) / 12) : 0;
  const down = part.high > hi ? Math.ceil((part.high - hi) / 12) : 0;
  if (up === 0 && down === 0) return undefined;
  const head = `Plays only ${noteName(range.low)}–${noteName(range.high)}: the part’s`;
  if (up > 0 && down > 0) return `${head} low notes will sound up to ${octaves(up)} higher, and its high notes up to ${octaves(down)} lower.`;
  return up > 0 ? `${head} low notes will sound up to ${octaves(up)} higher.` : `${head} high notes will sound up to ${octaves(down)} lower.`;
}
