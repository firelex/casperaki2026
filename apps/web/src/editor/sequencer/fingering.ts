// Right-hand piano fingering for the learn view (owner 2026-11-29: the score above the piano "so the user can actually
// learn how to play things"). Fingers are 1 (thumb) to 5 (little finger). The fingering is the cheapest path through
// every way of fingering each note or chord (dynamic programming), with costs after Parncutt et al. (1997), "An
// ergonomic model of keyboard fingering":
//   - each pair of fingers has comfortable and practical spans (in semitones, from the lower-numbered finger's note
//     to the higher-numbered one's; negative: the thumb passing under, a finger crossing over); going past them costs;
//   - spans narrower or wider than relaxed cost a little, twice as much with the thumb;
//   - the same finger on two different notes in a row costs a lot (a repeated note keeps its finger for free);
//   - the fourth and fifth fingers cost a little on their own (not in a chord), the thumb and the fifth finger on a
//     black key too, and 3 then 4;
//   - a third (3 or 4 semitones) on two neighbouring fingers costs a lot: a third skips a finger;
//   - after a rest of a beat or more the hand can move freely, so the move there costs less.
// The notes of a chord (starting together) are fingered low to high with rising fingers, a chord spanning a fifth or
// more with the thumb at the bottom and the fifth finger on top; with more than five notes, the top five are fingered.

const BLACK = new Set([1, 3, 6, 8, 10]);
const isBlack = (midi: number) => BLACK.has(((midi % 12) + 12) % 12);

/** [minPractical, minComfortable, minRelaxed, maxRelaxed, maxComfortable, maxPractical] per finger pair (right hand). */
const SPANS: Readonly<Record<string, readonly [number, number, number, number, number, number]>> = {
  '1-2': [-5, -3, 1, 5, 8, 10],
  '1-3': [-4, -2, 3, 7, 10, 12],
  '1-4': [-3, -1, 5, 9, 12, 14],
  '1-5': [-1, 1, 7, 10, 13, 15],
  '2-3': [1, 1, 1, 2, 3, 5],
  '2-4': [1, 1, 3, 4, 5, 7],
  '2-5': [2, 2, 5, 6, 8, 10],
  '3-4': [1, 1, 1, 2, 2, 4],
  '3-5': [1, 1, 3, 4, 5, 7],
  '4-5': [1, 1, 1, 2, 3, 5],
};

/** The cost of playing `p1` with finger `f1` and then (or together with) `p2` with `f2`. */
function pairCost(f1: number, p1: number, f2: number, p2: number): number {
  if (f1 === f2) return p1 === p2 ? 0 : 8 + Math.abs(p2 - p1);
  const lo = Math.min(f1, f2);
  const hi = Math.max(f1, f2);
  const d = f1 < f2 ? p2 - p1 : p1 - p2;
  const [minP, minC, minR, maxR, maxC, maxP] = SPANS[`${lo}-${hi}`]!;
  const thumb = lo === 1 ? 2 : 1;
  let c = 0;
  if (d > maxC) c += 2 * (d - maxC);
  if (d < minC) c += 2 * (minC - d);
  if (d > maxP) c += 10 * (d - maxP);
  if (d < minP) c += 10 * (minP - d);
  if (d < minR) c += thumb * (minR - d);
  if (d > maxR) c += thumb * (d - maxR);
  if ((f1 === 3 && f2 === 4) || (f1 === 4 && f2 === 3)) c += 1;
  // A third skips a finger (owner 2026-11-29: "a third should never get two adjacent fingers"): 1-3, 2-4, 3-5.
  if (Math.abs(f2 - f1) === 1 && (Math.abs(p2 - p1) === 3 || Math.abs(p2 - p1) === 4)) c += 6;
  return c;
}

/** The cost of one finger on one key (the fourth and fifth fingers are weak alone, not in a chord). */
function noteCost(f: number, p: number, inChord: boolean): number {
  let c = f >= 4 && !inChord ? 1 : 0;
  if (isBlack(p) && (f === 1 || f === 5)) c += 1;
  return c;
}

/** Every way to finger `k` notes low to high with rising fingers (1..5). */
function combos(k: number): number[][] {
  const out: number[][] = [];
  const walk = (from: number, acc: number[]) => {
    if (acc.length === k) return void out.push(acc);
    for (let f = from; f <= 5; f++) walk(f + 1, [...acc, f]);
  };
  walk(1, []);
  return out;
}

interface Group {
  readonly start: number;
  readonly end: number;
  /** Pitches low to high (at most five), with the indices of the input notes they came from. */
  readonly pitches: number[];
  readonly from: number[][];
}

/** The right hand's finger for each note (in the order given; undefined for notes below a chord's top five). */
export function fingerRightHand(notes: readonly { pitch: number; start: number; length: number }[]): (number | undefined)[] {
  const out: (number | undefined)[] = notes.map(() => undefined);
  if (notes.length === 0) return out;
  // Notes starting together (to the millibeat) are a chord.
  const byStart = new Map<number, number[]>();
  notes.forEach((n, i) => {
    const k = Math.round(n.start * 1000);
    byStart.set(k, [...(byStart.get(k) ?? []), i]);
  });
  const groups: Group[] = [...byStart.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, idx]) => {
      const pitches = [...new Set(idx.map((i) => notes[i]!.pitch))].sort((a, b) => a - b).slice(-5);
      return {
        start: notes[idx[0]!]!.start,
        end: Math.max(...idx.map((i) => notes[i]!.start + notes[i]!.length)),
        pitches,
        from: pitches.map((p) => idx.filter((i) => notes[i]!.pitch === p)),
      };
    });
  const states = groups.map((g) => combos(g.pitches.length));
  // A chord spanning a fifth or more is held with the hand open: the thumb at the bottom, the fifth finger on top.
  const frame = (g: Group, s: number[]) =>
    g.pitches.length > 1 && g.pitches[g.pitches.length - 1]! - g.pitches[0]! >= 7 ? (s[0] === 1 ? 0 : 1) + (s[s.length - 1] === 5 ? 0 : 1) : 0;
  const inner = (g: Group, s: number[]) =>
    frame(g, s) + s.reduce((c, f, i) => c + noteCost(f, g.pitches[i]!, g.pitches.length > 1) + (i > 0 ? pairCost(s[i - 1]!, g.pitches[i - 1]!, f, g.pitches[i]!) : 0), 0);
  // The move from one group to the next: its top notes and its bottom notes (one pair for single notes).
  const move = (a: Group, sa: number[], b: Group, sb: number[]) => {
    const top = pairCost(sa[sa.length - 1]!, a.pitches[a.pitches.length - 1]!, sb[sb.length - 1]!, b.pitches[b.pitches.length - 1]!);
    const bottom = a.pitches.length > 1 || b.pitches.length > 1 ? pairCost(sa[0]!, a.pitches[0]!, sb[0]!, b.pitches[0]!) : 0;
    const free = b.start - a.end >= 1 ? 0.2 : 1;
    return (top + bottom) * free;
  };
  let cost = states[0]!.map((s) => inner(groups[0]!, s));
  const back: number[][] = [states[0]!.map(() => -1)];
  for (let g = 1; g < groups.length; g++) {
    const next: number[] = [];
    const from: number[] = [];
    states[g]!.forEach((s) => {
      let best = Infinity;
      let arg = -1;
      states[g - 1]!.forEach((ps, j) => {
        const c = cost[j]! + move(groups[g - 1]!, ps, groups[g]!, s);
        if (c < best - 1e-9) {
          best = c;
          arg = j;
        }
      });
      next.push(best + inner(groups[g]!, s));
      from.push(arg);
    });
    cost = next;
    back.push(from);
  }
  let k = cost.indexOf(Math.min(...cost));
  for (let g = groups.length - 1; g >= 0; g--) {
    const s = states[g]![k]!;
    groups[g]!.from.forEach((idx, i) => idx.forEach((n) => (out[n] = s[i])));
    k = back[g]![k]!;
  }
  return out;
}
