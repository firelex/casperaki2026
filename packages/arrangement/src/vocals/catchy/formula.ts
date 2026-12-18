// Dr. Luke's way with a melody, measured in his songs (owner 2026-12-04: "use Dr. Luke for melodies and rhythm and
// gradually loosen the rhythm requirement for other genres"): his pitch habits for every genre, his rhythm habits fully
// in Casperaki Pop and less in the others. docs/77-catchier-melodies.md

/** How closely a genre keeps his rhythm: 1 = his, 0 = its own. */
const RHYTHM: Readonly<Record<string, number>> = {
  casperakiPop: 1,
  casperakiPopBubblegum: 1,
  casperakiPopCandidate: 1,
  brightPop: 0.85,
  edm: 0.6,
  casperakiDanceExtended: 0.6,
  schlager: 0.6,
  rock: 0.5,
  latin: 0.4,
  urban: 0.4,
  organicVibes: 0.35,
  ballad: 0.25,
  children: 0.35,
  childrenAction: 0.35,
  childrenListening: 0.35,
  childrenWindDown: 0.35,
};

export function rhythmCloseness(genre: string): number {
  if (!Object.hasOwn(RHYTHM, genre)) throw new Error(`catchy: the genre "${genre}" has no rhythm closeness`);
  return RHYTHM[genre]!;
}

/** The hooks written to his formula (data/vocals/hooks-catchy/formula-*.hooks); they belong to no style. */
export const isFormulaHook = (id: string | number): boolean => String(id).startsWith('catchy-formula-');

/** The scale degrees that carry his tunes: 1, 2, 3, 5 and 6 of the major key. */
export const FIVE_NOTES: ReadonlySet<number> = new Set([0, 2, 4, 7, 9]);
