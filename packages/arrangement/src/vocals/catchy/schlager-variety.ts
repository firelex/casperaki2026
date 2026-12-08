// Schlager variety (owner 2026-12-08: "Look at our Schlager precedent library. Clearly each song sounds different - what
// do they do that allows them to keep variety that we don't?"; "For Schlager we have a very clear audible goal. Either
// it will sound like Schlager or not."). Measured on the Schlager bank (78 sections of 28 songs) against 48 of our
// fresh Schlager songs: our tunes came 70% from our own 10 Schlager verse hooks (the bank 2%, never picked), every verse
// lay between G3 and G4 a fixed 3 to 5 semitones under its chorus (the bank: anything from 5 below to 12 above), they
// leapt less (largest leap 5.5 against 7), reused their own motifs less (0.13 against 0.21), ended lines on the
// key's 1 and 5 more (44% against 30%), and shared their bar rhythms between songs 2 to 4 times as often. The bank's
// lesson: each song repeats its own few ideas, and the songs differ from each other. Each habit here is drawn per song
// or per section at the bank's own rates, never a rule (owner: lessons are nudges).
//
// Only fresh songs of Schlager (and genres made from it) carry the mark, with the Schlager feel; every other song
// regenerates as it was made.

import { createRng, type Rng } from '@casperaki/music-theory';

import type { GeneratorContext } from '../../context.js';
import { loadPrecedentBank, TYPE_TO_SEGMENT, type Precedent } from '../precedents.js';
import { notesByLine, precedentNotes, type MelodyNote } from './measure.js';
import { loadPhrasing } from './phrasing-habits.js';
import { barCell, hasSchlagerFeel } from './schlager-feel.js';
import type { SungType } from './habits.js';

export const SCHLAGER_VARIETY_PARAM = 'schlagerVariety';

export const hasSchlagerVariety = (ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): boolean => hasSchlagerFeel(ctx) && ctx.params.params?.[SCHLAGER_VARIETY_PARAM] === true;

const BANK = 'schlager';
const EPS = 1e-6;
/** From this rest a note ends its phrase (beats). */
const BREATH = 0.5;

/** The bank's sections of a section type. */
export function bankSections(type: SungType): readonly Precedent[] {
  return loadPrecedentBank(BANK).filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === type);
}

// ---- 1. the shape pool ----

/** Of the shapes a Schlager verse (or pre-chorus, bridge) tries, the share drawn from the bank. */
export const BANK_SHAPE_SHARE = 0.45;
/** Of the choruses a Schlager song tries, how many come from the bank (the rest from our own Schlager choruses). */
export const BANK_CHORUSES = 7;

// ---- 2. register and lift ----

/** How far the chorus sits above the verse (semitones, its average pitch): the bank's songs, about a quarter level or
 *  lower, half 3 to 6 up, a quarter 7 or more up. Our singers' range (MIN_NOTE to the chorus ceiling) holds a verse
 *  between VERSE_MEAN and a chorus between CHORUS_MEAN, so the widest lift is 10 (the bank's 11 and 12 need it wider). */
const LIFTS: readonly { readonly weight: number; readonly min: number; readonly max: number }[] = [
  { weight: 0.25, min: -4, max: 1 },
  { weight: 0.5, min: 3, max: 6 },
  { weight: 0.25, min: 7, max: 10 },
];
/** The verse's average pitch may lie here (MIDI), and the chorus's. */
export const VERSE_MEAN = { min: 60, max: 68 } as const;
export const CHORUS_MEAN = { min: 63, max: 70 } as const;
/** How far a section's notes reach above its average pitch: the verse's ceiling. */
const ABOVE_MEAN = 6;
/** Half the window the chorus's average pitch is scored toward, and the verse's lift. */
export const MEAN_WINDOW = 1.5;
export const LIFT_WINDOW = 1;

export interface SchlagerRegister {
  /** The chorus's average pitch above the verse's (semitones). */
  readonly lift: number;
  /** The chorus's average pitch (MIDI). */
  readonly chorusMean: number;
}

/** A song's register: a lift drawn at the bank's rates, then the chorus's average pitch where both fit our range. */
export function drawRegister(rng: Rng): SchlagerRegister {
  const group = rng.pickWeighted(LIFTS, LIFTS.map((l) => l.weight));
  const lift = rng.int(group.min, group.max);
  const low = Math.max(CHORUS_MEAN.min, VERSE_MEAN.min + lift);
  const high = Math.min(CHORUS_MEAN.max, VERSE_MEAN.max + lift);
  if (low > high) throw new Error(`schlager register: a lift of ${lift} leaves no chorus pitch between ${CHORUS_MEAN.min} and ${CHORUS_MEAN.max} over a verse between ${VERSE_MEAN.min} and ${VERSE_MEAN.max}`);
  return { lift, chorusMean: rng.int(low, high) };
}

/** The song's register, drawn from its seed (the chorus and the verse read the same draw). */
export const songRegister = (seed: string | number): SchlagerRegister => drawRegister(createRng(`${String(seed)}:schlager-register`));

/** A lift for a verse over a chorus that is already sung (a new verse melody draws again): drawn at the bank's rates
 *  among the lifts that keep the verse's average pitch in VERSE_MEAN. */
export function drawLiftUnder(chorusMean: number, rng: Rng): number {
  const fits = LIFTS.map((l) => ({ weight: l.weight, min: Math.max(l.min, Math.ceil(chorusMean - VERSE_MEAN.max)), max: Math.min(l.max, Math.floor(chorusMean - VERSE_MEAN.min)) })).filter((l) => l.min <= l.max);
  if (fits.length === 0) throw new Error(`schlager register: no lift puts a verse between ${VERSE_MEAN.min} and ${VERSE_MEAN.max} under a chorus at ${chorusMean.toFixed(1)}`);
  const group = rng.pickWeighted(fits, fits.map((l) => l.weight));
  return rng.int(group.min, group.max);
}

/** The verse's lift under its chorus as sung: the song's drawn lift where it keeps the verse in VERSE_MEAN under the
 *  chorus's actual average pitch (the chorus is scored toward its drawn pitch, not held to it), else one drawn at the
 *  bank's rates among those that do (drawLiftUnder, on the song's own stream). */
export function songLiftUnder(seed: string | number, drawn: number, chorusMean: number): number {
  const verse = chorusMean - drawn;
  if (verse >= VERSE_MEAN.min && verse <= VERSE_MEAN.max) return drawn;
  return drawLiftUnder(chorusMean, createRng(`${String(seed)}:schlager-lift`));
}

/** The verse's highest note for a lift under the chorus: its average pitch plus ABOVE_MEAN. `top`: the highest note a
 *  sung part may have (the chorus's ceiling); a lift that would need more is an error, not a clamp. */
export function verseCeiling(chorusMean: number, lift: number, top: number): number {
  const ceiling = Math.round(chorusMean - lift + ABOVE_MEAN);
  if (ceiling > top) throw new Error(`schlager register: a verse ${lift} semitones under a chorus at ${chorusMean.toFixed(1)} would reach ${ceiling}, over the highest note sung (${top})`);
  return ceiling;
}

// ---- 3. leaps, motifs and contours per section ----

export const CONTOURS = ['flat', 'zigzag', 'arch', 'valley', 'ascending', 'descending', 'level'] as const;
export type Contour = (typeof CONTOURS)[number];

/** A line's shape: a recitation (within a whole tone, or half its notes on one pitch), a zigzag (three turns or more), an
 *  arch or valley (its peak or trough inside, a minor third past both ends), rising, falling, or level. */
export function contourOf(line: readonly MelodyNote[]): Contour {
  const p = line.map((n) => n.midi);
  const counts = new Map<number, number>();
  for (const x of p) counts.set(x, (counts.get(x) ?? 0) + 1);
  if (Math.max(...p) - Math.min(...p) <= 2 || Math.max(...counts.values()) / p.length >= 0.5) return 'flat';
  const iv = p.slice(1).map((x, i) => x - p[i]!).filter((x) => x !== 0);
  const turns = iv.slice(1).filter((x, i) => x > 0 !== iv[i]! > 0).length;
  if (turns >= 3 && iv.length >= 4) return 'zigzag';
  const hi = Math.max(...p);
  const lo = Math.min(...p);
  const first = p[0]!;
  const last = p.at(-1)!;
  if (hi - Math.max(first, last) >= 3 && p.indexOf(hi) !== 0 && p.indexOf(hi) !== p.length - 1) return 'arch';
  if (Math.min(first, last) - lo >= 3 && p.indexOf(lo) !== 0 && p.indexOf(lo) !== p.length - 1) return 'valley';
  if (last - first >= 3) return 'ascending';
  if (first - last >= 3) return 'descending';
  return 'level';
}

export interface ShapeMeasures {
  /** The widest move inside a phrase (semitones). */
  readonly largestLeap: number;
  /** Share of three-interval cells that come back. */
  readonly motif: number;
  /** Share of the lines of each contour. */
  readonly contours: Readonly<Record<Contour, number>>;
}

export function shapeMeasures(notes: readonly MelodyNote[], bars: number): ShapeMeasures {
  const ns = [...notes].sort((a, b) => a.start - b.start);
  let largestLeap = 0;
  for (let i = 1; i < ns.length; i++) if (ns[i]!.start - (ns[i - 1]!.start + ns[i - 1]!.duration) < BREATH) largestLeap = Math.max(largestLeap, Math.abs(ns[i]!.midi - ns[i - 1]!.midi));
  const cells = ns.slice(3).map((_, i) => `${ns[i + 1]!.midi - ns[i]!.midi},${ns[i + 2]!.midi - ns[i + 1]!.midi},${ns[i + 3]!.midi - ns[i + 2]!.midi}`);
  const motif = cells.length === 0 ? 0 : cells.filter((c, j) => cells.indexOf(c) < j).length / cells.length;
  const lines = notesByLine(ns, bars).filter((l) => l.length >= 2);
  const contours = Object.fromEntries(CONTOURS.map((c) => [c, 0])) as Record<Contour, number>;
  for (const l of lines) contours[contourOf(l)] += 1 / lines.length;
  return { largestLeap, motif, contours };
}

/** The bank's spread of the measures (the scale of a miss). */
const LEAP_SD = 2.4;
const MOTIF_SD = 0.15;
/** What the whole of the contour mix missed costs (its distance runs from 0 to 2). */
const CONTOUR_WEIGHT = 3;
const MOST = 4;
const TYPICAL = 0.5;

/** A section's targets: the measures of one of the bank's sections of its type, drawn at random. */
export function drawShapeTargets(type: SungType, rng: Rng): ShapeMeasures {
  const own = bankSections(type);
  if (own.length === 0) throw new Error(`schlager variety: the Schlager bank has no ${type} to draw targets from`);
  const p = rng.pick(own);
  const { notes, bars } = precedentNotes(p);
  return shapeMeasures(notes, bars);
}

/** How far a melody is from its drawn targets: its widest leap, motif reuse and contour mix. */
export function shapeVarietyCost(notes: readonly MelodyNote[], bars: number, target: ShapeMeasures): number {
  const m = shapeMeasures(notes, bars);
  const off = (x: number, t: number, sd: number) => Math.min(MOST, Math.max(0, Math.abs(x - t) / sd - TYPICAL) ** 2);
  const mix = CONTOURS.reduce((a, c) => a + Math.abs(m.contours[c] - target.contours[c]), 0);
  return off(m.largestLeap, target.largestLeap, LEAP_SD) + off(m.motif, target.motif, MOTIF_SD) + CONTOUR_WEIGHT * mix;
}

// ---- 4. line endings by scale degree ----

export const DEGREES = ['1', '2', '3', '4', '5', '6', '7', 'chromatic'] as const;
export type Degree = (typeof DEGREES)[number];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

export const degreeOf = (midi: number, tonic: number): Degree => {
  const step = MAJOR.indexOf((((midi - tonic) % 12) + 12) % 12);
  return step < 0 ? 'chromatic' : DEGREES[step]!;
};

/** The degree each line of a section ends on, drawn from the Schlager bank's line endings (phrasing.json): the last
 *  line's, then by line. */
export function drawEndingDegrees(type: SungType, lines: number, rng: Rng): { readonly last: Degree; readonly lines: readonly Degree[] } {
  const e = loadPhrasing().pitch.schlager.endings[type];
  const draw = (s: Readonly<Record<Degree, number>>) => rng.pickWeighted(DEGREES, DEGREES.map((d) => s[d]));
  return { last: draw(e.last.degree), lines: Array.from({ length: lines }, () => draw(e.other.degree)) };
}

// ---- 5. each song's own bar rhythms ----

/** Bar rhythms the bank sings at least this often are the ones a song may draw. */
const SONG_CELL_MIN = 3;

/** A song's own two or three bar rhythms, drawn from the bank's by how often it sings them: their notes ("<step in bar>:
 *  <length>", sixteenths), which the recut takes as nearly free. */
export function songCells(seed: string | number): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const p of loadPrecedentBank(BANK)) {
    const { notes, bars } = precedentNotes(p);
    for (let b = 0; b < bars; b++) {
      const cell = barCell(notes, b);
      if (cell) counts.set(cell, (counts.get(cell) ?? 0) + 1);
    }
  }
  const pool = [...counts].filter(([, n]) => n >= SONG_CELL_MIN).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const rng = createRng(`${String(seed)}:schlager-cells`);
  const k = rng.int(2, 3);
  const out = new Set<string>();
  const left = [...pool];
  for (let i = 0; i < k && left.length > 0; i++) {
    const at = left.indexOf(rng.pickWeighted(left, left.map(([, n]) => n)));
    const [cell] = left.splice(at, 1)[0]!;
    for (const note of cell.split(' ')) {
      const [s, d] = note.split(':').map(Number) as [number, number];
      out.add(`${Math.round(s * 4)}:${Math.round(d * 4)}`);
    }
  }
  return out;
}

/** The syllables a song's lines of each part have, about (the lyric writer's target): each part draws one of the bank's
 *  sections of its type and takes its notes per line, among those from 5 to 10 (a Schlager line sings one syllable a
 *  note). */
export function lineSyllables(seed: string | number, types: readonly string[]): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const type of types) {
    const own = (['verse', 'preChorus', 'chorus', 'bridge'] as const).find((t) => t === type.replace(/[0-9]+$/u, ''));
    if (!own) throw new Error(`schlager variety: no Schlager section type for the part "${type}"`);
    const perLine = bankSections(own).flatMap((p) => {
      const { notes, bars } = precedentNotes(p);
      const lines = notesByLine(notes, bars).filter((l) => l.length > 0);
      const n = Math.round(lines.reduce((a, l) => a + l.length, 0) / lines.length);
      return n >= 5 && n <= 10 ? [n] : [];
    });
    if (perLine.length === 0) throw new Error(`schlager variety: the bank has no ${own} with 5 to 10 notes a line`);
    // Parts of one type (verse1, verse2) sing one melody, so they share the draw.
    out[type] = createRng(`${String(seed)}:schlager-syllables:${own}`).pick(perLine);
  }
  return out;
}

// ---- 6. a new melody is a new tune ----

/** A new melody's first line must lie this far from the old one's (semitones, each line's shape about its own
 *  average), unless its register moved MOVED_REGISTER or more: about how far apart two of the bank's songs are. */
export const NEW_CONTOUR_DISTANCE = 2.5;
export const MOVED_REGISTER = 3;
const PROFILE_POINTS = 16;

/** A line's pitch over its time, sampled at PROFILE_POINTS points, about its own average. */
function profile(line: readonly MelodyNote[]): number[] {
  const t0 = line[0]!.start;
  const t1 = line.at(-1)!.start + line.at(-1)!.duration;
  const out: number[] = [];
  for (let k = 0; k < PROFILE_POINTS; k++) {
    const t = t0 + ((t1 - t0) * (k + 0.5)) / PROFILE_POINTS;
    const sounding = line.filter((n) => n.start <= t + EPS);
    out.push((sounding.at(-1) ?? line[0]!).midi);
  }
  const mean = out.reduce((a, x) => a + x, 0) / out.length;
  return out.map((x) => x - mean);
}

/** How far apart two melodies' first lines are in shape (semitones, on average over the line). */
export function firstLineDistance(a: readonly MelodyNote[], b: readonly MelodyNote[], bars: number): number {
  const first = (ns: readonly MelodyNote[]) => notesByLine([...ns].sort((x, y) => x.start - y.start), bars).find((l) => l.length > 0);
  const la = first(a);
  const lb = first(b);
  if (!la || !lb) throw new Error('schlager variety: a melody without notes has no first line');
  const pa = profile(la);
  const pb = profile(lb);
  return pa.reduce((s, x, i) => s + Math.abs(x - pb[i]!), 0) / PROFILE_POINTS;
}

/** Whether a new melody is new enough against the one it replaces: its first line another shape, or its register moved. */
export function newEnough(next: readonly MelodyNote[], old: readonly MelodyNote[], bars: number): boolean {
  const mean = (ns: readonly MelodyNote[]) => ns.reduce((a, n) => a + n.midi, 0) / ns.length;
  return firstLineDistance(next, old, bars) >= NEW_CONTOUR_DISTANCE || Math.abs(mean(next) - mean(old)) >= MOVED_REGISTER;
}
