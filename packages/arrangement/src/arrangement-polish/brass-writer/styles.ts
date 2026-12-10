// Brass styles, one per genre with brass (docs/superpowers/specs/2026-12-09-brass-writer-design.md, approach A: one
// brass writer, a style per genre as data). A style says how often a fresh song has brass, which section types play it,
// and its variants (one drawn per song): what answers a breath in a sung section, and what plays where nobody sings.

import type { Rng } from '@casperaki/music-theory';

import type { SegmentType } from '../segment-type.js';
import { BEATS_PER_BAR, PERIOD_BARS, PHRASE_BARS, phrasePlace, type Breath } from './breaths.js';
import { roomForHits, roomForRhythm, type Figure } from './figures.js';
import { CYCLE_BEATS } from './latin-accents.js';

export interface FigureContext {
  readonly bars: number;
  readonly sectionType: SegmentType;
  /** Latin: the drums' accents, beats in a two-bar cycle. */
  readonly accents?: readonly number[];
  /** This section's draws. */
  readonly rng: Rng;
  /** The song's draws (the same in every section: a riff stays the same riff). */
  readonly songRng: Rng;
  /** The rhythms of the section's short answers so far, in order (a neighbour must not repeat the last one). */
  readonly answered: (readonly number[])[];
}

export interface BrassVariant {
  readonly name: string;
  readonly weight: number;
  /** The answer to one breath of a sung section (none: an empty list). */
  readonly sung: (breath: Breath, ctx: FigureContext) => Figure[];
  /** What plays in a section nobody sings in. */
  readonly unsung: (ctx: FigureContext) => Figure[];
  /** A rising run over the last two beats of the section before a chorus. */
  readonly runIntoChorus?: boolean;
  /** The most figures per two bars, on average over a section. */
  readonly maxPerTwoBars?: number;
  /** Only these brass sounds (low levels) suit the variant (Organic Vibes' reeds). */
  readonly sounds?: readonly string[];
}

export interface BrassStyle {
  readonly genre: string;
  /** The chance a fresh song of the genre has brass. */
  readonly odds: number;
  /** Per section type, the chance it plays brass (drawn once per type per song); `rng` is the song's, `present` the
   *  section types the song has. */
  readonly sections: (rng: Rng, present: ReadonlySet<SegmentType>) => Readonly<Record<SegmentType, number>>;
  readonly variants: readonly BrassVariant[];
}

const fits = (room: number, need: number) => room >= need - 1e-9;

/** How many hits a short answer has (owner 2026-12-10: "single, double or even triple … varied but with a logic"): the
 *  answers build through each 8 bars. In its first 4-bar phrase the first answer is a single and later ones doubles;
 *  in its second the first is a double and later ones triples; the next 8 bars repeat the shape. As many as the room
 *  holds. `phrase` is the 4-bar phrase in the section, `order` the answer's place among its phrase's short answers. */
export function hitsFor(phrase: number, order: number, room: number): number {
  const wanted = (phrase % 2 === 0 ? 1 : 2) + (order > 0 ? 1 : 0);
  let hits = wanted;
  while (hits > 1 && !fits(room, roomForHits(hits))) hits--;
  return hits;
}

/** The syncopated rhythms of a short answer outside the chorus, by hits, in beats from the beat after the line (owner
 *  2026-12-10: "the stabs should be more syncopated … doubles or triples don't need to be evenly spaced … the verse is
 *  too mechanical"): off-beats, sixteenth pushes, a 3-3-2 triple. */
export const SYNCOPATED: Readonly<Record<number, readonly (readonly number[])[]>> = {
  1: [[0.5], [0.75], [0]],
  2: [[0, 0.75], [0.5, 0.75], [0.5, 1.5], [0.75, 1.5]],
  3: [[0, 0.75, 1.25], [0.5, 0.75, 1.5], [0, 0.5, 1.25], [0.5, 1.25, 1.5]],
};

/** A song's order of the syncopated rhythms for `hits` hits: drawn once per song, so every verse answers alike. */
function rhythmOrder(hits: number, songRng: Rng): (readonly number[])[] {
  const rng = songRng.fork(`rhythms/${hits}`);
  return SYNCOPATED[hits]!.map((r) => [rng.next(), r] as const).sort((x, y) => x[0] - y[0]).map(([, r]) => r);
}

/** A short answer at `at` with `room`: in a chorus straight hits half a beat apart from the beat (the owner likes it);
 *  elsewhere the song's syncopated rhythms in turn, the `periodOrder`-th answer of its 8 bars taking the next one that
 *  fits and differs from the answer before (one rhythm alone fitting may repeat), so the next 8 bars repeat them. As many hits as fit (hitsFor). */
function shortAnswer(at: number, room: number, phrase: number, order: number, periodOrder: number, ctx: FigureContext): Figure {
  if (ctx.sectionType === 'chorus') return { kind: 'shortStab', at, room, hits: hitsFor(phrase, order, room) };
  const last = ctx.answered[ctx.answered.length - 1];
  for (let hits = hitsFor(phrase, order, Infinity); hits >= 1; hits--) {
    const fitting = rhythmOrder(hits, ctx.songRng).filter((r) => fits(room, roomForRhythm(r)));
    if (fitting.length === 0) continue;
    // the turn's rhythm, or the next one along where it would repeat the answer before
    const turn = periodOrder % fitting.length;
    const pick = [...fitting.slice(turn), ...fitting.slice(0, turn)].find((r) => r !== last) ?? fitting[turn]!;
    ctx.answered.push(pick);
    return { kind: 'shortStab', at, room, rhythm: pick };
  }
  throw new Error(`brass writer: no stab rhythm fits in ${room} beats of room at beat ${at}`);
}

/** A held note this long (beats) lets a phrase end's long figure come in under it, over its last HELD_TAIL beats at
 *  most. */
const HELD = 1.5;
export const HELD_TAIL = 2;

/** Where a phrase end's figure comes in (owner 2026-12-10: the verse's long brass "comes too late"): under a held last
 *  note, a beat after it starts (over its last two beats at most); otherwise as soon as the line ends, on the half beat. */
const comeIn = (b: Breath): { at: number; room: number } => {
  const from = b.lineEnd - b.lastNoteStart >= HELD - 1e-9 ? Math.max(b.lastNoteStart + 1, b.lineEnd - HELD_TAIL) : b.lineEnd;
  const at = Math.ceil(from * 2 - 1e-9) / 2;
  return { at, room: b.at + b.room - at };
};

/** The phrase-end answer of a Schlager variant: a slide with `slideChance` (where a slide fits), else a long stab. */
const schlagerEnd = (slideChance: number) => (at: number, room: number, rng: Rng): Figure =>
  fits(room, 1) && rng.next() < slideChance ? { kind: 'slide', at, room } : { kind: 'longStab', at, room };

const schlagerVariant = (name: string, weight: number, slideChance: number): BrassVariant => {
  const end = schlagerEnd(slideChance);
  return {
    name,
    weight,
    // From the reference ("Villa in der Schlossallee", chorus from 0:48): a stab in the breath after a line; the owner:
    // longer at phrase ends (bars 4 and 8), shorter in the middle (bars 2 and 6). A rest of a bar or more at a phrase
    // end may get a short rising run into the next line (the reference's bars 7–8).
    sung: (b, ctx) => {
      const { rng } = ctx;
      if (b.place === 'middle') return [shortAnswer(b.at, b.room, b.phrase, b.order, b.periodOrder, ctx)];
      if (b.gap >= BEATS_PER_BAR && fits(b.room, 1) && rng.next() < 0.5) return [{ kind: 'run', at: b.at, room: b.room }];
      const early = comeIn(b);
      return [end(early.at, early.room, rng)];
    },
    // The same skeleton without a singer: a short stab on beat 1 of a phrase's middle bars, a long figure in its last.
    unsung: (ctx) => {
      const { bars, rng } = ctx;
      return Array.from({ length: bars }, (_, bar) =>
        phrasePlace(bar, bars) === 'middle'
          ? shortAnswer(bar * BEATS_PER_BAR, BEATS_PER_BAR, Math.floor(bar / PHRASE_BARS), bar % PHRASE_BARS, Math.floor((bar % PERIOD_BARS) / PHRASE_BARS) * (PHRASE_BARS - 1) + (bar % PHRASE_BARS), ctx)
          : end(bar * BEATS_PER_BAR, BEATS_PER_BAR, rng),
      );
    },
  };
};

const SCHLAGER: BrassStyle = {
  genre: 'schlager',
  odds: 0.75,
  sections: () => ({ chorus: 1, verse: 0.5, preChorus: 0.5, intro: 0.5, outro: 0.5, bridge: 0.5, break: 0 }),
  variants: [schlagerVariant('long', 3, 0.25), schlagerVariant('slides', 1, 0.75)],
};

// ---- Latin (no reference; common Latin-pop and salsa horn practice, owner to judge by ear) ----

/** The song's accents (FigureContext.accents); the Latin style needs them. */
const accentsOf = (ctx: FigureContext): readonly number[] => {
  if (!ctx.accents || ctx.accents.length === 0) throw new Error('brass writer: Latin brass needs the drums\' accents');
  return ctx.accents;
};

/** Every beat in [from, to) whose place in the two-bar cycle is in `rhythm`. */
function onsetsIn(rhythm: readonly number[], from: number, to: number): number[] {
  const out: number[] = [];
  for (let cycle = Math.floor(from / CYCLE_BEATS) * CYCLE_BEATS; cycle < to; cycle += CYCLE_BEATS) {
    for (const r of rhythm) if (cycle + r >= from - 1e-9 && cycle + r < to - 1e-9) out.push(cycle + r);
  }
  return out.sort((a, b) => a - b);
}

/** Stabs on the onsets of `rhythm` in [from, to); in a phrase's last bar its last onset is a long stab. */
function rhythmFigures(rhythm: readonly number[], from: number, to: number, bars: number, transpose?: number): Figure[] {
  const onsets = onsetsIn(rhythm, from, to);
  return onsets.map((at, i) => {
    const room = Math.min(onsets[i + 1] ?? to, to) - at;
    const bar = Math.floor(at / BEATS_PER_BAR);
    const lastInBar = Math.floor((onsets[i + 1] ?? Infinity) / BEATS_PER_BAR) !== bar;
    const long = transpose === undefined && phrasePlace(bar, bars) === 'end' && lastInBar && fits(room, 0.5);
    return { kind: long ? 'longStab' : 'shortStab', at, room, ...(transpose !== undefined ? { transpose } : {}) };
  });
}

/** A two-bar riff of 4–6 stabs on the accents and their anticipations (an accent half a beat early), for the song. */
function riffOf(ctx: FigureContext): number[] {
  const accents = accentsOf(ctx);
  const rng = ctx.songRng.fork('riff');
  const candidates = [...new Set([...accents, ...accents.map((a) => a - 0.5).filter((a) => a >= 0)])].sort((a, b) => a - b);
  const first = accents[0]!;
  const rest = candidates.filter((c) => c !== first);
  const count = Math.min(candidates.length, rng.int(4, 6));
  const picked = [first];
  while (picked.length < count) {
    const c = rng.pick(rest.filter((x) => !picked.includes(x)));
    // an accent and its own anticipation are one hit, not two
    if (!picked.some((p) => Math.abs(p - c) === 0.5 && (accents.includes(p) || accents.includes(c)))) picked.push(c);
    else rest.splice(rest.indexOf(c), 1);
    if (rest.every((x) => picked.includes(x))) break;
  }
  return picked.sort((a, b) => a - b);
}

/** Sparse tutti hits: 2–3 of the accents per two bars, for the song. */
function punchesOf(ctx: FigureContext): number[] {
  const accents = [...accentsOf(ctx)];
  const rng = ctx.songRng.fork('punches');
  const count = Math.min(accents.length, rng.int(2, 3));
  const picked: number[] = [];
  while (picked.length < count) picked.push(accents.splice(rng.int(0, accents.length - 1), 1)[0]!);
  return picked.sort((a, b) => a - b);
}

/** Mambo's second voice: up to 3 off-beats the riff leaves free, a fourth lower. */
function mamboAnswerOf(riff: readonly number[], ctx: FigureContext): number[] {
  const rng = ctx.songRng.fork('mambo');
  const free = Array.from({ length: CYCLE_BEATS }, (_, i) => i + 0.5).filter((o) => !riff.some((r) => Math.abs(r - o) < 1));
  const picked: number[] = [];
  while (picked.length < 3 && free.length > 0) picked.push(free.splice(rng.int(0, free.length - 1), 1)[0]!);
  return picked.sort((a, b) => a - b);
}

const MAMBO_LOWER = -5;

const latinVariant = (name: 'riff' | 'punches' | 'mambo'): BrassVariant => {
  const rhythmOf = (ctx: FigureContext) => (name === 'punches' ? punchesOf(ctx) : riffOf(ctx));
  const extra = (ctx: FigureContext, from: number, to: number): Figure[] =>
    name === 'mambo' && ctx.sectionType === 'chorus' ? rhythmFigures(mamboAnswerOf(riffOf(ctx), ctx), from, to, ctx.bars, MAMBO_LOWER) : [];
  return {
    name,
    weight: 1,
    runIntoChorus: true,
    // The riff (or the punches) in breaths of two beats or more; a shorter breath a single stab on an accent.
    sung: (b, ctx) => {
      if (fits(b.room, 2)) return [...rhythmFigures(rhythmOf(ctx), b.at, b.at + b.room, ctx.bars), ...extra(ctx, b.at, b.at + b.room)];
      const at = onsetsIn(accentsOf(ctx), b.at, b.at + b.room - 0.5 + 1e-6)[0];
      return at === undefined ? [] : [{ kind: 'shortStab', at, room: b.at + b.room - at }];
    },
    unsung: (ctx) => {
      const end = ctx.bars * BEATS_PER_BAR;
      return [...rhythmFigures(rhythmOf(ctx), 0, end, ctx.bars), ...extra(ctx, 0, end)];
    },
  };
};

const LATIN: BrassStyle = {
  genre: 'latin',
  odds: 1,
  sections: () => ({ chorus: 1, intro: 1, outro: 1, break: 1, bridge: 1, verse: 0.5, preChorus: 0.5 }),
  variants: [latinVariant('riff'), latinVariant('punches'), latinVariant('mambo')],
};

// ---- Organic Vibes (owner: "with caution … the genre where we can be a bit more experimental") ----

/** At most one brass event per two bars. */
const ORGANIC_DENSITY = 0.5;

const organicVariant = (name: string, sung: BrassVariant['sung'], unsung: BrassVariant['unsung'], sounds?: readonly string[]): BrassVariant => ({
  name,
  weight: 1,
  maxPerTwoBars: ORGANIC_DENSITY,
  sung,
  unsung,
  ...(sounds ? { sounds } : {}),
});

/** Beat 1 of each phrase-end bar, where nobody sings. */
const phraseEnds = (bars: number) => Array.from({ length: bars }, (_, b) => b).filter((b) => phrasePlace(b, bars) === 'end').map((b) => b * BEATS_PER_BAR);

const ORGANIC: BrassStyle = {
  genre: 'organicVibes',
  odds: 0.2,
  sections: (rng, present) => {
    // its choruses or its bridges, by chance where the song has both
    const chorus = !present.has('bridge') || (present.has('chorus') && rng.next() < 0.5);
    return { chorus: chorus ? 1 : 0, bridge: chorus ? 0 : 1, outro: 0.3, verse: 0, preChorus: 0, intro: 0, break: 0 };
  },
  variants: [
    // A low Legato swell under a phrase's end, nothing else.
    organicVariant(
      'swells',
      (b) => (b.place === 'end' && fits(b.room, 2) ? [{ kind: 'swell', at: b.at, room: b.room }] : []),
      ({ bars }) => phraseEnds(bars).map((at) => ({ kind: 'swell', at, room: BEATS_PER_BAR }) as Figure),
    ),
    // The odd low short stab at a phrase's end.
    organicVariant(
      'muted',
      (b, { rng }) => (b.place === 'end' && rng.next() < 0.6 ? [{ kind: 'shortStab', at: b.at, room: b.room }] : []),
      ({ bars, rng }) => phraseEnds(bars).filter(() => rng.next() < 0.6).map((at) => ({ kind: 'shortStab', at, room: BEATS_PER_BAR }) as Figure),
    ),
    // A solo reed answering a phrase's end: a short rising figure on the chord's scale into a held note (never the
    // vocal's notes: no echo, owner 2026-12-08).
    organicVariant(
      'reeds',
      (b) => (b.place === 'end' && fits(b.room, 1.5) ? [{ kind: 'slide', at: b.at, room: b.room }] : []),
      ({ bars }) => phraseEnds(bars).map((at) => ({ kind: 'slide', at, room: BEATS_PER_BAR }) as Figure),
      ['popBrassReedsSoloStaccato', 'popBrassReedsSoloLegato'],
    ),
  ],
};

export const BRASS_STYLES: Readonly<Record<string, BrassStyle>> = { schlager: SCHLAGER, latin: LATIN, organicVibes: ORGANIC };

/** A genre's brass style; a genre without one (brass a user added, e.g. to Bright Pop) writes Schlager brass. */
export function brassStyleFor(genre: string): BrassStyle {
  return BRASS_STYLES[genre] ?? SCHLAGER;
}

export function pickVariant(style: BrassStyle, rng: Rng): BrassVariant {
  return rng.pickWeighted(style.variants, style.variants.map((v) => v.weight));
}
