// Brass styles, one per genre with brass (docs/superpowers/specs/2026-12-09-brass-writer-design.md, approach A: one
// brass writer, a style per genre as data). A style says how often a fresh song has brass, which section types play it,
// and its variants (one drawn per song): what answers a breath in a sung section, and what plays where nobody sings.

import type { Rng } from '@casperaki/music-theory';
import { beatsPerBar, beatStrength, parseTimeSignature, TIME_SIGNATURES, type TimeSignature } from '@casperaki/song-schema';

import type { SegmentType } from '../segment-type.js';
import { PERIOD_BARS, PHRASE_BARS, phrasePlace, type Breath, type LineNote } from './breaths.js';
import { roomForHits, roomForRhythm, type Figure } from './figures.js';
import { cycleBeats, type DrumHits } from './latin-accents.js';

export interface FigureContext {
  readonly bars: number;
  /** The song's metre. */
  readonly timeSignature: TimeSignature;
  readonly sectionType: SegmentType;
  /** Latin: the drums' accents, beats in a two-bar cycle. */
  readonly accents?: readonly number[];
  /** This section's draws. */
  readonly rng: Rng;
  /** The song's draws (the same in every section: a riff stays the same riff). */
  readonly songRng: Rng;
  /** The rhythms of the section's short answers so far, in order (a neighbour must not repeat the last one). */
  readonly answered: (readonly number[])[];
  /** A verse's answers so far, by the key-note shape of the line they answered (a repeated line repeats its answer):
   *  where the answer starts after the line's landing note, and its rhythm. */
  readonly repeats: Map<string, { readonly offset: number; readonly rhythm: readonly number[] }>;
  /** The section's kick and snare hits; absent where the drums do not play. */
  readonly drums?: DrumHits;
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

const [COMMON, THREE_FOUR, SIX_EIGHT] = TIME_SIGNATURES;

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
};

/** Where nobody sings (no melody to echo), a double's and a triple's rhythm: unhurried, a beat and a half and a beat
 *  apart. */
const UNSUNG_HITS: Readonly<Record<number, readonly number[]>> = { 2: [0, 1.5], 3: [0, 1, 1.5] };

/** The closest two hits of a double or triple may be (beats): "the double and triple patterns feel rushed" (an echo of
 *  an eighth-note melody at half a beat still did). */
export const MIN_HIT_GAP = 1;

/** A double or triple that echoes the line just sung (owner 2026-12-10: "less mechanical and more in tune with the
 *  melody"): the rhythm of its last `hits` notes (each at least MIN_HIT_GAP from the next), moved by whole beats to
 *  start once the line has ended, so each hit keeps its note's place in the beat. Undefined when the line has too few
 *  notes or the echo does not fit before the next line. */
export function echoOf(b: Breath, hits: number): { at: number; rhythm: number[] } | undefined {
  const picked: number[] = [];
  for (const onset of [...b.lineOnsets].reverse()) {
    if (picked.length === 0 || picked[0]! - onset >= MIN_HIT_GAP - 1e-9) picked.unshift(onset);
    if (picked.length === hits) break;
  }
  if (picked.length < hits) return undefined;
  const at = picked[0]! + Math.ceil(b.lineEnd - picked[0]! - 1e-9);
  const rhythm = picked.map((o) => o - picked[0]!);
  return fits(b.at + b.room - at, roomForRhythm(rhythm)) ? { at, rhythm } : undefined;
}

/** A song's order of the syncopated rhythms for `hits` hits: drawn once per song, so every verse answers alike. */
function rhythmOrder(hits: number, songRng: Rng): (readonly number[])[] {
  const rng = songRng.fork(`rhythms/${hits}`);
  return SYNCOPATED[hits]!.map((r) => [rng.next(), r] as const).sort((x, y) => x[0] - y[0]).map(([, r]) => r);
}

/** A short answer to breath `b` (sung) or at the start of bar `at` (nobody sings), with `room`. Its hits (hitsFor): a
 *  double or triple echoes the line just sung (echoOf), or where nobody sings plays UNSUNG_HITS; where that does not
 *  fit, fewer hits. A single plays on the beat after a sung line (the chorus rule, in every section); where nobody
 *  sings, the song's syncopated singles in turn, the `periodOrder`-th of its 8 bars taking the next that fits and differs from the
 *  answer before (one alone fitting may repeat), so the next 8 bars repeat them. */
function shortAnswer(b: Breath | undefined, at: number, room: number, phrase: number, order: number, periodOrder: number, ctx: FigureContext): Figure {
  for (let hits = hitsFor(phrase, order, Infinity); hits >= 2; hits--) {
    if (b) {
      const echo = echoOf(b, hits);
      if (echo) return { kind: 'shortStab', at: echo.at, room: b.at + b.room - echo.at, rhythm: echo.rhythm };
    } else if (fits(room, roomForRhythm(UNSUNG_HITS[hits]!))) return { kind: 'shortStab', at, room, rhythm: UNSUNG_HITS[hits]! };
  }
  if (b || ctx.sectionType === 'chorus') return { kind: 'shortStab', at, room };
  const last = ctx.answered[ctx.answered.length - 1];
  const fitting = rhythmOrder(1, ctx.songRng).filter((r) => fits(room, roomForRhythm(r)));
  if (fitting.length > 0) {
    // the turn's rhythm, or the next one along where it would repeat the answer before
    const turn = periodOrder % fitting.length;
    const pick = [...fitting.slice(turn), ...fitting.slice(0, turn)].find((r) => r !== last) ?? fitting[turn]!;
    ctx.answered.push(pick);
    return { kind: 'shortStab', at, room, rhythm: pick };
  }
  throw new Error(`brass writer: no stab rhythm fits in ${room} beats of room at beat ${at}`);
}

/** A line's key notes, the melody reduced to what the brass builds on (owner 2026-12-10: "first simplify the melody
 *  down to the key notes and then build the patterns on or around them"): notes on the bar's strong and medium beats
 *  (beatStrength: 1 and 3 in four-four, 1 in three-four, eighths 1 and 4 in six-eight), notes a beat or longer, and the line's landing
 *  (its last note). Their starts, in beats from the section's start (bars of the metre `ts`). */
export function keyNotes(notes: readonly LineNote[], ts: TimeSignature): number[] {
  const last = notes[notes.length - 1];
  const perBar = beatsPerBar(ts);
  return notes.filter((n) => n === last || n.duration >= 1 - 1e-9 || beatStrength(ts, n.at % perBar) !== 'weak').map((n) => n.at);
}

/** A line's key-note rhythm, where it sits in the bar, and how long it lands: equal for a repeated line. */
const lineShape = (b: Breath, ts: TimeSignature): string =>
  `${keyNotes(b.lineNotes, ts).map((k) => `${k - b.lastNoteStart}@${k % beatsPerBar(ts)}`).join(',')}|${b.lineEnd - b.lastNoteStart}`;

/** The beats of a bar the snare's backbeat falls on: 2 and 4 in four-four, the oom-pah-pah's 2 and 3 in three-four, the second
 *  dotted quarter in six-eight. */
function backbeatsOf(ts: TimeSignature): readonly number[] {
  switch (parseTimeSignature(ts)) {
    case COMMON:
      return [1, 3];
    case THREE_FOUR:
      return [1, 2];
    case SIX_EIGHT:
      return [1.5];
  }
}

/** The closest two hits of an answer on the drums may be, and the least a hit sounds (beats). */
const MIN_DRUM_GAP = 0.5;
const SIXTEENTH_ROOM = 0.25;

/** A sung answer on the drums (owner 2026-12-10: "instead of aligning with the vocals, align with the drums"): its first
 *  hit with the snare's first backbeat after the line (backbeatsOf: beat 2 or 4 in four-four), a double or triple adding the drum hits after it (kick
 *  or snare, half a beat apart at least), as many as hitsFor asks and fit before the next line. Undefined when no backbeat
 *  falls in the breath (the chorus rule answers then). */
function drumAnswer(b: Breath, drums: DrumHits, ts: TimeSignature): Figure | undefined {
  const next = b.at + b.room;
  const inBreath = (t: number) => t >= b.lineEnd - 1e-9 && t + SIXTEENTH_ROOM <= next + 1e-9;
  // the backbeat: a snare (or clap) hit on a backbeat of the metre, even where the groove claps every beat (four on the floor)
  const backbeat = (t: number) => backbeatsOf(ts).some((beat) => Math.abs((t % beatsPerBar(ts)) - beat) < 1e-9);
  const first = drums.snare.find((t) => backbeat(t) && inBreath(t));
  if (first === undefined) return undefined;
  const wanted = hitsFor(b.phrase, b.order, Infinity);
  const picked = [first];
  for (const t of [...new Set([...drums.kick, ...drums.snare])].sort((x, y) => x - y)) {
    if (picked.length === wanted) break;
    if (t > picked[picked.length - 1]! + MIN_DRUM_GAP - 1e-9 && inBreath(t)) picked.push(t);
  }
  return { kind: 'shortStab', at: first, room: next - first, rhythm: picked.map((t) => t - first) };
}

/** A sung answer outside the chorus: the chorus rule (shortAnswer; owner 2026-12-10: "use the chorus rule in the
 *  verse"), except that a line repeating an earlier one of the section (its key-note rhythm, place in the bar and
 *  landing) gets that line's answer where it fits, which wins over hitsFor's build (owner: "where we have lines repeat,
 *  the patterns should also repeat"). */
function verseAnswer(b: Breath, ctx: FigureContext): Figure {
  const next = b.at + b.room;
  const shape = lineShape(b, ctx.timeSignature);
  const earlier = ctx.repeats.get(shape);
  if (earlier) {
    const at = b.lastNoteStart + earlier.offset;
    if (at >= b.lineEnd - 1e-9 && fits(next - at, roomForRhythm(earlier.rhythm))) return { kind: 'shortStab', at, room: next - at, rhythm: earlier.rhythm };
  }
  const f = (ctx.drums && drumAnswer(b, ctx.drums, ctx.timeSignature)) || shortAnswer(b, b.at, b.room, b.phrase, b.order, b.periodOrder, ctx);
  const rhythm = f.rhythm ?? Array.from({ length: f.hits ?? 1 }, (_, i) => i * 0.5);
  if (!earlier) ctx.repeats.set(shape, { offset: f.at - b.lastNoteStart, rhythm });
  return f;
}

/** A held note this long (beats) lets a phrase end's long figure come in under it, over its last HELD_TAIL beats at
 *  most. */
export const HELD = 1.5;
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
      if (b.place === 'middle') return [ctx.sectionType === 'chorus' ? shortAnswer(b, b.at, b.room, b.phrase, b.order, b.periodOrder, ctx) : verseAnswer(b, ctx)];
      if (b.gap >= beatsPerBar(ctx.timeSignature) && fits(b.room, 1) && rng.next() < 0.5) return [{ kind: 'run', at: b.at, room: b.room }];
      const early = comeIn(b);
      return [end(early.at, early.room, rng)];
    },
    // The same skeleton without a singer: a short stab on beat 1 of a phrase's middle bars, a long figure in its last.
    unsung: (ctx) => {
      const { bars, rng } = ctx;
      const perBar = beatsPerBar(ctx.timeSignature);
      return Array.from({ length: bars }, (_, bar) =>
        phrasePlace(bar, bars) === 'middle'
          ? shortAnswer(undefined, bar * perBar, perBar, Math.floor(bar / PHRASE_BARS), bar % PHRASE_BARS, Math.floor((bar % PERIOD_BARS) / PHRASE_BARS) * (PHRASE_BARS - 1) + (bar % PHRASE_BARS), ctx)
          : end(bar * perBar, perBar, rng),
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

/** Every beat in [from, to) whose place in the two-bar cycle of the metre `ts` is in `rhythm`. */
function onsetsIn(rhythm: readonly number[], from: number, to: number, ts: TimeSignature): number[] {
  const out: number[] = [];
  const length = cycleBeats(ts);
  for (let cycle = Math.floor(from / length) * length; cycle < to; cycle += length) {
    for (const r of rhythm) if (cycle + r >= from - 1e-9 && cycle + r < to - 1e-9) out.push(cycle + r);
  }
  return out.sort((a, b) => a - b);
}

/** Stabs on the onsets of `rhythm` in [from, to); in a phrase's last bar its last onset is a long stab. */
function rhythmFigures(rhythm: readonly number[], from: number, to: number, bars: number, ts: TimeSignature, transpose?: number): Figure[] {
  const onsets = onsetsIn(rhythm, from, to, ts);
  const perBar = beatsPerBar(ts);
  return onsets.map((at, i) => {
    const room = Math.min(onsets[i + 1] ?? to, to) - at;
    const bar = Math.floor(at / perBar);
    const lastInBar = Math.floor((onsets[i + 1] ?? Infinity) / perBar) !== bar;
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
  const free = Array.from({ length: cycleBeats(ctx.timeSignature) }, (_, i) => i + 0.5).filter((o) => !riff.some((r) => Math.abs(r - o) < 1));
  const picked: number[] = [];
  while (picked.length < 3 && free.length > 0) picked.push(free.splice(rng.int(0, free.length - 1), 1)[0]!);
  return picked.sort((a, b) => a - b);
}

const MAMBO_LOWER = -5;

const latinVariant = (name: 'riff' | 'punches' | 'mambo'): BrassVariant => {
  const rhythmOf = (ctx: FigureContext) => (name === 'punches' ? punchesOf(ctx) : riffOf(ctx));
  const extra = (ctx: FigureContext, from: number, to: number): Figure[] =>
    name === 'mambo' && ctx.sectionType === 'chorus' ? rhythmFigures(mamboAnswerOf(riffOf(ctx), ctx), from, to, ctx.bars, ctx.timeSignature, MAMBO_LOWER) : [];
  return {
    name,
    weight: 1,
    runIntoChorus: true,
    // The riff (or the punches) in breaths of two beats or more; a shorter breath a single stab on an accent.
    sung: (b, ctx) => {
      if (fits(b.room, 2)) return [...rhythmFigures(rhythmOf(ctx), b.at, b.at + b.room, ctx.bars, ctx.timeSignature), ...extra(ctx, b.at, b.at + b.room)];
      const at = onsetsIn(accentsOf(ctx), b.at, b.at + b.room - 0.5 + 1e-6, ctx.timeSignature)[0];
      return at === undefined ? [] : [{ kind: 'shortStab', at, room: b.at + b.room - at }];
    },
    unsung: (ctx) => {
      const end = ctx.bars * beatsPerBar(ctx.timeSignature);
      return [...rhythmFigures(rhythmOf(ctx), 0, end, ctx.bars, ctx.timeSignature), ...extra(ctx, 0, end)];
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

/** Beat 1 of each phrase-end bar (bars of the metre `ts`), where nobody sings. */
const phraseEnds = (bars: number, ts: TimeSignature) => Array.from({ length: bars }, (_, b) => b).filter((b) => phrasePlace(b, bars) === 'end').map((b) => b * beatsPerBar(ts));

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
      ({ bars, timeSignature }) => phraseEnds(bars, timeSignature).map((at) => ({ kind: 'swell', at, room: beatsPerBar(timeSignature) }) as Figure),
    ),
    // The odd low short stab at a phrase's end.
    organicVariant(
      'muted',
      (b, { rng }) => (b.place === 'end' && rng.next() < 0.6 ? [{ kind: 'shortStab', at: b.at, room: b.room }] : []),
      ({ bars, rng, timeSignature }) => phraseEnds(bars, timeSignature).filter(() => rng.next() < 0.6).map((at) => ({ kind: 'shortStab', at, room: beatsPerBar(timeSignature) }) as Figure),
    ),
    // A solo reed answering a phrase's end: a short rising figure on the chord's scale into a held note (never the
    // vocal's notes: no echo, owner 2026-12-08).
    organicVariant(
      'reeds',
      (b) => (b.place === 'end' && fits(b.room, 1.5) ? [{ kind: 'slide', at: b.at, room: b.room }] : []),
      ({ bars, timeSignature }) => phraseEnds(bars, timeSignature).map((at) => ({ kind: 'slide', at, room: beatsPerBar(timeSignature) }) as Figure),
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
