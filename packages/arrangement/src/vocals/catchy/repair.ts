// A melody cut to its words, made singable again (owner 2026-12-04: "look at the melody again and see if the melody is
// singable or if we have jumps now that we need to eliminate"). Line by line, the pitches nearest the wanted ones that
// keep the rules: held notes belong to their chord, no step over a major sixth, a step over a fourth lands on a
// stressed note and turns back by step, every note in the singer's range. Lines that repeat in the shape repeat here.

import { parseChord } from '@casperaki/music-theory';

import { heardStressIn } from '@casperaki/song-schema';
import { COMMON_TIME_GRID, notesByCount, notesByLineOn, type ChordShape, type MelodyGrid, type MelodyNote, type NoteKind } from './measure.js';
import { fitToCount } from './shape.js';
import { ACROSS_BIG } from './profile-rules.js';
import { termOn } from './rule-audit.js';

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

/** The earlier line's tune on this line's notes, beat for beat (owner 2026-12-08: a repeat copied note by note sat "off
 *  by a beat" once the words gave the line another rhythm): each note takes the earlier line's note nearest its place in
 *  the line (the earlier one when two are as near). The lines are whole bars apart. */
export function tuneOnBeats(source: readonly MelodyNote[], line: readonly MelodyNote[]): number[] {
  return tuneOnBeatsOn(COMMON_TIME_GRID, source, line);
}

/** tuneOnBeats with the grid's bars. */
export function tuneOnBeatsOn(grid: MelodyGrid, source: readonly MelodyNote[], line: readonly MelodyNote[]): number[] {
  const bar = grid.barBeats;
  if (source.length === 0 || line.length === 0) throw new Error('repair: a repeated line and its source need notes');
  const nearest = (n: MelodyNote, shift: number) => source.reduce((best, s) => (Math.abs(s.start + shift - n.start) < Math.abs(best.start + shift - n.start) - 1e-6 ? s : best));
  const off = (shift: number) => line.reduce((sum, n) => sum + Math.abs(nearest(n, shift).start + shift - n.start), 0);
  // Whole bars apart: the bar shift near the lines' first notes that lays the notes closest (a line with a pickup
  // starts in the bar before its own).
  const near = Math.round((line[0]!.start - source[0]!.start) / bar);
  const shift = [near - 1, near, near + 1].map((k) => k * bar).reduce((best, s) => (off(s) < off(best) - 1e-6 ? s : best), near * bar);
  return line.map((n) => nearest(n, shift).midi);
}
/** With phrasing: the widest step the precedents sing (an octave and a semitone); what a leap over a fourth costs, and
 *  its landing or the move after it by how rare the precedents make them; a line's last note of another kind than
 *  drawn. */
const PHRASED_WIDEST = 13;
const LEAP = 1;
const LEAP_HABIT = 2;
const ENDING_CHANGE = 2;
/** Schlager variety: what moving a line's top or bottom note inward costs on top of any change. */
const RANGE_KEPT = 1.5;
/** A jump is a move of this many semitones or more; going on the same way after one costs ONWARD (2026-12-09: 1, not 2:
 *  at 2 every genre carried on after a jump a third as often as its real songs, 48 songs per genre measured). */
const JUMP_BEATS_SEMITONES = 5;
const ONWARD = 1;

/** A pitch's kind on its chord as a line's last note: a chord note, `early` (it belongs to a chord that starts while it
 *  sounds or within a beat), otherwise `colour` (what follows a line's end is not known here, so `leaning` counts as
 *  colour). */
function endingKind(m: number, n: MelodyNote, chordAt: RepairInput['chordAt']): NoteKind {
  const shape = shapeOf(chordAt(n.start));
  const above = pc(m - shape.root);
  if (chordTones(chordAt(n.start)).has(pc(m))) return above === 0 ? 'root' : above === 3 || above === 4 ? 'third' : above >= 6 && above <= 8 ? 'fifth' : 'otherChord';
  for (let b = n.start + 0.5; b < n.start + Math.max(n.duration, 1); b += 0.5) if (chordTones(chordAt(b)).has(pc(m))) return 'early';
  return 'colour';
}
const shapes = new Map<string, ChordShape>();
function shapeOf(symbol: string): ChordShape {
  let s = shapes.get(symbol);
  if (!s) shapes.set(symbol, (s = parseChord(symbol)));
  return s;
}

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
  /** Songs with phrasing (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md): the precedents'
   *  habits in place of the fixed rules. */
  readonly phrasing?: RepairPhrasing;
  /** Schlager variety: a line's highest and lowest wanted notes cost more to move inward, so the repair moves inner notes
   *  before it narrows the line. */
  readonly keepRange?: boolean;
  /** Schlager variety: per line, whether its repeat (`repeats`) is the whole line, its ending too (a near repeat keeps
   *  its last OWN_ENDING notes its own). */
  readonly wholeRepeats?: readonly boolean[];
  /** A melody profile's jumps rule: the weight drawn for this melody (scales the costs of going on after a jump and of a
   *  big move between lines). */
  readonly jumpCare?: number;
}

export interface RepairPhrasing {
  /** The key's tonic (major; a minor key is read in its relative major). */
  readonly tonic: number;
  /** The kind each line should end on (drawn from the precedents' shares): the last line's, then by line. None: a
   *  style's own chorus, sung whole, keeps the endings it was written with. */
  readonly endings?: { readonly last: NoteKind; readonly lines: readonly NoteKind[] };
  /** By held note of the section (a beat or more, in order): whether it may sit off its chord, as a share of the
   *  precedents' held notes do. */
  readonly heldOff: readonly boolean[];
  /** Of the precedents' leaps (steps over a fourth): shares landing off the beat, turning back by step, jumping back. */
  readonly leaps: { readonly offBeat: number; readonly turnBack: number; readonly jumpBack: number };
}

const pc = (midi: number) => ((midi % 12) + 12) % 12;
const CHORD_ENDING: ReadonlySet<NoteKind> = new Set(['root', 'third', 'fifth', 'otherChord']);
const tones = new Map<string, ReadonlySet<number>>();
export function chordTones(symbol: string): ReadonlySet<number> {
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
function repairLine(grid: MelodyGrid, line: readonly MelodyNote[], wanted: readonly number[], sameWords: boolean, r: RepairInput, before: number | undefined, nextDuration: number | undefined, prevDuration: number | undefined, phrased?: { readonly ending: NoteKind | undefined; readonly heldOff: readonly boolean[] }): number[] | undefined {
  const choices = line.map((n, i) => {
    const chord = chordTones(r.chordAt(n.start));
    const out: number[] = [];
    // With phrasing, a held note drawn to sit off its chord, and a line's last note drawn to end off it, may take any
    // note of the key but one a semitone above a chord note (2026-12-10: Bright pop's real songs hold off the chord more
    // often, and drew an F held over C).
    const offChord = phrased && n.duration >= HELD_BEATS && (phrased.heldOff[i] || (i === line.length - 1 && phrased.ending !== undefined && !CHORD_ENDING.has(phrased.ending)));
    for (let m = Math.max(r.low, wanted[i]! - REACH); m <= Math.min(r.high, wanted[i]! + REACH); m++) {
      if (offChord && (chord.has(pc(m)) || (r.scale.has(pc(m)) && !chord.has(pc(m - 1))))) {
        out.push(m);
        continue;
      }
      // A line that comes back, and a whole hook, keep their notes over other chords, but for a held one a semitone
      // above a chord note.
      if ((sameWords || (r.hook && n.duration < LONG_BEATS && i < line.length - 1)) && m === wanted[i] && r.scale.has(pc(m)) && !chord.has(pc(m - 1))) out.push(m);
      else if (n.duration >= HELD_BEATS ? chord.has(pc(m)) : r.scale.has(pc(m)) || chord.has(pc(m))) out.push(m);
    }
    return out;
  });
  const strong = line.map((n, i) => heardStressIn(grid.timeSignature, grid.inBar(n.start), n.duration, line[i - 1]?.duration ?? prevDuration, line[i + 1]?.duration ?? nextDuration) !== '-');
  const ending = (i: number, m: number) => (phrased?.ending && i === line.length - 1 && endingKind(m, line[i]!, r.chordAt) !== (phrased.ending === 'leaning' ? 'colour' : phrased.ending) ? ENDING_CHANGE : 0);
  // A melody profile: a line's top and bottom notes moved inward cost RANGE_KEPT more.
  const top = Math.max(...wanted);
  const bottom = Math.min(...wanted);
  const inward = (i: number, m: number) => (r.keepRange === true && termOn('keepRange') && ((wanted[i] === top && m < top) || (wanted[i] === bottom && m > bottom)) ? RANGE_KEPT : 0);
  // Schlager variety: a line that starts a big move away from the last line's end costs a leap's price.
  const across = (i: number, m: number) => (r.keepRange === true && termOn('repairAcross') && i === 0 && before !== undefined && Math.abs(m - before) >= ACROSS_BIG ? (r.jumpCare ?? 1) * (LEAP + LEAP_HABIT) : 0);
  const price = (i: number, m: number) => (m === wanted[i] ? 0 : CHANGE + PER_SEMITONE * Math.abs(m - wanted[i]!)) + ending(i, m) + inward(i, m) + across(i, m);
  const habits = r.phrasing?.leaps;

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
        // Schlager variety: after a jump the bank repeats the note or turns back; going on the same way costs.
        const onward = r.keepRange === true && termOn('repairOnward') && a !== undefined && Math.abs(b - a) >= JUMP_BEATS_SEMITONES && step !== 0 && Math.sign(step) === Math.sign(b - a) ? (r.jumpCare ?? 1) * ONWARD : 0;
        if (habits) {
          // The precedents' habits: leaps are rare, and land and go on as often as theirs do.
          if (Math.abs(step) > PHRASED_WIDEST) continue;
          let habit = 0;
          if (Math.abs(step) > EASY) habit += LEAP + (strong[i] ? 0 : LEAP_HABIT * (1 - habits.offBeat));
          if (leapt !== 0) {
            const back = Math.sign(step) === -leapt;
            habit += LEAP_HABIT * (1 - (back && Math.abs(step) <= 2 ? habits.turnBack : back && Math.abs(step) > EASY ? habits.jumpBack : 1 - habits.turnBack - habits.jumpBack));
          }
          keep(next, { cost: p.cost + price(i, m) + habit + onward, pitches: [...p.pitches, m] });
          continue;
        }
        if (Math.abs(step) > WIDEST || (Math.abs(step) > EASY && !strong[i])) continue;
        if (leapt !== 0 && (Math.sign(step) !== -leapt || Math.abs(step) > 2)) continue;
        keep(next, { cost: p.cost + price(i, m) + onward, pitches: [...p.pitches, m] });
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
  return repairMelodyOn(COMMON_TIME_GRID, r);
}

/** repairMelody on the grid's bars, lines and strong beats. */
export function repairMelodyOn(grid: MelodyGrid, r: RepairInput): { readonly notes: MelodyNote[]; readonly repairedShare: number } | undefined {
  const lines = r.counts ? notesByCount(r.notes, r.counts) : notesByLineOn(grid, r.notes, r.bars);
  const done: MelodyNote[][] = [];
  const lastLine = lines.map((l) => l.length > 0).lastIndexOf(true);
  let held = 0;
  const draws: ({ readonly ending: NoteKind | undefined; readonly heldOff: readonly boolean[] } | undefined)[] = [];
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
      // The same words are sung to the same notes, syllable by syllable; another line's words to its tune, beat by beat.
      (same !== undefined ? fitToCount(source, line.length) : tuneOnBeatsOn(grid, source, line)).slice(0, same === undefined && r.wholeRepeats?.[i] !== true ? Math.max(0, line.length - OWN_ENDING) : line.length).forEach((m, k) => (wanted[k] = m));
    }
    const next = lines.slice(i + 1).find((l) => l.length > 0)?.[0];
    const ph = r.phrasing;
    // A line with the words of an earlier one takes that line's draws, so it is sung the same.
    const drawnBefore = same === undefined ? undefined : draws[same];
    const phrased = ph && (drawnBefore?.heldOff.length === line.length ? drawnBefore : {
      ending: ph.endings && (i === lastLine ? ph.endings.last : ph.endings.lines[i % ph.endings.lines.length]!),
      heldOff: line.map((n, k) => n.duration >= HELD_BEATS && k < line.length - 1 && ph.heldOff[held++ % ph.heldOff.length] === true),
    });
    draws[i] = phrased;
    const pitches = repairLine(grid, line, wanted, same !== undefined, r, last?.midi, next?.duration, last?.duration, phrased);
    if (!pitches) return undefined;
    changed += pitches.filter((m, k) => m !== wanted[k]).length;
    done.push(line.map((n, k) => ({ ...n, midi: pitches[k]! })));
    last = done.at(-1)!.at(-1);
  }
  return { notes: done.flat(), repairedShare: changed / r.notes.length };
}
