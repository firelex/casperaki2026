// Learn for guitar and bass (owner 2026-11-29: "add the same education view to the guitar part ... and perhaps the
// bass"): each note on a string and fret, chosen like the piano's fingering as the cheapest path through every way of
// playing each note or chord (dynamic programming). A chord's notes go on different strings within four frets (one
// finger per fret); the hand's position (the fret its first finger is at) moves as little as possible from one note or
// chord to the next; low frets and open strings come cheaper. The fretting finger is 1 (index) to 4 (little finger),
// 0 for an open string.

/** Standard tunings, lowest string first. */
export const GUITAR_TUNING: readonly number[] = [40, 45, 50, 55, 59, 64];
export const BASS_TUNING: readonly number[] = [28, 33, 38, 43];
export const MAX_FRET = 15;

/** The weights: a fret's cost (low frets and open strings come cheaper), and moving the hand (a shift, plus per fret). */
export const FRET_W = { fret: 0.2, shift: 2, perFret: 0.2 };

export interface FretPos {
  /** 0 = the lowest string. */
  readonly string: number;
  readonly fret: number;
  /** The fretting finger: 1 (index) to 4 (little), 0 for an open string. */
  readonly finger: number;
}

/** Notes struck together: within an eighth of a beat of a group's first note (a recorded strum's strings come a
 *  few milliseconds apart; owner 2026-11-29, the rhythm slashes were not accurate). In time order, with the indices of
 *  their notes and how long the group rings. */
export function strikes(notes: readonly { start: number; length: number }[]): { start: number; length: number; idx: number[] }[] {
  const order = notes.map((_, i) => i).sort((a, b) => notes[a]!.start - notes[b]!.start);
  const out: { start: number; length: number; idx: number[] }[] = [];
  for (const i of order) {
    const n = notes[i]!;
    const g = out[out.length - 1];
    if (g && n.start - g.start < 0.125) {
      g.idx.push(i);
      g.length = Math.max(g.length, n.start + n.length - g.start);
    } else out.push({ start: n.start, length: n.length, idx: [i] });
  }
  return out;
}

/** How a part is learnt: on the piano, or on a fretboard (by its sound's type). */
export function learnKind(lowLevelType: string | undefined): 'piano' | 'guitar' | 'bass' {
  if (lowLevelType?.startsWith('basses')) return 'bass';
  if (lowLevelType?.startsWith('acousticGuitars') || lowLevelType?.startsWith('electricGuitars')) return 'guitar';
  return 'piano';
}

interface Choice {
  /** Per note of the group (low to high), its string and fret; undefined for one left out (out of reach). */
  readonly at: readonly ({ string: number; fret: number } | undefined)[];
  /** The fret the first finger is at (undefined: only open strings). */
  readonly position: number | undefined;
  readonly cost: number;
}

/** Every way to play these pitches (low to high) on different strings within four frets; out-of-reach notes left out
 *  (the fewest possible). The cheapest few dozen. */
function choices(pitches: readonly number[], tuning: readonly number[]): Choice[] {
  const out: Choice[] = [];
  const walk = (i: number, used: Set<number>, acc: ({ string: number; fret: number } | undefined)[], lo0 = Infinity, hi0 = -Infinity) => {
    if (i === pitches.length) {
      const fretted = acc.filter((a): a is { string: number; fret: number } => a !== undefined && a.fret > 0).map((a) => a.fret);
      const lo = fretted.length ? Math.min(...fretted) : undefined;
      const hi = fretted.length ? Math.max(...fretted) : undefined;
      if (lo !== undefined && hi! - lo > 3) return;
      const missing = acc.filter((a) => a === undefined).length;
      const cost = missing * 20 + acc.reduce((c, a) => c + (a ? a.fret * FRET_W.fret : 0), 0);
      // The hand can be anywhere its four fingers reach every fretted note: its first finger from the highest fret
      // less three up to the lowest.
      if (lo === undefined) out.push({ at: [...acc], position: undefined, cost });
      else for (let p = Math.max(1, hi! - 3); p <= lo; p++) out.push({ at: [...acc], position: p, cost });
      return;
    }
    tuning.forEach((open, s) => {
      const fret = pitches[i]! - open;
      if (fret < 0 || fret > MAX_FRET || used.has(s)) return;
      // (more than four frets apart already: no hand plays it)
      const lo = fret > 0 ? Math.min(lo0, fret) : lo0;
      const hi = fret > 0 ? Math.max(hi0, fret) : hi0;
      if (hi - lo > 3) return;
      used.add(s);
      walk(i + 1, used, [...acc, { string: s, fret }], lo, hi);
      used.delete(s);
    });
    // A note may also be left out (out of reach, or a chord too wide for one hand: owner 2026-11-29, Learn crashed on
    // one); the ways leaving out the fewest are kept.
    walk(i + 1, used, [...acc, undefined], lo0, hi0);
  };
  walk(0, new Set(), []);
  const fewestMissing = Math.min(...out.map((c) => c.at.filter((a) => a === undefined).length));
  return out
    .filter((c) => c.at.filter((a) => a === undefined).length === fewestMissing)
    .sort((a, b) => a.cost - b.cost)
    .slice(0, 80);
}

/** The cost of the hand moving from one choice to the next. */
function move(a: Choice, b: Choice): number {
  if (a.position === undefined || b.position === undefined) return 0;
  return a.position === b.position ? 0 : FRET_W.shift + FRET_W.perFret * Math.abs(a.position - b.position);
}

/**
 * The fretting fingers of one choice (per note; 0 for an open string): one finger per fret from the hand's position,
 * notes on the same fret taking rising fingers string by string (Am: 2 3 1), several strings on the hand's first fret
 * a barre with the first finger (F: 1 3 4 2 1 1); never past the fourth.
 */
function chordFingers(c: Choice): (number | undefined)[] {
  const fingers: (number | undefined)[] = c.at.map((a) => (a ? (a.fret === 0 ? 0 : undefined) : undefined));
  const fretted = c.at
    .map((a, i) => ({ a, i }))
    .filter((x): x is { a: { string: number; fret: number }; i: number } => x.a !== undefined && x.a.fret > 0)
    .sort((x, y) => x.a.fret - y.a.fret || x.a.string - y.a.string);
  const barre = fretted.filter((x) => x.a.fret === c.position).length >= 2 && fretted.some((x) => x.a.fret > c.position!);
  let last = 0;
  for (const { a, i } of fretted) {
    const natural = a.fret - c.position! + 1;
    const f = barre && a.fret === c.position ? 1 : Math.min(4, Math.max(natural, last + 1));
    fingers[i] = f;
    last = Math.max(last, f);
  }
  return fingers;
}

/** Each note's string, fret and finger (in the order given), undefined for a note out of reach. */
export function fretNotes(notes: readonly { pitch: number; start: number; length: number }[], tuning: readonly number[]): (FretPos | undefined)[] {
  const out: (FretPos | undefined)[] = notes.map(() => undefined);
  if (notes.length === 0) return out;
  const groups = strikes(notes)
    .map(({ idx }) => {
      const pitches = [...new Set(idx.map((i) => notes[i]!.pitch))].sort((a, b) => a - b);
      return { pitches, from: pitches.map((p) => idx.filter((i) => notes[i]!.pitch === p)) };
    });
  const states = groups.map((g) => choices(g.pitches, tuning));
  let cost = states[0]!.map((c) => c.cost);
  const back: number[][] = [states[0]!.map(() => -1)];
  for (let g = 1; g < groups.length; g++) {
    const next: number[] = [];
    const from: number[] = [];
    for (const c of states[g]!) {
      let best = Infinity;
      let arg = -1;
      states[g - 1]!.forEach((p, j) => {
        const x = cost[j]! + move(p, c);
        if (x < best - 1e-9) {
          best = x;
          arg = j;
        }
      });
      next.push(best + c.cost);
      from.push(arg);
    }
    cost = next;
    back.push(from);
  }
  // The hand's position carries over a group of open strings (its fingers stay where they were).
  const picked: Choice[] = [];
  let k = cost.indexOf(Math.min(...cost));
  for (let g = groups.length - 1; g >= 0; g--) {
    picked[g] = states[g]![k]!;
    k = back[g]![k]!;
  }
  picked.forEach((c, g) => {
    const fingers = chordFingers(c);
    c.at.forEach((a, i) => {
      if (!a) return;
      groups[g]!.from[i]!.forEach((n) => (out[n] = { string: a.string, fret: a.fret, finger: fingers[i]! }));
    });
  });
  return out;
}
