// Drum fills from a vocabulary of figures (owner 2026-12-02: "this double clap or snare or tap tap-tap ... it's kinda
// repetitive ... a great variety so they don't sound the same everywhere. This applies beyond casperaki pop."). The
// legacy fill bank gave Dance, Bright Pop and Schlager (and the recipes built on them) the same five clap figures in
// every fill, and the other genres a handful of snare and tom figures. Here a fill is one of many figures (rolls that
// speed up, stutters, syncopated pushes, gaps, open-hat lifts, kick runs, call and response, tom runs, flams), each with
// its own drawn lanes, length and rhythm; a song keeps a palette of a few figures, so it has a character, and never
// plays the same fill twice.
//
// A fill is one bar on the engine's 32nd-note fill grid (8 slots a beat, as many beats as the song's metre has in a
// bar: drumStepsPerBar), played at the end of that bar: 'x' a hit,
// '0' clears the groove's hit there, '-' leaves the groove alone. A figure owns its lanes inside its window: the
// groove's snare in the window of a snare roll is cleared, so the fill replaces the backbeat rather than doubling it.

import type { Rng } from '@casperaki/music-theory';
import { beatsPerBar, drumStepsPerBar, type TimeSignature } from '@casperaki/song-schema';

const SLOTS_PER_BEAT = 8;
const SIXTEENTH = 2;

/** Electronic kits (Dance, Bright Pop, Schlager and the recipes on them) or played kits (the rest). */
export type FillFamily = 'electronic' | 'club' | 'live';
export type FillSize = 'small' | 'medium' | 'big';

type Cell = 'x' | '0' | '-';

/** One fill under construction: lane → a cell per slot of the bar. */
class FillGrid {
  readonly lanes: Record<string, Cell[]> = {};

  constructor(
    readonly start: number,
    /** The bar's slots (drumStepsPerBar, the legacy grid). */
    readonly slots: number,
  ) {
    if (!(start >= 0 && start < slots)) throw new Error(`fill: window start ${start} is outside the bar's 0..${slots - 1}`);
  }

  private lane(name: string): Cell[] {
    return (this.lanes[name] ??= Array.from({ length: this.slots }, () => '-'));
  }

  /** The lane is the figure's from the window's start: every slot cleared unless hit. */
  own(name: string, from = this.start): void {
    const l = this.lane(name);
    for (let s = from; s < this.slots; s++) if (l[s] !== 'x') l[s] = '0';
  }

  hit(name: string, slot: number): void {
    if (slot < this.start || slot >= this.slots) throw new Error(`fill: hit at slot ${slot} outside the window ${this.start}..${this.slots - 1}`);
    this.own(name);
    this.lane(name)[slot] = 'x';
  }

  /** Lane → grid string, lanes left untouched dropped. */
  toGrids(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, cells] of Object.entries(this.lanes)) if (cells.some((c) => c !== '-')) out[name] = cells.join('');
    return out;
  }
}

interface FigureInput {
  readonly rng: Rng;
  readonly grid: FillGrid;
  /** The window: from this slot to the end of the bar. */
  readonly start: number;
  readonly family: FillFamily;
}

type Figure = (input: FigureInput) => void;

const BACKBEAT = ['snareDrum1', 'snareDrum2', 'clap'];

/** The snare-like lanes a figure plays on (electronic kits: clap, the snares or both at once). The figure takes over
 *  the whole backbeat in its window, so the groove's clap or snare does not double it. */
function backbeat(rng: Rng, family: FillFamily, grid: FillGrid, from: number): string[] {
  for (const l of BACKBEAT) grid.own(l, from);
  return backbeatLanes(rng, family);
}

function backbeatLanes(rng: Rng, family: FillFamily): string[] {
  if (family === 'live') return [rng.pick(['snareDrum1', 'snareDrum1', 'snareDrum2'])];
  return rng.pick([['clap'], ['snareDrum1'], ['snareDrum2'], ['clap', 'snareDrum1'], ['clap', 'snareDrum2']]);
}

const HATS = ['hiHatClosed1', 'hiHatClosed2', 'hiHatOpen'];
const TOMS = ['tom1', 'tom2', 'tom3'];

/** Often a fill drops the hats under it (the space makes it speak). */
function maybeDropHats(rng: Rng, grid: FillGrid, start: number, share = 0.6): void {
  if (rng.next() < share) for (const h of HATS) grid.own(h, start);
}

/** A roll that speeds up: 8ths, then 16ths, then 32nds over the last stretch (shorter windows start further in). */
const roll: Figure = ({ rng, grid, start, family }) => {
  const lanes = backbeat(rng, family, grid, start);
  const len = grid.slots - start;
  const plan: number[] = rng.pick([
    [4, 2, 1], // 8ths, 16ths, 32nds
    [2, 2, 1], // 16ths speeding to 32nds
    [4, 4, 2], // 8ths to 16ths
    [2, 2, 2], // straight 16ths
  ]);
  const edges = [start, start + Math.floor(len / 2), start + Math.floor(len * 0.75), grid.slots];
  for (let part = 0; part < 3; part++) {
    for (let s = edges[part]!; s < edges[part + 1]!; s += plan[part]!) for (const l of lanes) grid.hit(l, s);
  }
  maybeDropHats(rng, grid, start);
};

/** A stutter: a drawn 16th (or 32nd) rhythm repeated on one sound. */
const stutter: Figure = ({ rng, grid, start, family }) => {
  const lanes = backbeat(rng, family, grid, start);
  const step = rng.next() < 0.7 ? SIXTEENTH : 1;
  const cells = (grid.slots - start) / step;
  const motif = rng.pick([[1, 0, 1, 1], [1, 1, 0, 1], [1, 0, 1, 0, 1, 1], [1, 1, 1, 0], [0, 1, 1, 1], [1, 0, 0, 1, 1, 1]]);
  let hits = 0;
  for (let i = 0; i < cells; i++) {
    if (motif[i % motif.length] === 1) {
      for (const l of lanes) grid.hit(l, start + i * step);
      hits++;
    }
  }
  if (hits === 0) for (const l of lanes) grid.hit(l, grid.slots - step);
  maybeDropHats(rng, grid, start, 0.4);
};

/** A syncopated push: accents in 3+3+2 sixteenths, snare and kick together, the hats out. */
const push: Figure = ({ rng, grid, start, family }) => {
  const lanes = [...backbeat(rng, family, grid, start), 'bassDrum1'];
  const groups = rng.pick([[3, 3, 2], [3, 3, 3, 3, 2, 2], [2, 3, 3], [3, 2, 3]]);
  let s = start;
  for (let i = 0; s < grid.slots; i++) {
    for (const l of lanes) grid.hit(l, s);
    s += groups[i % groups.length]! * SIXTEENTH;
  }
  for (const h of HATS) grid.own(h, start);
};

/** A gap: the groove stops for the window, now and then with a pickup on its last 16th. */
const gap: Figure = ({ rng, grid, start, family }) => {
  for (const l of ['bassDrum1', 'snareDrum1', 'snareDrum2', 'clap', ...HATS]) grid.own(l, start);
  const pickup = rng.pick(family === 'live' ? [undefined, 'snareDrum1', 'bassDrum1', 'tom3'] : [undefined, 'snareDrum1', 'clap', 'bassDrum1']);
  if (pickup) grid.hit(pickup, grid.slots - SIXTEENTH);
};

/** An open-hat lift: the kick out of the last beat, an open hat on its &, a snare or clap on the "a" now and then. */
const openLift: Figure = ({ rng, grid, start, family }) => {
  const lastBeat = Math.max(start, grid.slots - SLOTS_PER_BEAT);
  grid.own('bassDrum1', lastBeat);
  grid.own('hiHatClosed1', lastBeat);
  grid.hit('hiHatOpen', grid.slots - SLOTS_PER_BEAT / 2);
  if (start < lastBeat) grid.hit('hiHatOpen', start);
  if (rng.next() < 0.6) for (const l of backbeatLanes(rng, family)) grid.hit(l, grid.slots - SIXTEENTH);
};

/** A kick run: 16th kicks (or a drawn rhythm of them) into the downbeat, a snare or clap on top now and then. */
const kickRun: Figure = ({ rng, grid, start, family }) => {
  const from = Math.max(start, grid.slots - SLOTS_PER_BEAT * rng.pick([1, 1, 2]));
  const motif = rng.pick([[1], [1, 0, 1, 1], [1, 1, 0, 1]]);
  for (let s = from, i = 0; s < grid.slots; s += SIXTEENTH, i++) if (motif[i % motif.length] === 1) grid.hit('bassDrum1', s);
  if (rng.next() < 0.5) for (const l of backbeatLanes(rng, family)) grid.hit(l, grid.slots - SLOTS_PER_BEAT / 2);
  maybeDropHats(rng, grid, from, 0.5);
};

/** Call and response: two sounds trading 8ths or 16ths. */
const callResponse: Figure = ({ rng, grid, start, family }) => {
  const pairs = family === 'live'
    ? [['snareDrum1', 'tom1'], ['snareDrum1', 'bassDrum1'], ['tom1', 'tom3'], ['snareDrum1', 'tom2']]
    : [['clap', 'snareDrum1'], ['clap', 'bassDrum1'], ['snareDrum2', 'clap'], ['snareDrum1', 'bassDrum1']];
  const [a, b] = rng.pick(pairs) as [string, string];
  for (const l of BACKBEAT) grid.own(l, start);
  const step = rng.next() < 0.5 ? SIXTEENTH : SIXTEENTH * 2;
  for (let s = start, i = 0; s < grid.slots; s += step, i++) grid.hit(i % 2 === 0 ? a : b, s);
  maybeDropHats(rng, grid, start, 0.5);
};

/** A tom run: 16ths (or 8ths, or dotted 16ths) down the toms, sometimes up, sometimes led by the snare. */
const tomRun: Figure = ({ rng, grid, start, family }) => {
  const order = rng.next() < 0.75 ? TOMS : [...TOMS].reverse();
  for (const l of BACKBEAT) grid.own(l, start);
  const lead = rng.next() < 0.5 ? backbeatLanes(rng, family)[0]! : undefined;
  const step = rng.pick([SIXTEENTH, SIXTEENTH, SIXTEENTH * 2, 3]); // 16ths, 8ths or dotted 16ths
  const slots: number[] = [];
  for (let s = start; s < grid.slots; s += step) slots.push(s);
  const voices = lead ? [lead, ...order] : order;
  slots.forEach((s, i) => grid.hit(voices[Math.min(voices.length - 1, Math.floor((i * voices.length) / slots.length))]!, s));
  if (rng.next() < 0.5) grid.hit('bassDrum1', start);
  for (const h of HATS) grid.own(h, start);
};

/** Flams and ruffs: 32nd doubles on the 8ths (a drag into each hit). */
const flams: Figure = ({ rng, grid, start, family }) => {
  const lane = backbeat(rng, family, grid, start)[0]!;
  const every = rng.pick([SLOTS_PER_BEAT / 2, SLOTS_PER_BEAT / 2, SLOTS_PER_BEAT]);
  for (let s = start; s + 1 < grid.slots; s += every) {
    grid.hit(lane, s);
    grid.hit(lane, s + 1);
  }
  maybeDropHats(rng, grid, start, 0.4);
};

/** Dotted 8ths across the beat: a hit every three 16ths (snare, toms or kick and clap). */
const dotted: Figure = ({ rng, grid, start, family }) => {
  for (const l of BACKBEAT) grid.own(l, start);
  const lanes = family === 'live' ? rng.pick([['snareDrum1'], ['tom2'], ['snareDrum1', 'bassDrum1']]) : rng.pick([['clap'], ['snareDrum1'], ['clap', 'bassDrum1']]);
  for (let s = start; s < grid.slots; s += SIXTEENTH * 3) for (const l of lanes) grid.hit(l, s);
  maybeDropHats(rng, grid, start, 0.5);
};

/** A ghost push (owner 2026-12-02/03, the chorus fill of "Casper Pop – new arrangement": "something syncopated in the
 *  middle of the chorus", "like the syncopated snare beat at the end of the intro", "without the entire clap sequence
 *  after the fill"): the clap drops out for the window and one snare lands on an off 16th, mostly the "e" after the
 *  window's first beat (the approved fill: 2 beats, the snare on the "e" of 3), now and then its "a". The backbeat snare
 *  plays on. */
const ghostPush: Figure = ({ rng, grid, start }) => {
  grid.own('clap', start);
  grid.hit('snareDrum2', start + rng.pick([2, 2, 2, 6].filter((d) => start + d < grid.slots)));
};

/** The lanes that take accents and ghost notes: the snares, the clap and the toms (not the kick or the hats). */
const ACCENTED = new Set([...BACKBEAT, ...TOMS]);

/**
 * Accents and ghost notes (owner 2026-12-05, EDM fills "more varied/professional"): on each snare, clap or tom lane the
 * fill's last hit is an accent ('a', full velocity) and its hits between beats in the first half of the window are
 * ghost notes ('g', soft), so a fill grows into the downbeat instead of every hit at the level of its place in the bar.
 */
export function withAccents(ts: TimeSignature, grids: Readonly<Record<string, string>>, start: number): Record<string, string> {
  const slots = drumStepsPerBar(ts, 'legacy');
  const out: Record<string, string> = {};
  for (const [lane, grid] of Object.entries(grids)) {
    if (!ACCENTED.has(lane)) {
      out[lane] = grid;
      continue;
    }
    if (grid.length !== slots) throw new Error(`fill accents: lane ${lane} has ${grid.length} cells, a ${ts} bar ${slots}`);
    const cells = [...grid];
    const hits = cells.flatMap((c, i) => (c === 'x' && i >= start ? [i] : []));
    const half = start + (slots - start) / 2;
    hits.forEach((slot, k) => {
      if (k === hits.length - 1) cells[slot] = 'a';
      else if (slot < half && slot % SLOTS_PER_BEAT !== 0) cells[slot] = 'g';
    });
    out[lane] = cells.join('');
  }
  return out;
}

/** The figures by name, and how often each family reaches for them. */
const FIGURES: Readonly<Record<string, Figure>> = { roll, stutter, push, gap, openLift, kickRun, callResponse, tomRun, flams, dotted, ghostPush };
const FAMILY_WEIGHTS: Readonly<Record<FillFamily, Readonly<Record<string, number>>>> = {
  electronic: { roll: 4, stutter: 4, push: 3, gap: 3, openLift: 3, kickRun: 3, callResponse: 2, dotted: 2, tomRun: 1, flams: 1 },
  live: { tomRun: 5, roll: 3, flams: 3, push: 2, callResponse: 3, dotted: 2, gap: 2, openLift: 1, stutter: 1 },
  // EDM (owner 2026-12-02, "more club-like"): what a dance track does at a phrase end; no drummer's figures (toms,
  // flams, trading hits).
  club: { gap: 5, stutter: 4, openLift: 4, kickRun: 3, roll: 3, push: 1 },
};

/** Figures learned from feedback, drawn only in songs made since (RECIPE_LESSONS_PARAM): the palettes of songs made
 *  before stay as they were. */
const LESSON_WEIGHTS: Readonly<Record<FillFamily, Readonly<Record<string, number>>>> = {
  electronic: { ghostPush: 3 },
  club: {},
  live: {},
};

const CORE_FIGURE: Readonly<Record<FillFamily, string>> = { electronic: 'roll', club: 'gap', live: 'tomRun' };

/** Window lengths (beats) by fill size. */
const WINDOW_BEATS: Readonly<Record<FillFamily, Readonly<Record<FillSize, readonly number[]>>>> = {
  // Electronic fills stay short: a whole bar of fill stops a dance groove for too long.
  electronic: { small: [0.5, 1, 1], medium: [1, 1.5, 2], big: [1.5, 2, 2, 3] },
  live: { small: [0.5, 1, 1], medium: [1, 1.5, 2], big: [2, 2, 3, 4] },
  // Club fills are short: the groove carries a dance track, risers and the build's snare roll do the lifting.
  club: { small: [0.5, 0.5, 1], medium: [0.5, 1, 1], big: [1, 1, 2] },
};

/** The window lengths of a fill of `size`, those that fit a bar of `ts` (all of them in common time). */
function windowBeats(ts: TimeSignature, family: FillFamily, size: FillSize): readonly number[] {
  const fit = WINDOW_BEATS[family][size].filter((b) => b <= beatsPerBar(ts));
  if (fit.length === 0) throw new Error(`fill vocabulary: no ${size} ${family} fill fits a ${ts} bar`);
  return fit;
}

function weightedPick(rng: Rng, weights: Readonly<Record<string, number>>, exclude: ReadonlySet<string> = new Set()): string {
  const entries = Object.entries(weights).filter(([k, w]) => w > 0 && !exclude.has(k));
  if (entries.length === 0) throw new Error('fill vocabulary: no figure left to pick');
  let roll = rng.next() * entries.reduce((n, [, w]) => n + w, 0);
  for (const [k, w] of entries) if ((roll -= w) < 0) return k;
  return entries[entries.length - 1]![0];
}

/** A song's fills: a palette of figures drawn once (its character), fills that never repeat. */
export class SongFills {
  private readonly palette: Readonly<Record<string, number>>;
  private readonly used = new Set<string>();
  private lastFigure: string | undefined;

  constructor(
    /** The song's metre: the fills fill its bars. */
    private readonly ts: TimeSignature,
    private readonly rng: Rng,
    private readonly family: FillFamily,
    /** The song is made with the figures learned from feedback (LESSON_WEIGHTS). */
    lessons = false,
    /** The fills carry accents and ghost notes (withAccents; EDM builds). */
    private readonly accents = false,
    /** The figures to draw from (another song's palette, `palette`): none drawn then. */
    given?: Readonly<Record<string, number>>,
  ) {
    if (given !== undefined) {
      this.palette = given;
      return;
    }
    const weights = lessons ? { ...FAMILY_WEIGHTS[family], ...LESSON_WEIGHTS[family] } : FAMILY_WEIGHTS[family];
    const size = rng.pick([4, 5, 6]);
    // Every song keeps its family's signature figure: tom runs on a played kit, a roll on an electronic one.
    const chosen = new Set<string>([CORE_FIGURE[family]]);
    while (chosen.size < size) chosen.add(weightedPick(rng, weights, chosen));
    this.palette = Object.fromEntries([...chosen].map((k) => [k, (weights as Readonly<Record<string, number>>)[k]!]));
  }

  /** True with this probability, from the song's fill stream. */
  coin(share: number): boolean {
    return this.rng.next() < share;
  }

  /** The figures this song draws from, with their weights. */
  get weights(): Readonly<Record<string, number>> {
    return this.palette;
  }

  /** The fills carry accents and ghost notes. */
  get accented(): boolean {
    return this.accents;
  }

  /** The figures this song draws from. */
  get figures(): readonly string[] {
    return Object.keys(this.palette);
  }

  /** The song's metre. */
  get timeSignature(): TimeSignature {
    return this.ts;
  }

  /** One new fill of this size: lane → a cell per slot of the metre's bar (drumStepsPerBar). Never the same as an earlier fill of the song (when the palette
   *  can still make a new one), and never the same figure twice in a row. */
  next(size: FillSize): Record<string, string> {
    let last: Record<string, string> | undefined;
    for (let attempt = 0; attempt < 24; attempt++) {
      const name = weightedPick(this.rng, this.palette, this.lastFigure && Object.keys(this.palette).length > 1 ? new Set([this.lastFigure]) : new Set());
      const beats = this.rng.pick(windowBeats(this.ts, this.family, size));
      const slots = drumStepsPerBar(this.ts, 'legacy');
      const start = slots - beats * SLOTS_PER_BEAT;
      const grid = new FillGrid(start, slots);
      FIGURES[name]!({ rng: this.rng, grid, start, family: this.family });
      const grids = this.accents ? withAccents(this.ts, grid.toGrids(), start) : grid.toGrids();
      const key = JSON.stringify(Object.entries(grids).sort());
      last = grids;
      if (this.used.has(key)) continue;
      this.used.add(key);
      this.lastFigure = name;
      return grids;
    }
    if (!last) throw new Error('fill vocabulary: no fill made');
    return last;
  }
}

/** One fill of the named figure over the last `beats` beats of the bar (a section's own fill, SECTION_FILLS_PARAM). */
export function figureFill(ts: TimeSignature, rng: Rng, family: FillFamily, figure: string, beats: number): Record<string, string> {
  const make = FIGURES[figure];
  if (!make) throw new Error(`fill vocabulary: no figure "${figure}" (${Object.keys(FIGURES).join(', ')})`);
  const bar = beatsPerBar(ts);
  if (!(beats > 0 && beats <= bar && Number.isInteger(beats * 2))) throw new Error(`fill vocabulary: ${beats} beats is not a fill window (half beats, up to ${bar} in ${ts})`);
  const slots = drumStepsPerBar(ts, 'legacy');
  const start = slots - beats * SLOTS_PER_BEAT;
  const grid = new FillGrid(start, slots);
  make({ rng, grid, start, family });
  return grid.toGrids();
}

/** The fill family of a base genre. */
export function fillFamily(genre: string): FillFamily {
  return genre === 'edm' || genre === 'brightPop' || genre === 'schlager' ? 'electronic' : 'live';
}
