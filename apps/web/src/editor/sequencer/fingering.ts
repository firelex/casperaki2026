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
//   - a rest of a beat or more ends a phrase: the hand starts the next one afresh, and a phrase opening like an
//     earlier one (three notes or more) is fingered like it;
//   - a finger crossing over the thumb (or the thumb passing under) is everyday technique: a small cost;
//   - a leap the hand cannot stretch is a move of the hand: a flat cost.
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

/** The weights (owner 2026-11-29: crossing over the thumb, "Übersetzen", is everyday technique, cheaper than starting a
 *  phrase on the weak fingers; a phrase that opens like an earlier one is fingered like it). */
export const WEIGHTS = {
  /** A finger crossing over the thumb, or the thumb passing under (plus `crossPerSemitone` beyond a whole tone). */
  cross: 3,
  crossPerSemitone: 1,
  /** Another finger on a repeated note (finger substitution). */
  substitute: 1,
  /** A leap past what the hand can stretch: the hand moves (a flat cost, not a stretch). */
  shift: 6,
  /** The fourth and the fifth finger alone. */
  weak4: 1,
  weak5: 0.5,
  /** A phrase's opening fingered unlike the earlier phrase that opens the same way (per note). */
  unlikeEarlier: 3,
  /** The hand's move across a rest of a beat or more costs this share (it has time to move, but stays if it can). */
  acrossRest: 0.2,
};
// (Chosen by searching the weights against the textbook scales, the 1-3-5 triad, the owner's 3 2 1 2 on "did you
// notice me yet" and "Casper pop I go" opening like "Casper pop I hit": test/fingering.test.ts.)

/** The cost of playing `p1` with finger `f1` and then (or together with) `p2` with `f2`. */
function pairCost(f1: number, p1: number, f2: number, p2: number): number {
  if (f1 === f2) return p1 === p2 ? 0 : 8 + Math.abs(p2 - p1);
  if (p1 === p2) return WEIGHTS.substitute;
  const lo = Math.min(f1, f2);
  const hi = Math.max(f1, f2);
  const d = f1 < f2 ? p2 - p1 : p1 - p2;
  const [minP, minC, minR, maxR, maxC, maxP] = SPANS[`${lo}-${hi}`]!;
  // Past what the hand can stretch: it moves instead.
  if (d > maxP || d < minP) return WEIGHTS.shift;
  const thumb = lo === 1 ? 2 : 1;
  // The thumb on the far side of the other finger: a crossing (over, or under), everyday technique.
  const crossing = lo === 1 && d < 0;
  let c = 0;
  if (d > maxC) c += 2 * (d - maxC);
  if (d < minC) c += 2 * (minC - d);
  if (crossing) c += WEIGHTS.cross + WEIGHTS.crossPerSemitone * Math.max(0, -d - 2);
  else if (d < minR) c += thumb * (minR - d);
  if (d > maxR) c += thumb * (d - maxR);
  if ((f1 === 3 && f2 === 4) || (f1 === 4 && f2 === 3)) c += 1;
  // A third skips a finger (owner 2026-11-29: "a third should never get two adjacent fingers"): 1-3, 2-4, 3-5 (a
  // finger crossing the thumb is another matter).
  // (Only a finger crossing over the thumb on the way down is exempt.)
  if (!(crossing && overThumbDown(f1, p1, f2, p2)) && Math.abs(f2 - f1) === 1 && (Math.abs(p2 - p1) === 3 || Math.abs(p2 - p1) === 4)) c += 6;
  return c;
}

/** A finger crossing over the thumb on the way down (Übersetzen): the thumb plays, then a finger lands below it. */
function overThumbDown(f1: number, p1: number, f2: number, p2: number): boolean {
  return f1 === 1 && f2 > 1 && p2 < p1;
}

/** The cost of one finger on one key (the fourth and fifth fingers are weak alone, not in a chord). */
function noteCost(f: number, p: number, inChord: boolean): number {
  let c = inChord ? 0 : f === 4 ? WEIGHTS.weak4 : f === 5 ? WEIGHTS.weak5 : 0;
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

/** The cheapest fingering of one phrase (a finger per note of each group), with `bias` added per group and choice. */
function fingerPhrase(groups: readonly Group[], bias: (gi: number, state: readonly number[]) => number): number[][] {
  const states = groups.map((g) => combos(g.pitches.length));
  // A chord spanning a fifth or more is held with the hand open: the thumb at the bottom, the fifth finger on top.
  const frame = (g: Group, st: readonly number[]) =>
    g.pitches.length > 1 && g.pitches[g.pitches.length - 1]! - g.pitches[0]! >= 7 ? (st[0] === 1 ? 0 : 1) + (st[st.length - 1] === 5 ? 0 : 1) : 0;
  const inner = (gi: number, st: readonly number[]) => {
    const g = groups[gi]!;
    return bias(gi, st) + frame(g, st) + st.reduce((c, f, i) => c + noteCost(f, g.pitches[i]!, g.pitches.length > 1) + (i > 0 ? pairCost(st[i - 1]!, g.pitches[i - 1]!, f, g.pitches[i]!) : 0), 0);
  };
  // The move from one group to the next: its top notes and its bottom notes (one pair for single notes).
  const move = (a: Group, sa: readonly number[], b: Group, sb: readonly number[]) => {
    // A note repeated by the same finger is no harder on a weak finger: its weakness is not charged again (owner
    // 2026-11-29: "did you type back" went to the thumb to save it).
    if (sa.length === 1 && sb.length === 1 && sa[0] === sb[0] && a.pitches[0] === b.pitches[0]) return -noteCost(sb[0]!, b.pitches[0]!, false) + (isBlack(b.pitches[0]!) && (sb[0] === 1 || sb[0] === 5) ? 1 : 0);
    const top = pairCost(sa[sa.length - 1]!, a.pitches[a.pitches.length - 1]!, sb[sb.length - 1]!, b.pitches[b.pitches.length - 1]!);
    const bottom = a.pitches.length > 1 || b.pitches.length > 1 ? pairCost(sa[0]!, a.pitches[0]!, sb[0]!, b.pitches[0]!) : 0;
    return (top + bottom) * (b.start - a.end >= 1 ? WEIGHTS.acrossRest : 1);
  };
  let cost = states[0]!.map((st) => inner(0, st));
  const back: number[][] = [states[0]!.map(() => -1)];
  for (let g = 1; g < groups.length; g++) {
    const next: number[] = [];
    const from: number[] = [];
    states[g]!.forEach((st) => {
      let best = Infinity;
      let arg = -1;
      states[g - 1]!.forEach((ps, j) => {
        const c = cost[j]! + move(groups[g - 1]!, ps, groups[g]!, st);
        if (c < best - 1e-9) {
          best = c;
          arg = j;
        }
      });
      next.push(best + inner(g, st));
      from.push(arg);
    });
    cost = next;
    back.push(from);
  }
  const out: number[][] = groups.map(() => []);
  let k = cost.indexOf(Math.min(...cost));
  for (let g = groups.length - 1; g >= 0; g--) {
    out[g] = states[g]![k]!;
    k = back[g]![k]!;
  }
  return out;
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
  // One pass over the whole part (a rest of a beat or more makes the hand's move there cheaper); then again, a phrase
  // (notes between such rests) opening like an earlier one (three single notes or more) nudged to its fingering
  // (owner 2026-11-29: "the second line typically would start like the first").
  const phraseOf: number[] = [];
  let ph = 0;
  groups.forEach((g, i) => {
    if (i > 0 && g.start - groups[i - 1]!.end >= 1) ph++;
    phraseOf.push(ph);
  });
  const first = fingerPhrase(groups, () => 0);
  const starts = groups.map((_, i) => i).filter((i) => i === 0 || phraseOf[i] !== phraseOf[i - 1]);
  const single = (i: number) => (groups[i]!.pitches.length === 1 ? groups[i]!.pitches[0]! : NaN);
  const want = new Map<number, number>();
  starts.forEach((s, k) => {
    for (const earlier of starts.slice(0, k)) {
      let n = 0;
      while (s + n < groups.length && phraseOf[s + n] === phraseOf[s] && earlier + n < s && phraseOf[earlier + n] === phraseOf[earlier] && single(s + n) === single(earlier + n)) n++;
      if (n >= 3) {
        for (let i = 0; i < n; i++) want.set(s + i, first[earlier + i]![0]!);
        break;
      }
    }
  });
  const states = fingerPhrase(groups, (gi, st) => (want.has(gi) && st.length === 1 && st[0] !== want.get(gi) ? WEIGHTS.unlikeEarlier : 0));
  groups.forEach((g, gi) => g.from.forEach((idx, i) => idx.forEach((n) => (out[n] = states[gi]![i]))));
  return out;
}
