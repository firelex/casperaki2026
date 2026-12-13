// A part that will sound in another octave on a new sound than on the current one (owner 2026-12-13: "For changing
// to an instrument that's not supported, we should display a warning when you change"). The engine moves every note
// outside a sound's playable range by whole octaves into it, the two semitones past each end played stretched
// (Tonal.h foldIntoPlayableRange): a violin part on double basses sounds two or three octaves down. A part wider than
// every sound of its kind (string stabs) is moved by the current sound already, so the warning compares the two
// sounds note by note, not the new sound with the notes as written.
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const octaves = (n: number) => `${n} octave${n === 1 ? '' : 's'}`;

export interface NoteRange {
  /** MIDI note numbers (C4 = 60), both ends included. */
  readonly low: number;
  readonly high: number;
}

/** Where a note sounds on a sound with this range (undefined: every note where written). */
function heard(note: number, range: NoteRange | undefined): number {
  if (range === undefined) return note;
  const lo = range.low - 2;
  const hi = range.high + 2;
  let n = note;
  while (n < lo) n += 12;
  while (n > hi) n -= 12;
  return n;
}

/** A sound's range as shown in the picker. */
export function rangeLabel(range: NoteRange | undefined): string {
  return range === undefined ? 'All notes' : `${noteName(range.low)}–${noteName(range.high)}`;
}

/** What changes for a part (its notes, MIDI) going from a sound with range `now` to one with range `next`
 *  (undefined: plays every note), or undefined when every note sounds where it does now. */
export function rangeWarning(notes: readonly number[], now: NoteRange | undefined, next: NoteRange | undefined): string | undefined {
  let up = 0;
  let down = 0;
  for (const n of new Set(notes)) {
    const shift = (heard(n, next) - heard(n, now)) / 12;
    if (shift > 0) up = Math.max(up, shift);
    if (shift < 0) down = Math.max(down, -shift);
  }
  if (up === 0 && down === 0) return undefined;
  const moves = [up > 0 ? `up to ${octaves(up)} higher` : '', down > 0 ? `up to ${octaves(down)} lower` : ''].filter(Boolean).join(' and ');
  return `Plays ${next === undefined ? 'every note' : rangeLabel(next)}: compared with now, notes will sound ${moves}.`;
}
