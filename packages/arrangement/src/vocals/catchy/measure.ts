// What a melody is like, in numbers: how busy it is, where its lines start, how much of it comes back, how it moves.
// Each genre's habits (habits.ts) are these numbers over the songs it learns from; a new melody is scored by how close
// it comes to them (cost.ts). Measured per lyric line (two bars), beats from the section's start, pitches Vocal-lane
// MIDI. docs/superpowers/specs/2026-12-04-catchier-melodies-design.md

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

export const LINE_BEATS = 8;
const EPS = 1e-6;
/** A pickup starts in the beat before its line and runs on with less than half a beat of rest (as lyric-lines.ts). */
const PICKUP_BEATS = 1;
const PICKUP_REST = 0.5;

const share = (count: number, of: number) => (of === 0 ? 0 : count / of);

/** The notes of each line, in order. */
export function notesByLine(notes: readonly MelodyNote[], bars: number): MelodyNote[][] {
  const lines: MelodyNote[][] = Array.from({ length: Math.ceil((bars * 4) / LINE_BEATS) }, () => []);
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const line = lines[Math.floor((n.start + EPS) / LINE_BEATS)];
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
  if (notes.length === 0) throw new Error('catchy: a melody without notes cannot be measured');
  const lines = notesByLine(notes, bars);
  const sung = lines.flatMap((l, i) => (l.length > 0 ? [{ notes: l, at: i * LINE_BEATS, before: lines[i - 1]?.at(-1) }] : []));

  let startOn = 0;
  let startBefore = 0;
  let rest = 0;
  const steps: number[] = [];
  for (const { notes: l, at, before } of sung) {
    const first = l[0]!;
    if (before && before.start >= at - PICKUP_BEATS - EPS && first.start - (before.start + before.duration) < PICKUP_REST) startBefore++;
    else if (first.start - at < EPS) startOn++;
    const last = l.at(-1)!;
    rest += Math.max(0, at + LINE_BEATS - (last.start + last.duration));
    for (let i = 1; i < l.length; i++) steps.push(Math.abs(l[i]!.midi - l[i - 1]!.midi));
  }

  const one = lines[0]!;
  const three = lines[2] ?? [];
  const onsets = (l: readonly MelodyNote[]) => new Set(l.map((n) => Math.round((n.start % LINE_BEATS) * 4)));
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
  const written = Array.from({ length: bars }, (_, bar) => ({
    notes: Object.fromEntries(notes.filter((n) => Math.floor((n.start + EPS) / 4) === bar).map((n) => [String(n.start - bar * 4), [{ type: 'vocalNote', duration: n.duration }]])),
  }));
  const lines = lyricLines(written).map((line) => {
    const at = Math.floor((line.at(-1)!.start + EPS) / LINE_BEATS) * LINE_BEATS;
    const marks = line.map((s) => ({ beat: s.start - at, mark: heardStress(s.beat, s.duration, s.prevInBar, s.nextInBar) }));
    return { number: at / LINE_BEATS, length: line.length, runUp: marks[0]!.beat < -EPS || marks[0]!.mark === '-', strong: new Set(marks.filter((m) => m.mark === '+').map((m) => Math.round(m.beat * 4))) };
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
  const lines = notesByLine(notes.filter((n) => n.start < 4 * LINE_BEATS - EPS), 8).map((line) => new Map(line.map((n) => [Math.round((n.start % LINE_BEATS) * 4), n.midi])));
  const same = (i: number, j: number) => {
    const [a, b] = [lines[i]!, lines[j]!];
    const places = new Set([...a.keys(), ...b.keys()]);
    return places.size > 0 && [...places].filter((x) => a.get(x) === b.get(x)).length / places.size >= SAME_LINE;
  };
  if (same(0, 1)) return same(0, 2) ? 'AAAB' : same(0, 3) ? 'AABA' : 'AABC';
  if (same(0, 2)) return same(1, 3) ? 'ABAB' : 'ABAC';
  return 'ABCD';
}

/** A bank entry's melody without its lead-in, and its length in bars. */
export function precedentNotes(p: Precedent): { readonly notes: MelodyNote[]; readonly bars: number } {
  const { start, end } = p.properties;
  const bars = end - start;
  const notes = Object.entries(p.melody)
    .map(([beat, [n]]) => ({ start: parseFloat(beat) - start * 4, duration: n!.duration, midi: n!.midi + LEGACY_INDEX_TO_MIDI }))
    .filter((n) => n.start >= 0 && n.start < bars * 4)
    .sort((x, y) => x.start - y.start);
  return { notes, bars };
}

/** Where a line's last note lands on the chord sounding under it (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md). */
export const ENDING_KINDS = ['root', 'third', 'fifth', 'otherChord', 'outside'] as const;
export type EndingKind = (typeof ENDING_KINDS)[number];
export const ENDING_DEGREES = ['1', '2', '3', '4', '5', '6', '7', 'chromatic'] as const;
export type EndingDegree = (typeof ENDING_DEGREES)[number];

const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** The note against its chord (root pitch class, intervals above it) and as a degree of its major key (tonic pitch
 *  class). A minor key is read in its relative major, as the melodies are made (A minor's tonic is degree 6). */
export function endingOf(midi: number, chord: { readonly root: number; readonly intervals: readonly number[] }, majorTonic: number): { kind: EndingKind; degree: EndingDegree } {
  const pc = (x: number) => ((x % 12) + 12) % 12;
  const above = pc(midi - chord.root);
  const inChord = above === 0 || chord.intervals.some((iv) => pc(iv) === above);
  const kind: EndingKind = above === 0 ? 'root' : !inChord ? 'outside' : above === 3 || above === 4 ? 'third' : above >= 6 && above <= 8 ? 'fifth' : 'otherChord';
  const step = MAJOR.indexOf(pc(midi - majorTonic));
  return { kind, degree: step < 0 ? 'chromatic' : ENDING_DEGREES[step]! };
}

/** A breath: a rest this long ends a phrase. */
const BREATH = 0.5;

/** Each sung line's ending (lines of LINE_BEATS): its last note before a breath, or, where the line has no breath, its
 *  longest note (the later of equals). A short note in the section's last beat is the next section's pickup, never an
 *  ending. Empty lines have none. */
export function lineEndings(notes: readonly MelodyNote[], bars: number): { readonly line: number; readonly note: MelodyNote }[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const breathes = (n: MelodyNote, i: number) => i === sorted.length - 1 || sorted[i + 1]!.start - (n.start + n.duration) >= BREATH;
  return notesByLine(sorted, bars).flatMap((line, k) => {
    if (line.length === 0) return [];
    // A short note in the section's last beat leads into the next section: a pickup, not an ending.
    const pickup = (n: MelodyNote) => n.start >= bars * 4 - 1 && n.duration <= 1;
    const ends = line.filter((n) => !pickup(n) && breathes(n, sorted.indexOf(n)));
    const note = ends.at(-1) ?? line.reduce((a, n) => (n.duration >= a.duration ? n : a));
    return [{ line: k, note }];
  });
}
