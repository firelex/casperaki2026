// Schlager feel (owner 2026-12-08: "Schlager needs to be uber catchy and we are not right now. It sounds like regular
// pop. We need to look a bit harder at our Schlager patterns."). Measured on the Schlager bank (mlDataRaw-schlager,
// 78 sections of 28 songs) against our Schlager songs after their words were written: the words' recut started lines on
// the downbeat (bank: 70% of lines start with a pickup), sang eighths and sixteenths where the bank sings quarters and
// dotted quarters, never held a note inside a line (bank: half its long notes), seldom repeated a bar's rhythm, and the
// tunes put fewer chord notes on beats 1 and 3 and moved in thirds more than in steps. Each habit here is a chance or a
// cost drawn toward the bank's own numbers, never a rule (owner: lessons are nudges).
//
// Only fresh songs of Schlager (and genres made from it) carry the mark; every other song regenerates as it was made.

import { baseGenre } from '@casperaki/song-schema';
import type { Rng } from '@casperaki/music-theory';

import type { GeneratorContext } from '../../context.js';
import { loadPrecedentBank, type Precedent } from '../precedents.js';
import { LEGACY_INDEX_TO_MIDI } from '../range.js';
import { hasPhrasing } from './params.js';
import { chordTones } from './repair.js';
import { loadStyleHooks } from './hooks.js';
import type { MelodyNote } from './measure.js';

export const SCHLAGER_FEEL_PARAM = 'schlagerFeel';

/** Whether a fresh song of this genre gets the Schlager feel. */
export const schlagerFeelFor = (genre: string): boolean => baseGenre(genre) === 'schlager';

export const hasSchlagerFeel = (ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): boolean => hasPhrasing(ctx) && ctx.params.params?.[SCHLAGER_FEEL_PARAM] === true;

const BANK = 'schlager';
const EPS = 1e-6;
const LINE_BEATS = 8;
/** A pickup starts at most a beat before its line. */
const PICKUP_BEATS = 1;
/** Bar rhythms the bank sings at least this often are its cells (the recut takes their notes as nearly free). */
const CELL_MIN_COUNT = 10;
/** A note at least this long is held (beats). */
const HELD_BEATS = 1.5;
/** From this rest a note ends its phrase (beats). */
const BREATH = 0.5;

interface Stat {
  readonly mean: number;
  readonly sd: number;
}

export interface SchlagerHabits {
  /** Share of lines (after a section's first) that start with a pickup, up to a beat before their bar line. */
  readonly pickups: number;
  /** Of the notes held 1.5 beats or more, the share sung on into the next note of their line. */
  readonly midHolds: number;
  /** "<step in its bar>:<length>" (sixteenths) of the notes of the bank's common bar rhythms. */
  readonly cellNotes: ReadonlySet<string>;
  /** Share of the bank's bars that have each rhythm ("0:1 1:0.5 ..."). */
  readonly cellShare: ReadonlyMap<string, number>;
  /** Per section: notes on beats 1 and 3 that belong to their chord. */
  readonly strongChordTone: Stat;
  /** Per section: moves inside phrases of one or two semitones, and of three or four. */
  readonly step: Stat;
  readonly third: Stat;
  /** Per section: share of lines 3 and 4 sung to the rhythm of lines 1 and 2 (their onsets, 70% alike). */
  readonly echo: number;
}

/** A precedent's notes with its lead-in (beats from its first full bar; a lead-in note is negative). */
function notesWithLeadIn(p: Precedent): MelodyNote[] {
  const from = p.properties.start * 4;
  return Object.entries(p.melody)
    .map(([beat, [n]]) => ({ start: Number.parseFloat(beat) - from, duration: n!.duration, midi: n!.midi + LEGACY_INDEX_TO_MIDI }))
    .filter((n) => n.start >= -PICKUP_BEATS - EPS && n.start < (p.properties.end - p.properties.start) * 4)
    .sort((a, b) => a.start - b.start);
}

function chordAtOf(p: Precedent): (beat: number) => string | undefined {
  const from = p.properties.start * 4;
  return (beat) => p.chords[`${(Math.floor(beat + EPS) + from).toFixed(1)}`]?.chord;
}

/** A bar's rhythm, as cellShare keys it. */
export const barCell = (notes: readonly { readonly start: number; readonly duration: number }[], bar: number): string =>
  notes
    .filter((n) => n.start >= bar * 4 - EPS && n.start < bar * 4 + 4 - EPS)
    .map((n) => `${+(n.start - bar * 4).toFixed(3)}:${+n.duration.toFixed(3)}`)
    .join(' ');

const meanSd = (xs: readonly number[]): Stat => {
  const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
  return { mean, sd: Math.max(0.05, Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length)) };
};

/** Moves inside phrases (to a note starting less than a breath after the last ends), in semitones. */
function moves(notes: readonly MelodyNote[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < notes.length; i++) if (notes[i]!.start - (notes[i - 1]!.start + notes[i - 1]!.duration) < BREATH) out.push(Math.abs(notes[i]!.midi - notes[i - 1]!.midi));
  return out;
}

/** The pitch measures the cost compares with the bank. */
export function schlagerPitchMeasures(notes: readonly MelodyNote[], chordAt: (beat: number) => string | undefined): { strongChordTone?: number; step?: number; third?: number } {
  const strong = notes.filter((n) => n.start >= 0 && Math.abs(n.start % 2) < EPS);
  const judged = strong.flatMap((n) => {
    const chord = chordAt(n.start);
    return chord ? [chordTones(chord).has(((n.midi % 12) + 12) % 12)] : [];
  });
  const m = moves(notes);
  return {
    ...(judged.length ? { strongChordTone: judged.filter(Boolean).length / judged.length } : {}),
    ...(m.length ? { step: m.filter((x) => x === 1 || x === 2).length / m.length, third: m.filter((x) => x === 3 || x === 4).length / m.length } : {}),
  };
}

/** Whether two lines' onsets (sixteenths from their bar line) are alike: 70% of the places either has a note. */
const alike = (a: ReadonlySet<number>, b: ReadonlySet<number>) => {
  const all = new Set([...a, ...b]);
  return all.size > 0 && [...a].filter((x) => b.has(x)).length / all.size >= 0.7;
};
const onsets = (notes: readonly MelodyNote[], line: number) =>
  new Set(notes.filter((n) => n.start >= line * LINE_BEATS - EPS && n.start < (line + 1) * LINE_BEATS - EPS).map((n) => Math.round((n.start - line * LINE_BEATS) * 4)));

let cached: SchlagerHabits | undefined;

/** The Schlager bank's habits (measured once). */
export function schlagerHabits(): SchlagerHabits {
  if (cached) return cached;
  const bank = loadPrecedentBank(BANK);
  let lines = 0;
  let pickups = 0;
  let held = 0;
  let heldOn = 0;
  let echoes = 0;
  let echoLines = 0;
  const cells = new Map<string, number>();
  let bars = 0;
  const strong: number[] = [];
  const step: number[] = [];
  const third: number[] = [];
  for (const p of bank) {
    const notes = notesWithLeadIn(p);
    const length = p.properties.end - p.properties.start;
    // Lines after the first: a pickup when its first note starts within a beat before the bar line.
    for (let line = 1; line * 2 < length; line++) {
      const at = line * LINE_BEATS;
      const first = notes.find((n) => n.start >= at - PICKUP_BEATS - EPS);
      if (!first || first.start >= at + LINE_BEATS - EPS) continue;
      lines++;
      if (first.start < at - EPS) pickups++;
    }
    const own = notes.filter((n) => n.start >= 0);
    own.forEach((n, i) => {
      if (n.duration < HELD_BEATS - EPS) return;
      const next = own[i + 1];
      held++;
      if (next && Math.floor((next.start + PICKUP_BEATS) / LINE_BEATS) === Math.floor((n.start + PICKUP_BEATS) / LINE_BEATS) && next.start - (n.start + n.duration) < BREATH) heldOn++;
    });
    for (let b = 0; b < length; b++) {
      const cell = barCell(own, b);
      if (!cell) continue;
      bars++;
      cells.set(cell, (cells.get(cell) ?? 0) + 1);
    }
    if (length >= 8) {
      for (const k of [2, 3]) {
        echoLines++;
        if (alike(onsets(own, k), onsets(own, k - 2))) echoes++;
      }
    }
    const m = schlagerPitchMeasures(own, chordAtOf(p));
    if (m.strongChordTone !== undefined) strong.push(m.strongChordTone);
    if (m.step !== undefined) step.push(m.step);
    if (m.third !== undefined) third.push(m.third);
  }
  const cellNotes = new Set<string>();
  for (const [cell, n] of cells) {
    if (n < CELL_MIN_COUNT) continue;
    for (const note of cell.split(' ')) {
      const [s, d] = note.split(':').map(Number) as [number, number];
      cellNotes.add(`${Math.round(s * 4)}:${Math.round(d * 4)}`);
    }
  }
  cached = {
    pickups: pickups / lines,
    midHolds: heldOn / held,
    cellNotes,
    cellShare: new Map([...cells].map(([c, n]) => [c, n / bars])),
    strongChordTone: meanSd(strong),
    step: meanSd(step),
    third: meanSd(third),
    echo: echoes / echoLines,
  };
  return cached;
}

/** The bar rhythm our own Schlager melodies (style hooks) sing far more often than the bank: its share there, and the
 *  bank's. Undefined when none stands out (none at least OVERUSED_SHARE and OVERUSED_RATIO times the bank's). */
const OVERUSED_SHARE = 0.1;
const OVERUSED_RATIO = 3;
let overused: { readonly cell: string; readonly bank: number } | null | undefined;
export function overusedCell(): { readonly cell: string; readonly bank: number } | undefined {
  if (overused === undefined) {
    const own = new Map<string, number>();
    let bars = 0;
    for (const p of loadStyleHooks('schlager')) {
      const notes = notesWithLeadIn(p).filter((n) => n.start >= 0);
      for (let b = 0; b < p.properties.end - p.properties.start; b++) {
        const cell = barCell(notes, b);
        if (!cell) continue;
        bars++;
        own.set(cell, (own.get(cell) ?? 0) + 1);
      }
    }
    const bank = schlagerHabits().cellShare;
    let worst: { cell: string; bank: number; ratio: number } | undefined;
    for (const [cell, n] of own) {
      const share = n / bars;
      const theirs = bank.get(cell) ?? 0;
      const ratio = share / Math.max(theirs, 1 / bars);
      if (share >= OVERUSED_SHARE && ratio >= OVERUSED_RATIO && (!worst || ratio > worst.ratio)) worst = { cell, bank: theirs, ratio };
    }
    overused = worst ? { cell: worst.cell, bank: worst.bank } : null;
  }
  return overused ?? undefined;
}

/** What the recut asks of a Schlager song's lines, drawn per line at the bank's shares. */
export interface SchlagerRecut {
  /** By line (cycled): whether the line wants a pickup (an unstressed first syllable on or after the downbeat costs). */
  readonly pickups: readonly boolean[];
  /** By line (cycled): whether a stressed word's last syllable may be held 1.5 beats inside a sub-phrase. */
  readonly midHolds: readonly boolean[];
  /** The bank's common bar rhythms' notes ("<step in bar>:<length>", sixteenths), nearly free in the search. */
  readonly cellNotes: ReadonlySet<string>;
  /** Schlager variety: per line, the earlier line whose rhythm it is sung to (its line form), if any. */
  readonly echoFrom?: readonly (number | undefined)[];
}

/** `cellNotes`: the song's own bar rhythms (Schlager variety, schlager-variety.ts songCells); without, the bank's common
 *  ones. */
export function drawSchlagerRecut(lines: number, rng: Rng, cellNotes?: ReadonlySet<string>): SchlagerRecut {
  const h = schlagerHabits();
  return {
    pickups: Array.from({ length: lines }, () => rng.next() < h.pickups),
    midHolds: Array.from({ length: lines }, () => rng.next() < h.midHolds),
    cellNotes: cellNotes ?? h.cellNotes,
  };
}

/** Whether a section's lines 3 and 4 are sung to the rhythm of lines 1 and 2: drawn at the bank's share. */
export const drawSchlagerEcho = (rng: Rng): boolean => rng.next() < schlagerHabits().echo;

/** What a melody costs per share it falls short of the bank's chord notes on beats 1 and 3 or its steps, or goes over its
 *  thirds (the bank's spread is wide, so a cost by its spread hardly moved the tunes). */
const PITCH_WEIGHT = 40;
/** What a melody costs per share of its bars sung to the overused rhythm beyond the bank's share. */
const OVERUSED_COST = 10;

/** How far a melody is from the bank: chord notes on beats 1 and 3, steps and thirds, and the overused bar rhythm. */
export function schlagerCost(notes: readonly MelodyNote[], bars: number, chordAt: (beat: number) => string): number {
  const h = schlagerHabits();
  const m = schlagerPitchMeasures(notes, chordAt);
  let cost = 0;
  if (m.strongChordTone !== undefined) cost += PITCH_WEIGHT * Math.max(0, h.strongChordTone.mean - m.strongChordTone);
  if (m.step !== undefined) cost += PITCH_WEIGHT * Math.max(0, h.step.mean - m.step);
  if (m.third !== undefined) cost += PITCH_WEIGHT * Math.max(0, m.third - h.third.mean);
  const worn = overusedCell();
  if (worn) {
    const share = Array.from({ length: bars }, (_, b) => barCell(notes, b)).filter((c) => c === worn.cell).length / bars;
    cost += OVERUSED_COST * Math.max(0, share - worn.bank);
  }
  return cost;
}
