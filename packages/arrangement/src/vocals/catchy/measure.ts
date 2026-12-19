// What a melody is like, in numbers: how busy it is, where its lines start, how much of it comes back, how it moves.
// Each genre's habits (habits.ts) are these numbers over the songs it learns from; a new melody is scored by how close
// it comes to them (cost.ts). Measured per lyric line (two bars), beats from the section's start, pitches Vocal-lane
// MIDI. docs/superpowers/specs/2026-12-04-catchier-melodies-design.md

import { beatsPerBar, beatsPerPulse, beatStrength, FOUR_FOUR, lineBeats, splitBeat, type TimeSignature } from '@casperaki/song-schema';

import { LEGACY_INDEX_TO_MIDI } from '../range.js';
import { lyricLines } from '../lyric-lines.js';
import type { Precedent } from '../precedents.js';
import { heardStress } from '../stress.js';

export interface MelodyNote {
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

export const PITCH_MEASURES = ['pitchRepeat', 'step', 'sameNote', 'range', 'favourite'] as const;
export const RHYTHM_MEASURES = ['notesPerBar', 'offbeat', 'startOn', 'startAfter', 'startBefore', 'rhythmRepeat', 'lineRest'] as const;
export type Measure = (typeof PITCH_MEASURES)[number] | (typeof RHYTHM_MEASURES)[number];

const EPS = 1e-6;
/** Sixteenths in a beat: the grid places in a line are counted in. */
const SIXTEENTHS_A_BEAT = 4;
/** How far before its section a section's pickup may start (song-schema's pickup.ts). */
const PICKUP_MAX_BEATS = 4;
/** A pickup starts in the beat before its line and runs on with less than half a beat of rest (as lyric-lines.ts). */
const PICKUP_BEATS = 1;
const PICKUP_REST = 0.5;

const share = (count: number, of: number) => (of === 0 ? 0 : count / of);

/** The bars and lines a melody is measured on (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md):
 *  beats a bar, beats a lyric line, beats a chord (a bar keeps one chord a pulse), and its strong beats (a beat counted
 *  from the section's start). */
export interface MelodyGrid {
  readonly timeSignature: TimeSignature;
  readonly barBeats: number;
  readonly lineBeats: number;
  readonly chordBeats: number;
  readonly strong: (beat: number) => boolean;
  /** A beat counted from the section's start as a beat in its bar (common time: the beat modulo four, as every common-time caller
   *  always took it, a pickup's beat staying negative). */
  readonly inBar: (beat: number) => number;
}

/** Common time's grid: bars of four beats, two-bar lines, a chord a beat, strong on beats 1 and 3. The grid of every
 *  measure here before three-four and six-eight, and of the functions without a grid argument (each named for common time on purpose). */
export const COMMON_TIME_GRID: MelodyGrid = {
  timeSignature: FOUR_FOUR,
  barBeats: beatsPerBar(FOUR_FOUR),
  lineBeats: lineBeats(FOUR_FOUR),
  chordBeats: beatsPerPulse(FOUR_FOUR),
  strong: (beat) => Math.abs(beat % 2) < EPS,
  inBar: (beat) => beat % beatsPerBar(FOUR_FOUR),
};

/** The grid of a three-four or six-eight melody with lines of `lineBars` bars (its profile's measured line): strong on the strong
 *  and medium beats of the metre (beatStrength: three-four on 1, six-eight on eighths 1 and 4). */
export function metreGrid(ts: TimeSignature, lineBars: number): MelodyGrid {
  if (ts === FOUR_FOUR) throw new Error(`metreGrid: ${ts} has the common-time grid (COMMON_TIME_GRID), not a metre grid`);
  if (!Number.isInteger(lineBars) || lineBars < 1) throw new Error(`metreGrid: a line of ${lineBars} bars is not a whole number of bars`);
  return {
    timeSignature: ts,
    barBeats: beatsPerBar(ts),
    lineBeats: lineBars * beatsPerBar(ts),
    chordBeats: beatsPerPulse(ts),
    strong: (beat) => beatStrength(ts, splitBeat(ts, beat).beat) !== 'weak',
    inBar: (beat) => splitBeat(ts, beat).beat,
  };
}

/** The notes of each line, in order (a section's pickup, before its first bar, with its first line), in common time. */
export function notesByLine(notes: readonly MelodyNote[], bars: number): MelodyNote[][] {
  return notesByLineOn(COMMON_TIME_GRID, notes, bars);
}

/** The notes of each line of the grid, in order (a section's pickup, before its first bar, with its first line). */
export function notesByLineOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): MelodyNote[][] {
  const lines: MelodyNote[][] = Array.from({ length: Math.ceil((bars * grid.barBeats) / grid.lineBeats) }, () => []);
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const line = lines[n.start < 0 && n.start >= -PICKUP_MAX_BEATS ? 0 : Math.floor((n.start + EPS) / grid.lineBeats)];
    if (!line) throw new Error(`catchy: a note at beat ${n.start} lies outside the ${bars}-bar melody`);
    line.push(n);
  }
  return lines;
}

/** The notes of each line when the lines' note counts are known (a line's pickup, sung before its two bars, is its own). */
export function notesByCount<T extends { readonly start: number }>(notes: readonly T[], counts: readonly number[]): T[][] {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  if (counts.reduce((a, n) => a + n, 0) !== sorted.length) throw new Error(`catchy: ${sorted.length} notes for lines of ${counts.join('/')}`);
  let at = 0;
  return counts.map((n) => sorted.slice(at, (at += n)));
}

export function measureMelody(notes: readonly MelodyNote[], bars: number): Record<Measure, number> {
  return measureMelodyOn(COMMON_TIME_GRID, notes, bars);
}

/** The measures of a melody on the grid's bars and lines. */
export function measureMelodyOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): Record<Measure, number> {
  if (notes.length === 0) throw new Error('catchy: a melody without notes cannot be measured');
  const span = grid.lineBeats;
  const lines = notesByLineOn(grid, notes, bars);
  const sung = lines.flatMap((l, i) => (l.length > 0 ? [{ notes: l, at: i * span, before: lines[i - 1]?.at(-1) }] : []));

  let startOn = 0;
  let startBefore = 0;
  let rest = 0;
  const steps: number[] = [];
  for (const { notes: l, at, before } of sung) {
    const first = l[0]!;
    if (before && before.start >= at - PICKUP_BEATS - EPS && first.start - (before.start + before.duration) < PICKUP_REST) startBefore++;
    else if (first.start - at < EPS) startOn++;
    const last = l.at(-1)!;
    rest += Math.max(0, at + span - (last.start + last.duration));
    for (let i = 1; i < l.length; i++) steps.push(Math.abs(l[i]!.midi - l[i - 1]!.midi));
  }

  const one = lines[0]!;
  const three = lines[2] ?? [];
  // places in sixteenths (4 a beat) inside the line
  const onsets = (l: readonly MelodyNote[]) => new Set(l.map((n) => Math.round((n.start % span) * SIXTEENTHS_A_BEAT)));
  const a = onsets(one);
  const b = onsets(three);
  const shared = [...a].filter((x) => b.has(x)).length;
  const pitches = notes.map((n) => n.midi);
  return {
    pitchRepeat: share(one.filter((n, i) => three[i]?.midi === n.midi).length, Math.max(one.length, three.length)),
    step: share(steps.filter((s) => s === 1 || s === 2).length, steps.length),
    sameNote: share(steps.filter((s) => s === 0).length, steps.length),
    range: Math.max(...pitches) - Math.min(...pitches),
    /** How much of the melody is its most sung note. */
    favourite: share(Math.max(...pitches.map((p) => pitches.filter((x) => x === p).length)), pitches.length),
    notesPerBar: notes.length / bars,
    offbeat: share(notes.filter((n) => Math.abs(n.start - Math.round(n.start)) > EPS).length, notes.length),
    startOn: startOn / sung.length,
    startAfter: (sung.length - startOn - startBefore) / sung.length,
    startBefore: startBefore / sung.length,
    rhythmRepeat: share(shared, new Set([...a, ...b]).size),
    lineRest: rest / sung.length,
  };
}

/** How a melody's lines carry the words' stresses. */
export interface StressMeasures {
  /** Syllables (notes) per line. */
  readonly syllables: number;
  /** Share of the lines that start with an unstressed syllable or a run-up before their first bar. */
  readonly runUp: number;
  /** How far neighbouring lines (1 and 2, 3 and 4) are stressed on the same beats: 0 to 1. */
  readonly neighbours: number;
}

export function measureStress(notes: readonly MelodyNote[], bars: number): StressMeasures {
  const span = COMMON_TIME_GRID.lineBeats;
  const per = COMMON_TIME_GRID.barBeats;
  const written = Array.from({ length: bars }, (_, bar) => ({
    notes: Object.fromEntries(notes.filter((n) => Math.floor((n.start + EPS) / per) === bar).map((n) => [String(n.start - bar * per), [{ type: 'vocalNote', duration: n.duration }]])),
  }));
  // common time only: the habits' stress measures are taken on the common-time banks (habits.ts)
  const lines = lyricLines(written, FOUR_FOUR).map((line) => {
    const at = Math.floor((line.at(-1)!.start + EPS) / span) * span;
    const marks = line.map((s) => ({ beat: s.start - at, mark: heardStress(s.beat, s.duration, s.prevInBar, s.nextInBar) }));
    return { number: at / span, length: line.length, runUp: marks[0]!.beat < -EPS || marks[0]!.mark === '-', strong: new Set(marks.filter((m) => m.mark === '+').map((m) => Math.round(m.beat * SIXTEENTHS_A_BEAT))) };
  });
  if (lines.length === 0) throw new Error('catchy: a melody without notes cannot be measured');
  const pairs = lines.flatMap((a) => {
    const b = a.number % 2 === 0 ? lines.find((l) => l.number === a.number + 1) : undefined;
    return b && a.strong.size + b.strong.size > 0 ? [[...a.strong].filter((x) => b.strong.has(x)).length / new Set([...a.strong, ...b.strong]).size] : [];
  });
  return {
    syllables: lines.reduce((n, l) => n + l.length, 0) / lines.length,
    runUp: share(lines.filter((l) => l.runUp).length, lines.length),
    neighbours: share(pairs.reduce((n, x) => n + x, 0), pairs.length),
  };
}

/** How the first four lines of a melody come back: the same letter is the same tune. */
export const LINE_FORMS = ['AAAB', 'AABA', 'ABAB', 'ABAC', 'AABC', 'ABCD'] as const;
export type LineForm = (typeof LINE_FORMS)[number];
/** From this share of the places where either line has a note on, two lines are the same tune. */
const SAME_LINE = 0.6;

export function lineForm(notes: readonly MelodyNote[]): LineForm {
  return lineFormOn(COMMON_TIME_GRID, notes);
}

/** lineForm on the grid's lines (the first four of them). */
export function lineFormOn(grid: MelodyGrid, notes: readonly MelodyNote[]): LineForm {
  const span = grid.lineBeats;
  const lines = notesByLineOn(grid, notes.filter((n) => n.start < 4 * span - EPS), (4 * span) / grid.barBeats).map((line) => new Map(line.map((n) => [Math.round((n.start % span) * SIXTEENTHS_A_BEAT), n.midi])));
  const same = (i: number, j: number) => {
    const [a, b] = [lines[i]!, lines[j]!];
    const places = new Set([...a.keys(), ...b.keys()]);
    return places.size > 0 && [...places].filter((x) => a.get(x) === b.get(x)).length / places.size >= SAME_LINE;
  };
  if (same(0, 1)) return same(0, 2) ? 'AAAB' : same(0, 3) ? 'AABA' : 'AABC';
  if (same(0, 2)) return same(1, 3) ? 'ABAB' : 'ABAC';
  return 'ABCD';
}

/** A common-time bank entry's melody without its lead-in, and its length in bars. */
export function precedentNotes(p: Precedent): { readonly notes: MelodyNote[]; readonly bars: number } {
  return precedentNotesOn(COMMON_TIME_GRID, p);
}

/** A bank entry's melody without its lead-in, and its length in bars of the grid. */
export function precedentNotesOn(grid: MelodyGrid, p: Precedent): { readonly notes: MelodyNote[]; readonly bars: number } {
  const { start, end } = p.properties;
  const bars = end - start;
  const notes = Object.entries(p.melody)
    .map(([beat, [n]]) => ({ start: parseFloat(beat) - start * grid.barBeats, duration: n!.duration, midi: n!.midi + LEGACY_INDEX_TO_MIDI }))
    .filter((n) => n.start >= 0 && n.start < bars * grid.barBeats)
    .sort((x, y) => x.start - y.start);
  return { notes, bars };
}

/** How a note sits on its chord (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md). Off the
 *  chord, as the precedents do it: `early`, it belongs to a chord that starts while it sounds or within a beat of its
 *  start; `leaning`, the next note of its phrase steps (1-2 semitones) to a note of its own chord; `colour`, neither. */
export const NOTE_KINDS = ['root', 'third', 'fifth', 'otherChord', 'colour', 'leaning', 'early'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const CHORD_KINDS = ['root', 'third', 'fifth', 'otherChord'] as const satisfies readonly NoteKind[];
export const ENDING_DEGREES = ['1', '2', '3', '4', '5', '6', '7', 'chromatic'] as const;
export type EndingDegree = (typeof ENDING_DEGREES)[number];

export interface ChordShape {
  readonly root: number;
  readonly intervals: readonly number[];
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const pcOf = (x: number) => ((x % 12) + 12) % 12;
const inChord = (midi: number, c: ChordShape) => {
  const above = pcOf(midi - c.root);
  return above === 0 || c.intervals.some((iv) => pcOf(iv) === above);
};
/** A breath: a rest this long ends a phrase. */
export const BREATH = 0.5;

/** The kind of `notes[i]` (sorted by start) against the chords (`chordAt(beat)`), and its degree in its major key
 *  (tonic pitch class; a minor key is read in its relative major, as the melodies are made: A minor's tonic is 6). */
export function noteKind(notes: readonly MelodyNote[], i: number, chordAt: (beat: number) => ChordShape, majorTonic: number): { kind: NoteKind; degree: EndingDegree } {
  const n = notes[i]!;
  const step = MAJOR.indexOf(pcOf(n.midi - majorTonic));
  const degree: EndingDegree = step < 0 ? 'chromatic' : ENDING_DEGREES[step]!;
  const chord = chordAt(n.start);
  const above = pcOf(n.midi - chord.root);
  if (inChord(n.midi, chord)) return { kind: above === 0 ? 'root' : above === 3 || above === 4 ? 'third' : above >= 6 && above <= 8 ? 'fifth' : 'otherChord', degree };
  for (let b = n.start + 0.5; b < n.start + Math.max(n.duration, 1); b += 0.5) if (inChord(n.midi, chordAt(b))) return { kind: 'early', degree };
  const next = notes[i + 1];
  if (next && next.start - (n.start + n.duration) < BREATH && Math.abs(next.midi - n.midi) <= 2 && next.midi !== n.midi && inChord(next.midi, chordAt(next.start))) return { kind: 'leaning', degree };
  return { kind: 'colour', degree };
}

/** How a melody moves inside its phrases: the size of each step (semitones, 13 = 13 or more), and of its leaps (steps
 *  over a fourth) how many land off the beat, turn back by step, or jump straight back over a fourth. */
export function pitchMoves(notes: readonly MelodyNote[]): { steps: number[]; leaps: number; offBeat: number; turnBack: number; jumpBack: number } {
  const ns = [...notes].sort((a, b) => a.start - b.start);
  const out = { steps: Array.from({ length: 14 }, () => 0), leaps: 0, offBeat: 0, turnBack: 0, jumpBack: 0 };
  const joined = (k: number) => ns[k + 1]!.start - (ns[k]!.start + ns[k]!.duration) < BREATH;
  for (let k = 0; k + 1 < ns.length; k++) {
    if (!joined(k)) continue;
    const d = ns[k + 1]!.midi - ns[k]!.midi;
    out.steps[Math.min(13, Math.abs(d))]!++;
    if (Math.abs(d) <= 5) continue;
    out.leaps++;
    if (ns[k + 1]!.start % 1 !== 0) out.offBeat++;
    if (k + 2 < ns.length && joined(k + 1)) {
      const e = ns[k + 2]!.midi - ns[k + 1]!.midi;
      if (Math.sign(e) === -Math.sign(d) && Math.abs(e) <= 2) out.turnBack++;
      if (Math.sign(e) === -Math.sign(d) && Math.abs(e) > 5) out.jumpBack++;
    }
  }
  return out;
}

/** The rhythm habits the precedents are measured by (owner 2026-12-05: "it often leads to just a series of eighth
 *  notes"): shares of all notes, but eighthRuns (lines with four or more eighths in a row) and lengthsPerLine. */
export const RHYTHM_HABITS = ['notesPerBar', 'eighths', 'eighthRuns', 'dotted', 'held', 'sixteenths', 'lengthsPerLine', 'offBeatHeld'] as const;
export type RhythmHabit = (typeof RHYTHM_HABITS)[number];

export function measureRhythm(notes: readonly MelodyNote[], bars: number): Record<RhythmHabit, number> {
  return measureRhythmOn(COMMON_TIME_GRID, notes, bars);
}

/** measureRhythm on the grid's lines. */
export function measureRhythmOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): Record<RhythmHabit, number> {
  const ns = [...notes].sort((a, b) => a.start - b.start);
  const share = (f: (n: MelodyNote) => boolean) => (ns.length === 0 ? 0 : ns.filter(f).length / ns.length);
  const lines = notesByLineOn(grid, ns, bars).filter((l) => l.length >= 2);
  const runs = lines.filter((l) => {
    let run = 1;
    for (let k = 1; k < l.length; k++) {
      run = l[k]!.duration === 0.5 && l[k - 1]!.duration === 0.5 && l[k]!.start === l[k - 1]!.start + 0.5 ? run + 1 : 1;
      if (run >= 4) return true;
    }
    return false;
  }).length;
  return {
    notesPerBar: ns.length / bars,
    eighths: share((n) => n.duration === 0.5),
    eighthRuns: lines.length === 0 ? 0 : runs / lines.length,
    dotted: share((n) => n.duration === 0.75 || n.duration === 1.5 || n.duration === 3),
    held: share((n) => n.duration >= 1.5),
    sixteenths: share((n) => n.duration <= 0.25),
    lengthsPerLine: lines.length === 0 ? 0 : lines.reduce((a, l) => a + new Set(l.map((n) => n.duration)).size, 0) / lines.length,
    offBeatHeld: share((n) => n.start % 1 !== 0 && n.duration >= 1),
  };
}


/** Each sung line's ending in common time (lineEndingsOn on the common-time grid). */
export function lineEndings(notes: readonly MelodyNote[], bars: number): { readonly line: number; readonly note: MelodyNote; readonly index: number }[] {
  return lineEndingsOn(COMMON_TIME_GRID, notes, bars);
}

/** Each sung line's ending (lines of the grid): its last note before a breath, or, where the line has no breath, its
 *  longest note (the later of equals). A short note in the section's last beat is the next section's pickup, never an
 *  ending. Empty lines have none. `index`: the note's place among the notes sorted by start. */
export function lineEndingsOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): { readonly line: number; readonly note: MelodyNote; readonly index: number }[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const breathes = (n: MelodyNote, i: number) => i === sorted.length - 1 || sorted[i + 1]!.start - (n.start + n.duration) >= BREATH;
  return notesByLineOn(grid, sorted, bars).flatMap((line, k) => {
    if (line.length === 0) return [];
    // A short note in the section's last beat leads into the next section: a pickup, not an ending.
    const pickup = (n: MelodyNote) => n.start >= bars * grid.barBeats - 1 && n.duration <= 1;
    const ends = line.filter((n) => !pickup(n) && breathes(n, sorted.indexOf(n)));
    const note = ends.at(-1) ?? line.reduce((a, n) => (n.duration >= a.duration ? n : a));
    return [{ line: k, note, index: sorted.indexOf(note) }];
  });
}
