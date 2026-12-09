// Brass styles, one per genre with brass (docs/superpowers/specs/2026-12-09-brass-writer-design.md, approach A: one
// brass writer, a style per genre as data). A style says how often a fresh song has brass, which section types play it,
// and its variants (one drawn per song): what answers a breath in a sung section, and what plays where nobody sings.

import type { Rng } from '@casperaki/music-theory';

import type { SegmentType } from '../segment-type.js';
import { BEATS_PER_BAR, phrasePlace, type Breath } from './breaths.js';
import type { Figure } from './figures.js';

export interface FigureContext {
  readonly bars: number;
  readonly sectionType: SegmentType;
  /** Latin: the drums' accents, beats in a two-bar cycle. */
  readonly accents?: readonly number[];
  readonly rng: Rng;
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
  /** Per section type, the chance it plays brass (drawn once per type per song). */
  readonly sections: Readonly<Record<SegmentType, number>>;
  readonly variants: readonly BrassVariant[];
}

const fits = (room: number, need: number) => room >= need - 1e-9;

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
    sung: (b, { rng }) => {
      if (b.place === 'middle') return [{ kind: 'shortStab', at: b.at, room: b.room }];
      if (b.gap >= BEATS_PER_BAR && fits(b.room, 1) && rng.next() < 0.5) return [{ kind: 'run', at: b.at, room: b.room }];
      return [end(b.at, b.room, rng)];
    },
    // The same skeleton without a singer: a short stab on beat 1 of a phrase's middle bars, a long figure in its last.
    unsung: ({ bars, rng }) =>
      Array.from({ length: bars }, (_, bar) =>
        phrasePlace(bar, bars) === 'middle' ? { kind: 'shortStab', at: bar * BEATS_PER_BAR, room: BEATS_PER_BAR } : end(bar * BEATS_PER_BAR, BEATS_PER_BAR, rng),
      ),
  };
};

const SCHLAGER: BrassStyle = {
  genre: 'schlager',
  odds: 0.75,
  sections: { chorus: 1, verse: 0.5, preChorus: 0.5, intro: 0.5, outro: 0.5, bridge: 0.5, break: 0 },
  variants: [schlagerVariant('long', 3, 0.25), schlagerVariant('slides', 1, 0.75)],
};

export const BRASS_STYLES: Readonly<Record<string, BrassStyle>> = { schlager: SCHLAGER };

/** A genre's brass style; a genre without one (brass a user added, e.g. to Bright Pop) writes Schlager brass. */
export function brassStyleFor(genre: string): BrassStyle {
  return BRASS_STYLES[genre] ?? SCHLAGER;
}

export function pickVariant(style: BrassStyle, rng: Rng): BrassVariant {
  return rng.pickWeighted(style.variants, style.variants.map((v) => v.weight));
}
