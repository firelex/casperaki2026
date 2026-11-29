// Guitar's Learn (owner 2026-11-29: "the score for guitar should be chords, not notes", and the tablature's numbers
// overlapped): the strums written as slashes (rhythm notation) under the chord names, and a diagram per chord change
// (the shape on the strings and frets, with the fretting fingers).

import type { FretPos } from './fretboard';

const SIXTEENTHS = 4;
const BAR = 16;
/** Note lengths one written note can have (sixteenths), longest first. */
const LENGTHS = [16, 12, 8, 6, 4, 3, 2, 1];

/** The chord sounding at a beat: each bar's symbols spread evenly over its four beats. */
export function chordAtBeat(chordsByBar: readonly (readonly string[])[], beat: number): string | undefined {
  const bar = chordsByBar[Math.floor(beat / 4)];
  if (!bar || bar.length === 0) return undefined;
  return bar[Math.min(bar.length - 1, Math.floor(((beat % 4) / 4) * bar.length))];
}

interface Strum {
  readonly start: number;
  readonly length: number;
  readonly idx: number[];
}

/** The notes struck together (to the millibeat), in time order. */
function strums(notes: readonly { start: number; length: number }[]): Strum[] {
  const by = new Map<number, number[]>();
  notes.forEach((n, i) => {
    const k = Math.round(n.start * 1000);
    by.set(k, [...(by.get(k) ?? []), i]);
  });
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, idx]) => ({ start: notes[idx[0]!]!.start, length: Math.max(...idx.map((i) => notes[i]!.length)), idx }));
}

/** A length split into lengths one note can have. */
function pieces(len: number): number[] {
  const out: number[] = [];
  let left = len;
  while (left > 0) {
    const p = LENGTHS.find((l) => l <= left)!;
    out.push(p);
    left -= p;
  }
  return out;
}

/** The strums as rhythm slashes (16ths) under the chord names, a name where the chord changes; rests between. */
export function strumsToAbc(notes: readonly { start: number; length: number }[], chordsByBar: readonly (readonly string[])[], o: { beats: number; bpm: number }): string {
  const total = Math.round(o.beats * SIXTEENTHS);
  const out: string[] = [];
  let pos = 0;
  /** Writes `len` sixteenths of a slash (or a rest), split at the barlines and into written lengths, tied. */
  const put = (len: number, slash: boolean, name: string | undefined) => {
    let left = len;
    let first = true;
    while (left > 0) {
      if (pos > 0 && pos % BAR === 0) out.push('|');
      const inBar = Math.min(left, BAR - (pos % BAR));
      const parts = pieces(inBar);
      parts.forEach((p, i) => {
        const last = left - p === 0 && i === parts.length - 1;
        out.push(slash ? `${first && name ? `"${name.replace(/"/gu, "'")}"` : ''}!style=rhythm!B${p}${last ? '' : '-'}` : `z${p}`);
        first = false;
        left -= p;
        pos += p;
      });
    }
  };
  let shown: string | undefined;
  const list = strums(notes);
  list.forEach((s, i) => {
    const at = Math.round(s.start * SIXTEENTHS);
    if (at < pos || at >= total) return;
    if (at > pos) put(at - pos, false, undefined);
    const next = Math.min(total, i + 1 < list.length ? Math.round(list[i + 1]!.start * SIXTEENTHS) : total);
    const sound = Math.max(1, Math.min(next - at, Math.round(s.length * SIXTEENTHS)));
    const name = chordAtBeat(chordsByBar, s.start);
    put(sound, true, name !== shown ? name : undefined);
    shown = name;
    if (next - at > sound) put(next - at - sound, false, undefined);
  });
  if (pos < total) put(total - pos, false, undefined);
  return ['X:1', 'M:4/4', 'L:1/16', `Q:1/4=${o.bpm}`, 'K:C', `${out.join(' ')} |]`].join('\n');
}

export interface ChordShape {
  readonly name: string | undefined;
  readonly start: number;
  readonly end: number;
  /** Per string, lowest first: its fret (0 open), undefined for a string not played. */
  readonly frets: readonly (number | undefined)[];
  readonly fingers: readonly (number | undefined)[];
}

/** One shape per chord change: consecutive strums of the same chord and shape are one. */
export function chordShapes(
  notes: readonly { start: number; length: number }[],
  positions: readonly (FretPos | undefined)[],
  chordsByBar: readonly (readonly string[])[],
  strings = 6,
): ChordShape[] {
  const out: ChordShape[] = [];
  for (const s of strums(notes)) {
    const frets: (number | undefined)[] = Array.from({ length: strings }, () => undefined);
    const fingers: (number | undefined)[] = Array.from({ length: strings }, () => undefined);
    for (const i of s.idx) {
      const p = positions[i];
      if (!p) continue;
      frets[p.string] = p.fret;
      fingers[p.string] = p.finger;
    }
    const name = chordAtBeat(chordsByBar, s.start);
    const prev = out[out.length - 1];
    if (prev && prev.name === name && JSON.stringify(prev.frets) === JSON.stringify(frets)) {
      out[out.length - 1] = { ...prev, end: Math.max(prev.end, s.start + s.length) };
      continue;
    }
    if (prev) out[out.length - 1] = { ...prev, end: s.start };
    out.push({ name, start: s.start, end: s.start + s.length, frets, fingers });
  }
  return out;
}
