// A melody cut to its words, made singable again (owner 2026-12-04: "look at the melody again and see if the melody is
// singable or if we have jumps now that we need to eliminate"). Line by line, the pitches nearest the wanted ones that
// keep the rules: held notes belong to their chord, no step over a major sixth, a step over a fourth lands on a
// stressed note and turns back by step, every note in the singer's range. Lines that repeat in the shape repeat here.

import { parseChord } from '@casperaki/music-theory';

import { heardStress } from '../stress.js';
import { notesByCount, notesByLine, type MelodyNote } from './measure.js';
import { fitToCount } from './shape.js';

const HELD_BEATS = 1;
/** Semitones: the widest step in a line, the widest that needs no care (a fourth), the widest between lines. */
const WIDEST = 9;
const EASY = 5;
const BETWEEN_LINES = 12;
/** How far a note may move from the one wanted. */
const REACH = 5;
const CHANGE = 1;
const PER_SEMITONE = 0.1;
/** The notes at a repeated line's end that stay its own. */
const OWN_ENDING = 2;

export interface RepairInput {
  readonly notes: readonly MelodyNote[];
  readonly bars: number;
  readonly chordAt: (beat: number) => string;
  /** Pitch classes of the key. */
  readonly scale: ReadonlySet<number>;
  readonly low: number;
  readonly high: number;
  /** Per line, the earlier line it repeats. */
  readonly repeats: readonly (number | undefined)[];
  /** With words: the notes of each line, and per line the earlier line with the same words (sung on the same notes). */
  readonly counts?: readonly number[];
  readonly sameWords?: readonly (number | undefined)[];
  /** The tune stays in the key while the chords move (formula.ts): its held notes stay unless they clash, are long or end a line. */
  readonly hook?: boolean;
}

const pc = (midi: number) => ((midi % 12) + 12) % 12;
const tones = new Map<string, ReadonlySet<number>>();
function chordTones(symbol: string): ReadonlySet<number> {
  let t = tones.get(symbol);
  if (!t) {
    const chord = parseChord(symbol);
    tones.set(symbol, (t = new Set(chord.intervals.map((iv) => pc(chord.root + iv)))));
  }
  return t;
}

/** A hook's notes this long belong to the chord, as does a line's last note, the first time they are sung. */
export const LONG_BEATS = 2;

/** Whether a hook's note would have to move: out of the key and the chord, held a semitone above a chord note, or as long
 *  as `long` and not in the chord. */
export function clashes(n: MelodyNote, chordAt: RepairInput['chordAt'], scale: ReadonlySet<number>, long = Infinity): boolean {
  const chord = chordTones(chordAt(n.start));
  if (chord.has(pc(n.midi))) return false;
  return !scale.has(pc(n.midi)) || n.duration >= long || (n.duration >= HELD_BEATS && chord.has(pc(n.midi - 1)));
}

interface Path {
  readonly cost: number;
  readonly pitches: readonly number[];
}

/** The cheapest pitches for one line; undefined when no choice keeps the rules. */
function repairLine(line: readonly MelodyNote[], wanted: readonly number[], sameWords: boolean, r: RepairInput, before: number | undefined, nextDuration: number | undefined, prevDuration: number | undefined): number[] | undefined {
  const choices = line.map((n, i) => {
    const chord = chordTones(r.chordAt(n.start));
    const out: number[] = [];
    for (let m = Math.max(r.low, wanted[i]! - REACH); m <= Math.min(r.high, wanted[i]! + REACH); m++) {
      // A line that comes back, and a whole hook, keep their notes over other chords, but for a held one a semitone
      // above a chord note.
      if ((sameWords || (r.hook && n.duration < LONG_BEATS && i < line.length - 1)) && m === wanted[i] && r.scale.has(pc(m)) && !chord.has(pc(m - 1))) out.push(m);
      else if (n.duration >= HELD_BEATS ? chord.has(pc(m)) : r.scale.has(pc(m)) || chord.has(pc(m))) out.push(m);
    }
    return out;
  });
  const strong = line.map((n, i) => heardStress(n.start % 4, n.duration, line[i - 1]?.duration ?? prevDuration, line[i + 1]?.duration ?? nextDuration) !== '-');
  const price = (i: number, m: number) => (m === wanted[i] ? 0 : CHANGE + PER_SEMITONE * Math.abs(m - wanted[i]!));

  // The cheapest path to each pair of last two pitches: a wide step decides what may follow it.
  let paths = new Map<string, Path>();
  const keep = (into: Map<string, Path>, p: Path) => {
    const key = `${p.pitches.at(-2) ?? ''},${p.pitches.at(-1)}`;
    const had = into.get(key);
    if (!had || p.cost < had.cost) into.set(key, p);
  };
  for (const m of choices[0]!) if (before === undefined || Math.abs(m - before) <= BETWEEN_LINES) keep(paths, { cost: price(0, m), pitches: [m] });
  for (let i = 1; i < line.length; i++) {
    const next = new Map<string, Path>();
    for (const p of paths.values()) {
      const b = p.pitches.at(-1)!;
      const a = p.pitches.at(-2);
      const leapt = a === undefined || Math.abs(b - a) <= EASY ? 0 : Math.sign(b - a);
      for (const m of choices[i]!) {
        const step = m - b;
        if (Math.abs(step) > WIDEST || (Math.abs(step) > EASY && !strong[i])) continue;
        if (leapt !== 0 && (Math.sign(step) !== -leapt || Math.abs(step) > 2)) continue;
        keep(next, { cost: p.cost + price(i, m), pitches: [...p.pitches, m] });
      }
    }
    paths = next;
  }
  let best: Path | undefined;
  for (const p of paths.values()) if (!best || p.cost < best.cost) best = p;
  return best ? [...best.pitches] : undefined;
}

/** The melody repaired, and the share of its notes that changed; undefined when a line cannot be. */
export function repairMelody(r: RepairInput): { readonly notes: MelodyNote[]; readonly repairedShare: number } | undefined {
  const lines = r.counts ? notesByCount(r.notes, r.counts) : notesByLine(r.notes, r.bars);
  const done: MelodyNote[][] = [];
  let changed = 0;
  let last: MelodyNote | undefined;
  for (const [i, line] of lines.entries()) {
    if (line.length === 0) {
      done.push([]);
      continue;
    }
    const same = r.sameWords?.[i];
    const from = same ?? r.repeats[i];
    const source = from === undefined ? undefined : done[from];
    const wanted = line.map((n) => n.midi);
    if (source && source.length > 0) {
      fitToCount(source, line.length).slice(0, same === undefined ? Math.max(0, line.length - OWN_ENDING) : line.length).forEach((m, k) => (wanted[k] = m));
    }
    const next = lines.slice(i + 1).find((l) => l.length > 0)?.[0];
    const pitches = repairLine(line, wanted, same !== undefined, r, last?.midi, next?.duration, last?.duration);
    if (!pitches) return undefined;
    changed += pitches.filter((m, k) => m !== wanted[k]).length;
    done.push(line.map((n, k) => ({ ...n, midi: pitches[k]! })));
    last = done.at(-1)!.at(-1);
  }
  return { notes: done.flat(), repairedShare: changed / r.notes.length };
}
