// Drums — legacy-derived bank lowered into typed brain note events.
//
// Replaces the Phase 3-step 6 hand-authored kick/snare/hat fixture with a
// faithful slice of the legacy drum pattern bank (per docs/53u). For every
// segment that includes Drums in its activity table:
//
//   1. Fork `ctx.rng.fork('patterns/drums')` (determinism contract from
//      step 6 — independent of every other family's stream).
//   2. Resolve the genre → style → bank file via `bank-index.json`.
//   3. Deterministically pick one blueprint from the bank.
//   4. Loop the blueprint across the segment's bars and emit one
//      `type: 'note'` event per hit, MIDI-mapped through the bank
//      manifest's `lanes` block.
//
// The blueprint shape is the legacy file's verbatim shape:
// `{ [lane]: beatPositions[] }` where positions are 0-indexed beats within
// the blueprint (a value of 1.5 → BarBeat key "1.5"). Blueprint bars are
// derived from the max position via the same `ceil(lastHit/32)*32` rule
// the legacy `PopRockDrumPatternGeneratorClass.createDrumPattern` used.
//
// Lanes the engine adapter (Drums-only step 9 lowering) currently grids:
// `bassDrum1` (MIDI 36), `snareDrum1` (38), `hiHatClosed1` (42). Additional
// imported lanes (bassDrum2, claps, toms, crashes, ride, …) are emitted as
// MIDI events so downstream adapters can pick them up, but today they're
// silently dropped during the ASCII-grid lowering. See docs/53u "Engine-
// adapter coverage" for the deferred lane list.

import { createRng } from '@casperaki/music-theory';
import { beatsPerBar, FOUR_FOUR, MidiNoteSchema, timeSignatureOf, type Segment } from '@casperaki/song-schema';

import { recipeLessons, type GeneratorContext } from '../context.js';
import { segmentType } from '../arrangement-polish/segment-type.js';
import { selectDrumBlueprint, selectPreviewDrumBlueprint, BEATS_PER_LEGACY_BAR } from './drums-bank.js';
import { selectMetreDrumBlueprint, selectMetrePreviewDrumBlueprint } from './drums-metre.js';
import { drumPreviewFromParams } from './proposals.js';
import { addNoteEvent, emptyBarPattern } from './shared.js';
import type { BarPattern, FamilyPattern, InstrumentFamily } from './types.js';

/** The generator param giving named sections their own drum styles (drums bank-index.json style names), in place of
 *  their section type's. */
export const SECTION_DRUM_STYLES_PARAM = 'sectionDrumStyles';

/** The drum styles a genre recipe gives a section (by its type, "verse2" → verse), or undefined for the genre's own. */
export function drumStylesFor(ctx: Pick<GeneratorContext, 'recipe' | 'params'>, sectionName: string): readonly string[] | undefined {
  // A section's own drum styles (SECTION_DRUM_STYLES_PARAM: owner 2026-12-02, "vary the rhythm in the rap section").
  const own = (ctx.params.params?.[SECTION_DRUM_STYLES_PARAM] as Record<string, unknown> | undefined)?.[sectionName];
  if (own !== undefined) {
    if (!Array.isArray(own) || own.length === 0 || !own.every((x) => typeof x === 'string')) {
      throw new Error(`params.${SECTION_DRUM_STYLES_PARAM}.${sectionName}: a list of drum style names expected`);
    }
    return own as string[];
  }
  const choices = ctx.recipe?.drumStyleChoices;
  // One groove family per song (Bright Pop): drawn from the song's seed, so every reader gets the same set.
  const set = choices ? createRng(`${String(ctx.params.seed)}:drums/style-set`).pick(choices) : ctx.recipe?.drumStyles;
  // The recipe's lessons (songs made with them) may give a section type other styles to draw from.
  return recipeLessons(ctx)?.drumStyles?.[segmentType(sectionName)] ?? set?.[segmentType(sectionName)];
}

export function generateDrumPattern(
  ctx: GeneratorContext,
  segment: Segment,
  activity: readonly InstrumentFamily[],
): FamilyPattern | undefined {
  if (!activity.includes('drums')) return undefined;
  if (ctx.timeSignature !== FOUR_FOUR) return generateMetreDrumPattern(ctx, segment);
  // A genre recipe's drum styles for this section type come from their own stream (the other sections keep theirs).
  const styles = drumStylesFor(ctx, segment.name);
  const rng = styles ? ctx.rng.fork(`patterns/drums/${segmentType(segment.name)}`) : ctx.rng.fork('patterns/drums');

  // Pattern lab: a preview forces a proposed pattern in place of the genre's styles.
  const preview = drumPreviewFromParams(ctx.params.params);
  if (preview?.kind === 'blueprints' && preview.timeSignature !== undefined) throw new Error(`the pattern lab previews a ${preview.timeSignature} drum pattern; this song is in ${FOUR_FOUR}`);
  const selection = preview ? selectPreviewDrumBlueprint(rng, preview) : selectDrumBlueprint(rng, ctx.params.genre, styles);
  const bars: BarPattern[] = segment.bars.map(() => emptyBarPattern());

  // A genre recipe's hi-hats (Casperaki Pop: the hip-hop hats, verses only) replace those sections' own, the same in
  // each (one draw per song); the rest of their kit plays on.
  const recipeHats = ctx.recipe?.hiHats;
  const hats = recipeHats?.sectionTypes.includes(segmentType(segment.name))
    ? selectDrumBlueprint(ctx.rng.fork('patterns/drums/hiHats'), ctx.params.genre, [recipeHats.style])
    : undefined;
  // Half time (a recipe's, Casperaki Pop's fast verses): the section's own kit stretched over twice the bars; the
  // hi-hats keep the song's pace.
  const half = ctx.recipe?.drumHalfTime;
  const stretch = half && half.sectionTypes.includes(segmentType(segment.name)) && ctx.params.bpm > half.aboveBpm ? 2 : 1;
  const layers = stretch > 1 || hats
    ? [
        { sel: selection, keep: (lane: string) => !HAT_LANES.has(lane), stretch },
        { sel: hats ?? selection, keep: (lane: string) => HAT_LANES.has(lane), stretch: 1 },
      ]
    : [{ sel: selection, keep: () => true, stretch: 1 }];
  for (const { sel, keep, stretch: f } of layers) emitBlueprint(bars, sel, keep, f, BEATS_PER_LEGACY_BAR);

  return { bars };
}

/**
 * A section's drums in three-four or six-eight: a blueprint of the metre banks (drums-metre.ts) for the song's base
 * genre (or its recipe's own feels), looped over the section's bars. A recipe's drum styles, hi-hats and half time are four-beat grooves and do not
 * apply; a section given drum styles by hand is refused (they name four-beat grooves). A pattern-lab preview plays when
 * it is in the song's metre and is refused otherwise.
 */
function generateMetreDrumPattern(ctx: GeneratorContext, segment: Segment): FamilyPattern {
  const own = (ctx.params.params?.[SECTION_DRUM_STYLES_PARAM] as Record<string, unknown> | undefined)?.[segment.name];
  if (own !== undefined) throw new Error(`params.${SECTION_DRUM_STYLES_PARAM}.${segment.name}: drum styles are four-beat grooves and cannot play in a ${ctx.timeSignature} song`);
  const preview = drumPreviewFromParams(ctx.params.params);
  if (preview?.kind === 'algo') throw new Error(`the pattern lab previews a ${FOUR_FOUR} drum generator; this song is in ${ctx.timeSignature}`);
  if (preview && timeSignatureOf(preview) !== ctx.timeSignature) throw new Error(`the pattern lab previews a ${timeSignatureOf(preview)} drum pattern; this song is in ${ctx.timeSignature}`);
  const rng = ctx.rng.fork('patterns/drums');
  const selection = preview ? selectMetrePreviewDrumBlueprint(rng, ctx.timeSignature, preview.blueprints) : selectMetreDrumBlueprint(rng, ctx.timeSignature, ctx.params.genre, ctx.recipeGenre);
  const bars: BarPattern[] = segment.bars.map(() => emptyBarPattern());
  emitBlueprint(bars, selection, () => true, 1, beatsPerBar(ctx.timeSignature));
  return { bars };
}

/** The kit's hi-hat lanes (a recipe's hi-hats replace these). */
const HAT_LANES: ReadonlySet<string> = new Set(['hiHatClosed1', 'hiHatClosed2', 'hiHatPedal', 'hiHatOpen']);

/** The blueprint's hits on `keep`'s lanes, looped over the section's bars; `stretch` 2 plays it in half time (each
 *  blueprint bar over two section bars); `beatsInBar` is the metre's bar. */
function emitBlueprint(bars: BarPattern[], selection: ReturnType<typeof selectDrumBlueprint>, keep: (lane: string) => boolean, stretch: number, beatsInBar: number): void {
  const loopBars = selection.blueprintBars * stretch;
  for (const [lane, positions] of Object.entries(selection.blueprint)) {
    if (!keep(lane)) continue;
    const rawMidi = selection.laneMidi[lane];
    if (rawMidi === undefined) continue;
    const midi = MidiNoteSchema.parse(rawMidi);
    for (const position of positions) {
      // `-1` is the legacy "don't auto-double" sentinel; the brain port
      // doesn't auto-double (it loops the blueprint explicitly per segment
      // bar) so we just skip the sentinel.
      if (position < 0) continue;
      if (position >= selection.blueprintBars * beatsInBar) continue;
      const at = position * stretch;
      const blueprintBar = Math.floor(at / beatsInBar);
      const beat = at - blueprintBar * beatsInBar;
      for (let segBarIdx = 0; segBarIdx < bars.length; segBarIdx++) {
        if (segBarIdx % loopBars !== blueprintBar) continue;
        addNoteEvent(bars[segBarIdx]!, beat, { type: 'note', note: midi });
      }
    }
  }
}
