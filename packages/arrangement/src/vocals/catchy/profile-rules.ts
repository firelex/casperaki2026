// The key melody rules of a genre with a melody profile (melody-profile.ts; docs/superpowers/specs/2026-12-08-melody-
// rules-distilled-design.md), each drawn per song or per section at the real songs' rates, never a fixed average:
//   1. register and lift: the chorus's pitch and how far it sits above the verse, per song;
//   2. jumps: how many, how wide, where they land and what follows them;
//   3. line endings: which note of the chord under it a line ends on;
//   4. line form: which lines sing an earlier line's tune again (exact, or theme and response);
//   5. rhythm: pickups, held notes inside a line, the song's own two or three bar rhythms, its line lengths;
//   6. chord notes on the strong beats;
// and cells: four-note pitch-and-rhythm patterns several of the real songs share. How each was measured (on the
// Schlager bank, 2026-12-08) is in the profile builder (profile-build.ts); the numbers are in the profile file.

import { createRng, parseChord, type Rng } from '@casperaki/music-theory';

import { loadPrecedentBank, TYPE_TO_SEGMENT, type Precedent } from '../precedents.js';
import { COMMON_TIME_GRID, notesByLine, notesByLineOn, type MelodyGrid, type MelodyNote, type NoteKind } from './measure.js';
import { CHORD_FUNCTIONS, ENDING_ROLES, isMetreProfile, type AnyMelodyProfile, type ChordFunction, type EndingRole, type MelodyProfile, typeProfile } from './melody-profile.js';
import { chordTones } from './repair.js';
import { termOn } from './rule-audit.js';
import type { SungType } from './habits.js';

const EPS = 1e-6;
/** From this rest a note ends its phrase (beats). */
const BREATH = 0.5;
const MOST = 4;
/** Sixteenths in a beat: the places in a line are counted in them. */
const SIXTEENTHS_A_BEAT = 4;
const TYPICAL = 0.5;

const merged = new Map<string, readonly Precedent[]>();
const songKey = (p: Precedent) => (p.properties.source?.title ?? p.properties.name ?? '').toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim();

/** Banks merged into one, in order: a song's section (title and section type) in two banks counts once, the first
 *  bank's copy (2026-12-10: the transcribed songs first, then the older banks: Bright pop with the Dr. Luke bank,
 *  Schlager with the Schlager bank). With more than one bank, each entry's id names its bank ("drLuke/18"), as ids
 *  repeat across banks. */
export function profileBank(banks: readonly string[]): readonly Precedent[] {
  return mergeBanks(banks, loadPrecedentBank, merged);
}

/** Banks merged as profileBank does, each read by `load`; merged lists kept in `cache` by the banks' names. */
export function mergeBanks(banks: readonly string[], load: (bank: string) => readonly Precedent[], cache: Map<string, readonly Precedent[]>): readonly Precedent[] {
  const key = banks.join('+');
  let out = cache.get(key);
  if (!out) {
    if (banks.length === 0) throw new Error('profile: no bank named');
    // A section is dropped only when an earlier bank has it: a bank's own second verse of a song stays.
    const seen = new Set<string>();
    const all: Precedent[] = [];
    for (const bank of banks) {
      const own = new Set<string>();
      for (const p of load(bank)) {
        const type = TYPE_TO_SEGMENT[p.properties.type ?? ''] ?? p.properties.type ?? '';
        const title = songKey(p);
        if (title === '') throw new Error(`profile: an entry of ${bank} (${p.id}) has no song title`);
        if (seen.has(`${title}|${type}`)) continue;
        own.add(`${title}|${type}`);
        all.push(banks.length > 1 ? { ...p, id: `${bank}/${p.id}` } : p);
      }
      for (const k of own) seen.add(k);
    }
    cache.set(key, (out = all));
  }
  return out;
}

/** The profile's bank's sections of a section type. */
export function bankSections(profile: MelodyProfile, type: SungType): readonly Precedent[] {
  return profileBank(profile.banks).filter((p) => TYPE_TO_SEGMENT[p.properties.type ?? ''] === type);
}

// ---- the shape pool ----

/** Of the shapes a verse (or pre-chorus, bridge) in the genre's own style tries, the share drawn from the bank. */
export const BANK_SHAPE_SHARE = 0.45;
/** Of the 15 choruses such a song tries, how many come from the bank (the rest from the style's own choruses). */
export const BANK_CHORUSES = 7;

// ---- 1. register and lift ----

/** The groups of lifts (semitones from the verse's average pitch to the chorus's). Our singers' range (MIN_NOTE to the
 *  chorus ceiling) holds a verse between VERSE_MEAN and a chorus between CHORUS_MEAN, so the widest lift is 10. */
const LIFT_GROUPS = { levelOrLower: { min: -4, max: 1 }, up: { min: 3, max: 6 }, high: { min: 7, max: 10 } } as const;
export const VERSE_MEAN = { min: 60, max: 68 } as const;
export const CHORUS_MEAN = { min: 63, max: 70 } as const;
const ABOVE_MEAN = 6;
export const MEAN_WINDOW = 1.5;
export const LIFT_WINDOW = 1;

export interface SongRegister {
  readonly lift: number;
  readonly chorusMean: number;
}

const liftGroups = (p: AnyMelodyProfile) => (Object.keys(LIFT_GROUPS) as (keyof typeof LIFT_GROUPS)[]).map((k) => ({ weight: p.lifts[k], ...LIFT_GROUPS[k] }));

/** The highest average a chorus may sing with a verse still under it at one of the profile's lifts: the verse's highest
 *  average (VERSE_MEAN.max, and its top note at `top` at most: verseCeiling) plus the widest lift drawn at a rate above
 *  none. */
export function chorusMeanCeiling(profile: AnyMelodyProfile, top: number): number {
  const lifts = liftGroups(profile).filter((g) => g.weight > 0);
  if (lifts.length === 0) throw new Error(`melody register: the profile ${profile.genre} draws no lift`);
  return Math.min(VERSE_MEAN.max, top - ABOVE_MEAN) + Math.max(...lifts.map((g) => g.max));
}

/** A song's register: a lift drawn at the real songs' rates, then the chorus's average pitch where both fit our range. */
export function drawRegister(profile: AnyMelodyProfile, rng: Rng): SongRegister {
  const groups = liftGroups(profile);
  const group = rng.pickWeighted(groups, groups.map((g) => g.weight));
  const lift = rng.int(group.min, group.max);
  const low = Math.max(CHORUS_MEAN.min, VERSE_MEAN.min + lift);
  const high = Math.min(CHORUS_MEAN.max, VERSE_MEAN.max + lift);
  if (low > high) throw new Error(`melody register: a lift of ${lift} leaves no chorus pitch between ${CHORUS_MEAN.min} and ${CHORUS_MEAN.max} over a verse between ${VERSE_MEAN.min} and ${VERSE_MEAN.max}`);
  return { lift, chorusMean: rng.int(low, high) };
}

export const songRegister = (profile: AnyMelodyProfile, seed: string | number): SongRegister => drawRegister(profile, createRng(`${String(seed)}:schlager-register`));

/** Whether a verse `lift` under a chorus at `chorusMean` keeps its average in VERSE_MEAN and its highest note (verseCeiling)
 *  at `top` at most. */
const verseFits = (chorusMean: number, lift: number, top: number) =>
  chorusMean - lift >= VERSE_MEAN.min && chorusMean - lift <= VERSE_MEAN.max && Math.round(chorusMean - lift + ABOVE_MEAN) <= top;

/** A lift for a verse under a chorus already sung: drawn among the lifts that keep the verse in VERSE_MEAN and its
 *  highest note at the chorus's ceiling `top` at most (verseCeiling). */
export function drawLiftUnder(profile: AnyMelodyProfile, chorusMean: number, top: number, rng: Rng): number {
  const fits = liftGroups(profile)
    .map((l) => {
      const ok = Array.from({ length: l.max - l.min + 1 }, (_, k) => l.min + k).filter((x) => verseFits(chorusMean, x, top));
      return { weight: l.weight, min: ok[0] ?? 0, max: ok[ok.length - 1] ?? -1 };
    })
    .filter((l) => l.min <= l.max && l.weight > 0);
  if (fits.length === 0) throw new Error(`melody register: no lift puts a verse between ${VERSE_MEAN.min} and ${VERSE_MEAN.max}, its top at ${top} at most, under a chorus at ${chorusMean.toFixed(1)}`);
  const group = rng.pickWeighted(fits, fits.map((l) => l.weight));
  return rng.int(group.min, group.max);
}

/** The verse's lift under its chorus as sung: the song's drawn lift where it keeps the verse in range (its highest note
 *  at `top` at most), else one drawn among those that do, on the song's own stream. */
export function songLiftUnder(profile: AnyMelodyProfile, seed: string | number, drawn: number, chorusMean: number, top: number): number {
  if (verseFits(chorusMean, drawn, top)) return drawn;
  return drawLiftUnder(profile, chorusMean, top, createRng(`${String(seed)}:schlager-lift`));
}

/** The verse's highest note for a lift under the chorus; over `top` (the chorus's ceiling) is an error, not a clamp. */
export function verseCeiling(chorusMean: number, lift: number, top: number): number {
  const ceiling = Math.round(chorusMean - lift + ABOVE_MEAN);
  if (ceiling > top) throw new Error(`melody register: a verse ${lift} semitones under a chorus at ${chorusMean.toFixed(1)} would reach ${ceiling}, over the highest note sung (${top})`);
  return ceiling;
}

// ---- measures ----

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
  readonly largestLeap: number;
  readonly motif: number;
  readonly contours: Readonly<Record<Contour, number>>;
}

export function shapeMeasures(notes: readonly MelodyNote[], bars: number): ShapeMeasures {
  return shapeMeasuresOn(COMMON_TIME_GRID, notes, bars);
}

/** A section's widest leap, motif reuse and contour mix, its lines those of the grid. */
export function shapeMeasuresOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): ShapeMeasures {
  const ns = [...notes].sort((a, b) => a.start - b.start);
  let largestLeap = 0;
  for (let i = 1; i < ns.length; i++) if (ns[i]!.start - (ns[i - 1]!.start + ns[i - 1]!.duration) < BREATH) largestLeap = Math.max(largestLeap, Math.abs(ns[i]!.midi - ns[i - 1]!.midi));
  const cells = ns.slice(3).map((_, i) => `${ns[i + 1]!.midi - ns[i]!.midi},${ns[i + 2]!.midi - ns[i + 1]!.midi},${ns[i + 3]!.midi - ns[i + 2]!.midi}`);
  const motif = cells.length === 0 ? 0 : cells.filter((c, j) => cells.indexOf(c) < j).length / cells.length;
  const lines = notesByLineOn(grid, ns, bars).filter((l) => l.length >= 2);
  const contours = Object.fromEntries(CONTOURS.map((c) => [c, 0])) as Record<Contour, number>;
  for (const l of lines) contours[contourOf(l)] += 1 / lines.length;
  return { largestLeap, motif, contours };
}

/** A common-time bar's rhythm: "<beat>:<length>" of its notes. */
export const barCell = (notes: readonly { readonly start: number; readonly duration: number }[], bar: number): string => barCellOn(COMMON_TIME_GRID, notes, bar);

/** A bar's rhythm on the grid: "<beat in the bar>:<length>" of its notes. */
export const barCellOn = (grid: MelodyGrid, notes: readonly { readonly start: number; readonly duration: number }[], bar: number): string =>
  notes
    .filter((n) => n.start >= bar * grid.barBeats - EPS && n.start < (bar + 1) * grid.barBeats - EPS)
    .map((n) => `${+(n.start - bar * grid.barBeats).toFixed(3)}:${+n.duration.toFixed(3)}`)
    .join(' ');

/** Moves inside phrases (to a note starting less than a breath after the last ends), in semitones. */
function moves(notes: readonly MelodyNote[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < notes.length; i++) if (notes[i]!.start - (notes[i - 1]!.start + notes[i - 1]!.duration) < BREATH) out.push(Math.abs(notes[i]!.midi - notes[i - 1]!.midi));
  return out;
}

/** Chord notes on beats 1 and 3, steps (1-2 semitones) and thirds (3-4) among the moves, in common time. */
export function pitchMeasures(notes: readonly MelodyNote[], chordAt: (beat: number) => string | undefined): { strongChordTone?: number; step?: number; third?: number } {
  return pitchMeasuresOn(COMMON_TIME_GRID, notes, chordAt);
}

/** Chord notes on the grid's strong beats, steps (1-2 semitones) and thirds (3-4) among the moves. */
export function pitchMeasuresOn(grid: MelodyGrid, notes: readonly MelodyNote[], chordAt: (beat: number) => string | undefined): { strongChordTone?: number; step?: number; third?: number } {
  const strong = notes.filter((n) => n.start >= 0 && grid.strong(n.start));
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

/** A kept melody's strong beats moved onto their chords (it cannot be chosen again: owner 2026-12-11): a strong-beat
 *  note off its chord moves at most a whole tone to the nearest chord note, the smallest moves first, until the share of
 *  strong beats on chord notes reaches `target` (the real songs'), so the tune keeps its own colour. */
export function strongBeatsOnChords(notes: readonly MelodyNote[], chordAt: (beat: number) => string | undefined, target: number): MelodyNote[] {
  return strongBeatsOnChordsOn(COMMON_TIME_GRID, notes, chordAt, target);
}

/** strongBeatsOnChords on the grid's strong beats. */
export function strongBeatsOnChordsOn(grid: MelodyGrid, notes: readonly MelodyNote[], chordAt: (beat: number) => string | undefined, target: number): MelodyNote[] {
  const out = [...notes].sort((a, b) => a.start - b.start);
  const on = (n: MelodyNote) => {
    const chord = chordAt(n.start);
    return chord ? chordTones(chord).has(((n.midi % 12) + 12) % 12) : undefined;
  };
  const judged = out.flatMap((n, i) => (n.start >= 0 && grid.strong(n.start) && on(n) !== undefined ? [i] : []));
  if (judged.length === 0) return out;
  let hits = judged.filter((i) => on(out[i]!)).length;
  const moves = judged
    .filter((i) => !on(out[i]!))
    .flatMap((i) => {
      const to = [-1, 1, -2, 2].map((d) => out[i]!.midi + d).find((midi) => on({ ...out[i]!, midi }));
      return to === undefined ? [] : [{ i, midi: to, by: Math.abs(to - out[i]!.midi) }];
    })
    .sort((a, b) => a.by - b.by);
  for (const m of moves) {
    if (hits / judged.length >= target) break;
    out[m.i] = { ...out[m.i]!, midi: m.midi };
    hits++;
  }
  return out;
}

// ---- 2. jumps ----

/** A jump: a move of a fourth or more inside a line. A move this wide or wider is HUGE (rare in the real songs). */
const JUMP = 5;
const HUGE = 9;
/** A move between lines this wide is a big one. */
export const ACROSS_BIG = 7;
export const JUMP_PLACES = ['start', 'mid', 'end'] as const;
export const JUMP_AFTERS = ['stepBack', 'leapBack', 'same', 'onward', 'none'] as const;
type Place = (typeof JUMP_PLACES)[number];
type After = (typeof JUMP_AFTERS)[number];

export interface JumpMeasures {
  readonly moves: number;
  readonly jumps: number;
  readonly huge: number;
  readonly places: Readonly<Record<Place, number>>;
  readonly afters: Readonly<Record<After, number>>;
  readonly across: number;
  readonly acrossBig: number;
}

export function jumpMeasures(notes: readonly MelodyNote[], bars: number): JumpMeasures {
  return jumpMeasuresOn(COMMON_TIME_GRID, notes, bars);
}

/** A section's jumps, its lines those of the grid. */
export function jumpMeasuresOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): JumpMeasures {
  const places = { start: 0, mid: 0, end: 0 };
  const afters = { stepBack: 0, leapBack: 0, same: 0, onward: 0, none: 0 };
  let moves = 0;
  let jumps = 0;
  let huge = 0;
  let across = 0;
  let acrossBig = 0;
  const lines = notesByLineOn(grid, [...notes].sort((a, b) => a.start - b.start), bars).filter((l) => l.length > 0);
  for (let k = 1; k < lines.length; k++) {
    across++;
    if (Math.abs(lines[k]![0]!.midi - lines[k - 1]!.at(-1)!.midi) >= ACROSS_BIG) acrossBig++;
  }
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      if (b.start - (a.start + a.duration) >= BREATH) continue;
      moves++;
      const d = b.midi - a.midi;
      if (Math.abs(d) >= HUGE) huge++;
      if (Math.abs(d) < JUMP) continue;
      jumps++;
      places[i === 1 ? 'start' : i === line.length - 1 ? 'end' : 'mid']++;
      const c = line[i + 1];
      if (!c || c.start - (b.start + b.duration) >= BREATH) afters.none++;
      else {
        const e = c.midi - b.midi;
        afters[e === 0 ? 'same' : Math.sign(e) === Math.sign(d) ? 'onward' : Math.abs(e) <= 2 ? 'stepBack' : 'leapBack']++;
      }
    }
  }
  return { moves, jumps, huge, places, afters, across, acrossBig };
}

const JUMP_MIX_WEIGHT = 6;
const HUGE_WEIGHT = 40;
const ACROSS_WEIGHT = 15;
const LEAP_SD = 2.4;

/** How far a melody's jumps are from the real songs' of its section type: how many, how often a move is HUGE, where
 *  they land, what follows them, big moves between lines, and the widest leap drawn for the section. */
/** Songs made with the joined-leaps rule (owner 2026-12-11, If I was boss: "we would dance on E-vry floor" dropped a
 *  tenth inside "every", onto the next line's pickup notes laid with no rest before them). Older songs keep their
 *  melodies. */
export const JOINED_LEAPS_PARAM = 'joinedLeaps';
/** A leap this wide (a minor seventh) between two notes with no rest between them: under 1 in 100 moves in the real
 *  songs (Schlager 1 in 320, Bright pop 19 in 3486). */
export const JOINED_LEAP = 10;
/** What each such leap costs a melody: more than any other rule, so the chooser mends or avoids it. */
export const JOINED_LEAP_COST = 20;

/** How many leaps of JOINED_LEAP or wider a melody makes between notes with no rest between them. */
export function joinedLeaps(notes: readonly MelodyNote[]): number {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let n = 0;
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (b.start - (a.start + a.duration) < 0.01 && Math.abs(b.midi - a.midi) >= JOINED_LEAP) n++;
  }
  return n;
}

/** A kept melody's joined leaps mended (it cannot be chosen again: owner 2026-12-11): one of the two notes moves an
 *  octave towards the other, the one whose move leaves the fewest joined leaps around it (on a tie, the one farther from
 *  the melody's middle); where no octave suits, the nearest pitch of the melody's own that leaves none. */
export function mendJoinedLeaps(notes: readonly MelodyNote[]): MelodyNote[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const middle = [...sorted.map((n) => n.midi)].sort((a, b) => a - b)[Math.floor(sorted.length / 2)]!;
  const classes = new Set(sorted.map((n) => ((n.midi % 12) + 12) % 12));
  const joined = (a: MelodyNote | undefined, b: MelodyNote | undefined) => a !== undefined && b !== undefined && b.start - (a.start + a.duration) < 0.01 && Math.abs(b.midi - a.midi) >= JOINED_LEAP;
  const around = (k: number, midi: number) => [k - 1, k + 1].filter((m) => joined(...((m < k ? [sorted[m], { ...sorted[k]!, midi }] : [{ ...sorted[k]!, midi }, sorted[m]]) as [MelodyNote | undefined, MelodyNote | undefined]))).length;
  for (let i = 1; i < sorted.length; i++) {
    if (!joined(sorted[i - 1], sorted[i])) continue;
    const moves = [i - 1, i].map((k) => {
      const other = sorted[k === i ? i - 1 : i]!.midi;
      const midi = sorted[k]!.midi + (sorted[k]!.midi < other ? 12 : -12);
      return { k, midi, leaps: around(k, midi), off: Math.abs(sorted[k]!.midi - middle) };
    });
    const best = moves.sort((a, b) => a.leaps - b.leaps || b.off - a.off)[0]!;
    if (best.leaps === 0) {
      sorted[best.k] = { ...sorted[best.k]!, midi: best.midi };
      continue;
    }
    // Between two neighbours no octave suits: the note nearest in pitch, of the melody's own pitch classes, that leaves
    // no joined leap around it.
    const near = [i - 1, i].flatMap((k) =>
      Array.from({ length: 2 * JOINED_LEAP - 1 }, (_, d) => sorted[k]!.midi - JOINED_LEAP + 1 + d)
        .filter((midi) => classes.has(((midi % 12) + 12) % 12) && around(k, midi) === 0)
        .map((midi) => ({ k, midi, by: Math.abs(midi - sorted[k]!.midi) })),
    );
    const nearest = near.sort((a, b) => a.by - b.by)[0];
    if (nearest) sorted[nearest.k] = { ...sorted[nearest.k]!, midi: nearest.midi };
  }
  return sorted;
}

export function jumpCost(profile: MelodyProfile, notes: readonly MelodyNote[], bars: number, type: SungType, largestLeap?: number): number {
  return jumpCostOn(COMMON_TIME_GRID, profile, notes, bars, type, largestLeap);
}

/** jumpCost on the grid's lines. A metre profile's type whose sections sing no jump (`jumps: null`) has no jump measures
 *  to compare with: only the drawn widest leap is weighed. */
export function jumpCostOn(grid: MelodyGrid, profile: AnyMelodyProfile, notes: readonly MelodyNote[], bars: number, type: SungType, largestLeap?: number): number {
  const h = typeProfile(profile, type).jumps;
  let cost = 0;
  if (h !== null && termOn('jumpCost')) {
    const m = jumpMeasuresOn(grid, notes, bars);
    cost += Math.min(MOST, Math.max(0, ((m.jumps * 8) / bars - h.jumps.mean) / h.jumps.sd - TYPICAL) ** 2);
    if (m.moves > 0) cost += HUGE_WEIGHT * Math.max(0, m.huge / m.moves - h.huge);
    if (m.across > 0) cost += ACROSS_WEIGHT * Math.max(0, m.acrossBig / m.across - h.acrossBig);
    if (m.jumps > 0) {
      const share = (x: number) => x / m.jumps;
      cost += JUMP_MIX_WEIGHT * JUMP_PLACES.reduce((a, k) => a + Math.abs(share(m.places[k]) - h.places[k]), 0);
      cost += JUMP_MIX_WEIGHT * JUMP_AFTERS.reduce((a, k) => a + Math.abs(share(m.afters[k]) - h.afters[k]), 0);
    }
  }
  if (largestLeap !== undefined && termOn('leapTarget')) cost += Math.min(MOST, Math.max(0, Math.abs(shapeMeasuresOn(grid, notes, bars).largestLeap - largestLeap) / LEAP_SD - TYPICAL) ** 2);
  return cost;
}

/** A section's targets: one of the real songs' sections of its type (its widest leap, motif reuse and contour mix). */
export const drawShapeTargets = (profile: AnyMelodyProfile, type: SungType, rng: Rng): ShapeMeasures => rng.pick(typeProfile(profile, type).targets);

const MOTIF_SD = 0.15;
const CONTOUR_WEIGHT = 3;
/** Motif reuse and the contour mix toward a section's drawn targets (the audit's terms motifTarget and contourMix). */
export function shapeTargetCost(notes: readonly MelodyNote[], bars: number, target: ShapeMeasures): number {
  return shapeTargetCostOn(COMMON_TIME_GRID, notes, bars, target);
}

/** shapeTargetCost on the grid's lines. */
export function shapeTargetCostOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number, target: ShapeMeasures): number {
  const m = shapeMeasuresOn(grid, notes, bars);
  const mix = CONTOURS.reduce((a, c) => a + Math.abs(m.contours[c] - target.contours[c]), 0);
  return (termOn('motifTarget') ? Math.min(MOST, Math.max(0, Math.abs(m.motif - target.motif) / MOTIF_SD - TYPICAL) ** 2) : 0) + (termOn('contourMix') ? CONTOUR_WEIGHT * mix : 0);
}

// ---- 3. line endings ----

const FUNCTIONS: Readonly<Record<number, ChordFunction>> = { 0: 'I', 2: 'ii', 4: 'iii', 5: 'IV', 7: 'V', 9: 'vi', 10: 'bVII', 11: 'vii' };
const pc = (x: number) => ((x % 12) + 12) % 12;

/** A chord's function in the major key on `tonic` (a minor key read in its relative major). */
export const chordFunction = (symbol: string, tonic: number): ChordFunction => FUNCTIONS[pc(parseChord(symbol).root - tonic)] ?? 'other';

/** Which note of its chord a line's last note is. */
export function endingRole(midi: number, symbol: string): EndingRole {
  const c = parseChord(symbol);
  const iv = pc(midi - c.root);
  const inChord = c.intervals.some((x) => pc(x) === iv);
  if (iv === 0) return 'root';
  if (inChord && (iv === 3 || iv === 4)) return 'third';
  if (inChord && iv >= 6 && iv <= 8) return 'fifth';
  if (iv === 10 || iv === 11) return 'seventh';
  if (iv === 2) return 'ninth';
  if (iv === 5) return 'fourth';
  if (iv === 9) return 'sixth';
  if (iv === 3 || iv === 4 || iv === 7) return iv === 7 ? 'fifth' : 'third';
  return 'chromatic';
}

/** With fewer endings than this on a chord function, its line position and section type, the table falls back to all
 *  section types, then to every position. */
const ENDINGS_ENOUGH = 5;

/** The real songs' shares of each ending note on a chord function: the section type's own counts where it has enough,
 *  else every type's, else every position's too. */
export function endingShares(profile: AnyMelodyProfile, type: SungType, last: boolean, fn: ChordFunction): Readonly<Record<EndingRole, number>> {
  const pos = last ? 'last' : 'other';
  const count = (rows: readonly (Partial<Record<EndingRole, number>> | undefined)[]) => {
    const out = Object.fromEntries(ENDING_ROLES.map((r) => [r, 0])) as Record<EndingRole, number>;
    for (const row of rows) for (const r of ENDING_ROLES) out[r] += row?.[r] ?? 0;
    return out;
  };
  const total = (c: Record<EndingRole, number>) => ENDING_ROLES.reduce((a, r) => a + c[r], 0);
  const types = (Object.values(profile.types) as (ReturnType<typeof typeProfile> | undefined)[]).filter((t) => t !== undefined);
  for (const rows of [[typeProfile(profile, type).endings[pos][fn]], types.map((t) => t.endings[pos][fn]), types.flatMap((t) => [t.endings.last[fn], t.endings.other[fn]])]) {
    const c = count(rows);
    const n = total(c);
    if (n >= ENDINGS_ENOUGH) return Object.fromEntries(ENDING_ROLES.map((r) => [r, c[r] / n])) as Record<EndingRole, number>;
  }
  const all = count(types.flatMap((t) => [...Object.values(t.endings.last), ...Object.values(t.endings.other)]));
  return Object.fromEntries(ENDING_ROLES.map((r) => [r, all[r] / total(all)])) as Record<EndingRole, number>;
}

/** The kind (as the repair and the ending cost read it) of an ending note of `role` on `symbol`. */
export function roleKind(role: EndingRole, symbol: string): NoteKind {
  if (role === 'root' || role === 'third' || role === 'fifth') return role;
  if (role === 'seventh') return parseChord(symbol).intervals.some((x) => pc(x) === 10 || pc(x) === 11) ? 'otherChord' : 'colour';
  return 'colour';
}

/** Each line's ending, drawn from the real songs' endings on the chord its ending will sit on (the chord at the start
 *  of the line's second bar, where lines end): the kind the repair and the ending cost aim at. */
export function drawEndings(profile: MelodyProfile, type: SungType, lines: number, chordAt: (beat: number) => string, tonic: number, rng: Rng): { readonly last: NoteKind; readonly lines: readonly NoteKind[] } {
  return drawEndingsOn(COMMON_TIME_GRID, profile, type, lines, chordAt, tonic, rng);
}

/** drawEndings on the grid's lines: the chord at the start of the line's last bar. */
export function drawEndingsOn(grid: MelodyGrid, profile: AnyMelodyProfile, type: SungType, lines: number, chordAt: (beat: number) => string, tonic: number, rng: Rng): { readonly last: NoteKind; readonly lines: readonly NoteKind[] } {
  const lastBar = grid.lineBeats - grid.barBeats;
  const at = (i: number, last: boolean) => {
    const symbol = chordAt(i * grid.lineBeats + lastBar);
    const shares = endingShares(profile, type, last, chordFunction(symbol, tonic));
    return roleKind(rng.pickWeighted(ENDING_ROLES, ENDING_ROLES.map((r) => shares[r])), symbol);
  };
  const own = Array.from({ length: lines }, (_, i) => at(i, false));
  return { last: at(lines - 1, true), lines: own };
}

// ---- 4. line forms ----

export interface LineRepeat {
  readonly from: number;
  readonly whole: boolean;
}
export type LineForm = readonly (LineRepeat | undefined)[];

/** Choruses draw only forms that repeat a line (owner 2026-12-08: an 8-bar chorus must repeat something; 76% of the
 *  Schlager bank's 8-bar chorus windows repeat none). False: the real songs' forms at their own rates. */
export const CHORUS_MUST_REPEAT = true;
const SAME_RHYTHM = 0.7;
const NEAR_MISSES = 2;

/** How line `b` of a section repeats line `a` (two-bar lines from the bar line, common time). */
export function lineRelation(notes: readonly MelodyNote[], a: number, b: number): 'exact' | 'near' | 'sequence' | undefined {
  return lineRelationOn(COMMON_TIME_GRID, notes, a, b);
}

/** How line `b` of a section repeats line `a` (the grid's lines, from the bar line; places in sixteenths). */
export function lineRelationOn(grid: MelodyGrid, notes: readonly MelodyNote[], a: number, b: number): 'exact' | 'near' | 'sequence' | undefined {
  const span = grid.lineBeats;
  const at = (line: number) => new Map(notes.filter((n) => n.start >= line * span - EPS && n.start < (line + 1) * span - EPS).map((n) => [Math.round((n.start - line * span) * 4), n]));
  const ra = at(a);
  const rb = at(b);
  if (ra.size === 0 || rb.size === 0) return undefined;
  const all = new Set([...ra.keys(), ...rb.keys()]);
  const shared = [...ra.keys()].filter((k) => rb.has(k)).sort((x, y) => x - y);
  if (ra.size === rb.size && shared.length === ra.size && shared.every((k) => ra.get(k)!.midi === rb.get(k)!.midi && Math.abs(ra.get(k)!.duration - rb.get(k)!.duration) < EPS)) return 'exact';
  if (shared.length / all.size < SAME_RHYTHM) return undefined;
  const diffs = shared.map((k) => rb.get(k)!.midi - ra.get(k)!.midi);
  const misses = diffs.filter((d) => d !== 0).length;
  if (misses <= NEAR_MISSES || (diffs.length > 2 && diffs.slice(0, -2).every((d) => d === 0))) return 'near';
  const counts = new Map<number, number>();
  for (const d of diffs) counts.set(d, (counts.get(d) ?? 0) + 1);
  const [move, n] = [...counts].sort((x, y) => y[1] - x[1])[0]!;
  return move !== 0 && n >= diffs.length - 1 ? 'sequence' : undefined;
}

/** A group of four lines' form: each line, the earlier line it repeats most closely (a sequence is sung as a near repeat). */
export function formOf(notes: readonly MelodyNote[], first = 0, lines = 4): LineForm {
  return formOfOn(COMMON_TIME_GRID, notes, first, lines);
}

/** The form of `lines` lines of the grid from line `first`: each line, the earlier line it repeats most closely. */
export function formOfOn(grid: MelodyGrid, notes: readonly MelodyNote[], first: number, lines: number): LineForm {
  const order = { exact: 0, near: 1, sequence: 2 } as const;
  return Array.from({ length: lines }, (_, j) => {
    let best: { from: number; r: 'exact' | 'near' | 'sequence' } | undefined;
    for (let i = 0; i < j; i++) {
      const r = lineRelationOn(grid, notes, first + i, first + j);
      if (r && (!best || order[r] < order[best.r])) best = { from: i, r };
    }
    return best ? { from: best.from, whole: best.r === 'exact' } : undefined;
  });
}

/** The real songs' forms a section draws from: a chorus's repeat a line (CHORUS_MUST_REPEAT). `light`: a song in a
 *  style the user picked, which keeps the style's own tunes, takes the forms that repeat one line only, so the genre's
 *  forms do not make the style's choruses repeat like the genre's (2026-12-10: Bright pop with the Dr. Luke bank's
 *  choruses made Short and sweet's repeat like Dr. Luke's). */
function formPool(profile: AnyMelodyProfile, type: SungType, light: boolean): (LineRepeat | undefined)[][] {
  const all = typeProfile(profile, type).forms.map((f) => f.map((x) => x ?? undefined));
  // The owner's ruling is on common-time choruses of two-bar lines; a metre profile's choruses (two or three real songs,
  // their lines two or four bars) take their forms at their own rates, a chorus that repeats no line among them.
  const pool = type === 'chorus' && CHORUS_MUST_REPEAT && !isMetreProfile(profile) ? all.filter((f) => f.some((x) => x !== undefined)) : all;
  const one = pool.filter((f) => f.filter((x) => x !== undefined).length === 1);
  return light && one.length > 0 ? one : pool;
}

/** A section's line form: per group of four lines, one of the real songs' forms of its type (formPool). */
export function drawLineForm(profile: AnyMelodyProfile, type: SungType, lines: number, rng: Rng, light = false): LineForm {
  const pool = formPool(profile, type, light);
  if (pool.length === 0) throw new Error(`melody profile ${profile.genre}: no ${type} form repeats a line`);
  const out: (LineRepeat | undefined)[] = [];
  // a group of lines is a form's length: four in common time, as many as the metre profile's forms hold
  for (let g = 0; g < lines; ) {
    const form = rng.pick(pool);
    for (let k = 0; k < form.length && g + k < lines; k++) {
      const r = form[k];
      out.push(r ? { from: g + r.from, whole: r.whole } : undefined);
    }
    g += form.length;
  }
  return out;
}

/** The share of two lines' note onsets they share (the grid's lines from the bar line). */
function rhythmShare(grid: MelodyGrid, notes: readonly MelodyNote[], a: number, b: number): number {
  const span = grid.lineBeats;
  const at = (line: number) => new Set(notes.filter((n) => n.start >= line * span - EPS && n.start < (line + 1) * span - EPS).map((n) => Math.round((n.start - line * span) * SIXTEENTHS_A_BEAT)));
  const ra = at(a);
  const rb = at(b);
  if (ra.size === 0 || rb.size === 0) return 0;
  return [...ra].filter((k) => rb.has(k)).length / new Set([...ra, ...rb]).size;
}

/** A form the melody's rhythm can sing: in the real songs a line repeats an earlier one's tune only on its rhythm (every
 *  repeat in the Schlager bank shares SAME_RHYTHM of its onsets; owner 2026-12-08: a tune on another line's rhythm sat
 *  "off by a beat"). A drawn form the rhythm fits stays; else one is drawn from the real songs' forms whose repeats all
 *  fall on lines of one rhythm. When none fits (a chorus whose rhythm repeats no line), the drawn form stays and its
 *  repeats are sung beat for beat on their own rhythm (repair.ts, tuneOnBeats). */
export function formOnRhythm(profile: MelodyProfile, type: SungType, form: LineForm, notes: readonly MelodyNote[], lines: number, rng: Rng, light = false): LineForm {
  return formOnRhythmOn(COMMON_TIME_GRID, profile, type, form, notes, lines, rng, light);
}

/** formOnRhythm on the grid's lines; a group is a form's length (all of a type's forms have one length). */
export function formOnRhythmOn(grid: MelodyGrid, profile: AnyMelodyProfile, type: SungType, form: LineForm, notes: readonly MelodyNote[], lines: number, rng: Rng, light = false): LineForm {
  const fits = (from: number, to: number) => rhythmShare(grid, notes, from, to) >= SAME_RHYTHM;
  if (form.every((r, j) => !r || fits(r.from, j))) return form;
  const pool = formPool(profile, type, light);
  const size = pool[0]?.length;
  if (size === undefined) return form;
  if (pool.some((f) => f.length !== size)) throw new Error(`melody profile ${profile.genre}: the ${type} forms are not all ${size} lines`);
  const out: (LineRepeat | undefined)[] = [];
  for (let g = 0; g < lines; g += size) {
    const fitting = pool.filter((f) => f.every((r, k) => !r || g + k >= lines || fits(g + r.from, g + k)));
    if (fitting.length === 0) return form;
    const f = rng.pick(fitting);
    for (let k = 0; k < size && g + k < lines; k++) {
      const r = f[k];
      out.push(r ? { from: g + r.from, whole: r.whole } : undefined);
    }
  }
  return out;
}

// ---- 5. rhythm ----

/** What the recut asks of a song's lines, drawn per line at the real songs' rates. */
export interface ProfileRecut {
  readonly pickups: readonly boolean[];
  readonly midHolds: readonly boolean[];
  /** The song's own bar rhythms' notes ("<sixteenth in bar>:<length>"), nearly free in the search. */
  readonly cellNotes: ReadonlySet<string>;
  /** Per line, the earlier line whose rhythm it is sung to (its line form). */
  readonly echoFrom?: readonly (number | undefined)[];
  /** How much a missed pickup costs, times (the rhythm rule's weight). */
  readonly pickupWeight?: number;
}

export function drawProfileRecut(profile: AnyMelodyProfile, lines: number, rng: Rng, cellNotes: ReadonlySet<string>): ProfileRecut {
  return {
    pickups: Array.from({ length: lines }, () => rng.next() < profile.rhythm.pickups),
    midHolds: Array.from({ length: lines }, () => rng.next() < profile.rhythm.midHolds),
    cellNotes,
  };
}

/** A song's own two or three bar rhythms, drawn from the real songs' by how often they sing them: their notes. */
export function songCells(profile: AnyMelodyProfile, seed: string | number): ReadonlySet<string> {
  const pool = [...profile.rhythm.songCellPool].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const rng = createRng(`${String(seed)}:schlager-cells`);
  const k = rng.int(2, 3);
  const out = new Set<string>();
  const left = [...pool];
  for (let i = 0; i < k && left.length > 0; i++) {
    const at = left.indexOf(rng.pickWeighted(left, left.map(([, n]) => n)));
    const [cell] = left.splice(at, 1)[0]!;
    for (const note of cell.split(' ')) {
      const [s, d] = note.split(':').map(Number) as [number, number];
      out.add(`${Math.round(s * SIXTEENTHS_A_BEAT)}:${Math.round(d * SIXTEENTHS_A_BEAT)}`);
    }
  }
  return out;
}

/** About how many syllables a song's lines of each part have (the lyric writer's target): one of the real songs'
 *  sections of the part's type, its notes per line. Parts of one type share the draw. */
export function lineSyllables(profile: AnyMelodyProfile, seed: string | number, types: readonly string[]): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const type of types) {
    // a break (a Dance song's sung break) is sung like a bridge, as the melody writer sings it (choose.ts)
    const base = type.replace(/[0-9]+$/u, '');
    const own = (['verse', 'preChorus', 'chorus', 'bridge'] as const).find((t) => t === (base === 'break' ? 'bridge' : base));
    if (!own) throw new Error(`melody profile: no section type for the part "${type}"`);
    out[type] = createRng(`${String(seed)}:schlager-syllables:${own}`).pick(typeProfile(profile, own).lineLengths);
  }
  return out;
}

// ---- 6. strong beats (and the pitch habits) ----

const PITCH_WEIGHT = 40;

/** Chord notes on beats 1 and 3 short of the real songs', steps short of theirs and thirds over (the audit of 2026-12-08:
 *  both moved the songs toward the bank), times the rule's weight. */
export function pitchRuleCost(profile: MelodyProfile, notes: readonly MelodyNote[], chordAt: (beat: number) => string, weight: number): number {
  return pitchRuleCostOn(COMMON_TIME_GRID, profile, notes, chordAt, weight);
}

/** pitchRuleCost on the grid's strong beats. */
export function pitchRuleCostOn(grid: MelodyGrid, profile: AnyMelodyProfile, notes: readonly MelodyNote[], chordAt: (beat: number) => string, weight: number): number {
  const h = profile.pitch;
  const m = pitchMeasuresOn(grid, notes, chordAt);
  let cost = 0;
  if (m.strongChordTone !== undefined && termOn('strongBeats')) cost += PITCH_WEIGHT * Math.max(0, h.strongChordTone.mean - m.strongChordTone);
  if (m.step !== undefined && termOn('stepThird')) cost += PITCH_WEIGHT * Math.max(0, h.step.mean - m.step);
  if (m.third !== undefined && termOn('stepThird')) cost += PITCH_WEIGHT * Math.max(0, m.third - h.third.mean);
  return weight * cost;
}

// ---- cells ----

/** A four-note cell's key: its three intervals and four lengths (eighths... as beats). */
export const cellKey = (ns: readonly MelodyNote[]): string => `${ns.slice(1).map((n, i) => n.midi - ns[i]!.midi).join(',')}|${ns.map((n) => +n.duration.toFixed(3)).join(',')}`;

/** The four-note windows of a common-time melody inside its lines (notes joined with less than a breath between them). */
export function cellWindows(notes: readonly MelodyNote[], bars: number): string[] {
  return cellWindowsOn(COMMON_TIME_GRID, notes, bars);
}

/** The four-note windows of a melody inside the grid's lines (notes joined with less than a breath between them). */
export function cellWindowsOn(grid: MelodyGrid, notes: readonly MelodyNote[], bars: number): string[] {
  const out: string[] = [];
  for (const line of notesByLineOn(grid, [...notes].sort((a, b) => a.start - b.start), bars)) {
    for (let i = 0; i + 4 <= line.length; i++) {
      const w = line.slice(i, i + 4);
      if (w.slice(1).every((n, k) => n.start - (w[k]!.start + w[k]!.duration) < BREATH)) out.push(cellKey(w));
    }
  }
  return out;
}

const libraries = new Map<AnyMelodyProfile, ReadonlySet<string>>();
const libraryOf = (profile: AnyMelodyProfile): ReadonlySet<string> => {
  let s = libraries.get(profile);
  if (!s) libraries.set(profile, (s = new Set(profile.cells.library.map((c) => `${c.intervals.join(',')}|${c.durations.join(',')}`))));
  return s;
};

/** What a melody's share of the cell library's patterns falling short of the real songs' costs, per share. */
const CELL_WEIGHT = 80;

/** How far short of the real songs a melody falls in singing the patterns several of them share. */
export function cellCost(profile: MelodyProfile, notes: readonly MelodyNote[], bars: number): number {
  return cellCostOn(COMMON_TIME_GRID, profile, notes, bars);
}

/** cellCost on the grid's lines. A metre profile's library may be empty (children-3-4: its few songs share no cell): then
 *  the real songs sing none of it, and missing it costs nothing more than their libraryShare. */
export function cellCostOn(grid: MelodyGrid, profile: AnyMelodyProfile, notes: readonly MelodyNote[], bars: number): number {
  const windows = cellWindowsOn(grid, notes, bars);
  if (windows.length === 0) return 0;
  const lib = libraryOf(profile);
  const share = windows.filter((w) => lib.has(w)).length / windows.length;
  return CELL_WEIGHT * Math.max(0, profile.cells.libraryShare.mean - share);
}

// ---- a new melody is a new tune ----

export const NEW_CONTOUR_DISTANCE = 2.5;
export const MOVED_REGISTER = 3;
const PROFILE_POINTS = 16;

function profileLine(line: readonly MelodyNote[]): number[] {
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
  return firstLineDistanceOn(COMMON_TIME_GRID, a, b, bars);
}

/** firstLineDistance on the grid's lines. */
export function firstLineDistanceOn(grid: MelodyGrid, a: readonly MelodyNote[], b: readonly MelodyNote[], bars: number): number {
  const first = (ns: readonly MelodyNote[]) => notesByLineOn(grid, [...ns].sort((x, y) => x.start - y.start), bars).find((l) => l.length > 0);
  const la = first(a);
  const lb = first(b);
  if (!la || !lb) throw new Error('melody profile: a melody without notes has no first line');
  const pa = profileLine(la);
  const pb = profileLine(lb);
  return pa.reduce((s, x, i) => s + Math.abs(x - pb[i]!), 0) / PROFILE_POINTS;
}

export function newEnough(next: readonly MelodyNote[], old: readonly MelodyNote[], bars: number): boolean {
  return newEnoughOn(COMMON_TIME_GRID, next, old, bars);
}

/** newEnough on the grid's lines. */
export function newEnoughOn(grid: MelodyGrid, next: readonly MelodyNote[], old: readonly MelodyNote[], bars: number): boolean {
  const mean = (ns: readonly MelodyNote[]) => ns.reduce((a, n) => a + n.midi, 0) / ns.length;
  return firstLineDistanceOn(grid, next, old, bars) >= NEW_CONTOUR_DISTANCE || Math.abs(mean(next) - mean(old)) >= MOVED_REGISTER;
}

export { CHORD_FUNCTIONS };
