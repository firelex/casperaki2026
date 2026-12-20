// Guitar's Learn (owner 2026-11-29: "the score for guitar should be chords, not notes", and the tablature's numbers
// overlapped): the strums written as slashes (rhythm notation) under the chord names, and a diagram per chord change
// (the shape on the strings and frets, with the fretting fingers).

import { beatsPerBar, chordAtBeat as chordOfBarAt, FOUR_FOUR, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { strikes, type FretPos } from './fretboard';
import { tempoField } from './notation';

const SIXTEENTHS = 4;
/** Note lengths one written note can have (sixteenths), longest first. */
const LENGTHS = [16, 12, 8, 6, 4, 3, 2, 1];

/** The chord sounding at a beat (from the passage start): in common time each bar's symbols spread evenly over its
 *  four beats; in three-four and six-eight a bar has one chord a pulse (song-schema's chordAtBeat, which refuses any
 *  other count). */
export function chordAtBeat(ts: TimeSignature, chordsByBar: readonly (readonly string[])[], beat: number): string | undefined {
  const per = beatsPerBar(ts);
  const bar = chordsByBar[Math.floor(beat / per)];
  if (!bar || bar.length === 0) return undefined;
  const inBar = beat - Math.floor(beat / per) * per;
  if (ts !== FOUR_FOUR) return chordOfBarAt(ts, bar, inBar);
  return bar[Math.min(bar.length - 1, Math.floor((inBar / per) * bar.length))];
}

/** The strums: notes struck together (fretboard.ts `strikes`: a recorded strum's strings a moment apart are one). */
export function strumsOf(notes: readonly { start: number; length: number }[]): { start: number; length: number; idx: number[] }[] {
  return strikes(notes);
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
export function strumsToAbc(notes: readonly { start: number; length: number }[], chordsByBar: readonly (readonly string[])[], o: { beats: number; bpm: number; timeSignature: TimeSignature }): string {
  const BAR = beatsPerBar(o.timeSignature) * SIXTEENTHS;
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
  const list = strumsOf(notes);
  list.forEach((s, i) => {
    const at = Math.round(s.start * SIXTEENTHS);
    if (at < pos || at >= total) return;
    if (at > pos) put(at - pos, false, undefined);
    const next = Math.min(total, i + 1 < list.length ? Math.round(list[i + 1]!.start * SIXTEENTHS) : total);
    const sound = Math.max(1, Math.min(next - at, Math.round(s.length * SIXTEENTHS)));
    const name = chordAtBeat(o.timeSignature, chordsByBar, s.start);
    put(sound, true, name !== shown ? name : undefined);
    shown = name;
    if (next - at > sound) put(next - at - sound, false, undefined);
  });
  if (pos < total) put(total - pos, false, undefined);
  return ['X:1', `M:${o.timeSignature}`, 'L:1/16', tempoField(o.timeSignature, o.bpm), 'K:C', `${out.join(' ')} |]`].join('\n');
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
  ts: TimeSignature,
  strings = 6,
): ChordShape[] {
  const out: ChordShape[] = [];
  for (const s of strumsOf(notes)) {
    const frets: (number | undefined)[] = Array.from({ length: strings }, () => undefined);
    const fingers: (number | undefined)[] = Array.from({ length: strings }, () => undefined);
    for (const i of s.idx) {
      const p = positions[i];
      if (!p) continue;
      frets[p.string] = p.fret;
      fingers[p.string] = p.finger;
    }
    const name = chordAtBeat(ts, chordsByBar, s.start);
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
