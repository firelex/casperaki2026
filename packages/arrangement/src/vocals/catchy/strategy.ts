// The three ways a melody can be catchy (owner 2026-12-04: "cheesy/bubblegum (for EDM, Schlager and part of bright pop
// and casperaki pop), for edgy and for in between"). One per song, covering every section. A strategy moves the scoring
// targets (cost.ts) and prefers its own shapes and progressions.

import type { GeneratorContext } from '../../context.js';
import type { Measure } from './measure.js';
import { melodyStyleOf } from './params.js';

export const STRATEGIES = ['bubblegum', 'between', 'edgy'] as const;
export type Strategy = (typeof STRATEGIES)[number];

const OF_GENRE: Readonly<Record<string, readonly Strategy[]>> = {
  edm: ['bubblegum'],
  casperakiDanceExtended: ['bubblegum'],
  schlager: ['bubblegum'],
  casperakiPopBubblegum: ['bubblegum'],
  brightPop: STRATEGIES,
  casperakiPop: STRATEGIES,
  casperakiPopCandidate: ['edgy'],
  rock: ['edgy'],
  urban: ['edgy'],
  ballad: ['between'],
  organicVibes: ['between'],
  latin: ['between'],
  children: ['between'],
  childrenAction: ['between'],
  childrenListening: ['between'],
  childrenWindDown: ['between'],
};

/** The strategies a genre (a derived one's own key) draws from. */
export function strategiesFor(genre: string): readonly Strategy[] {
  if (!Object.hasOwn(OF_GENRE, genre)) throw new Error(`catchy: the genre "${genre}" has no melody strategy`);
  return OF_GENRE[genre]!;
}

/** The genre key a song was asked for: a derived genre's own, not its base's. */
export const songGenre = (ctx: Pick<GeneratorContext, 'params' | 'recipeGenre'>): string => ctx.recipeGenre ?? ctx.params.genre;

export function songStrategy(ctx: GeneratorContext): Strategy {
  if (melodyStyleOf(ctx)) return 'between'; // a melody style has its own targets
  return ctx.rng.fork('vocals/strategy').pick(strategiesFor(songGenre(ctx)));
}

/** How far a strategy moves each target from the genre's mean, in standard deviations. */
export const STRATEGY_SHIFT: Readonly<Record<Strategy, Readonly<Partial<Record<Measure, number>>>>> = {
  bubblegum: { pitchRepeat: 0.75, step: 0.5, offbeat: -0.75, startOn: 0.5 },
  between: {},
  edgy: { range: -1, offbeat: 0.75, startAfter: 0.5, sameNote: 0.5 },
};
