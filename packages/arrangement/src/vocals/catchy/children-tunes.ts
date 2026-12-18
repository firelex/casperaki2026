// A children's song's tunes as drawn (docs/superpowers/specs/2026-12-18-children-genre-design.md, "Form"): stored apart
// from the melodies its words are sung on (children-words.ts fits every verse to them). No edit imports here, so the
// generator (orchestrate) can store them.

import type { GenerateParams } from '../../context.js';
import { z } from 'zod';

import { segmentType } from '../../arrangement-polish/segment-type.js';
import { ChosenMelodySchema, chosenMelodiesOf, type ChosenMelodies, type ChosenMelody } from './choose.js';
import { isChildren } from './children-rules.js';

/** Where a children's song keeps each sung type's tune as drawn (by type): set when the melody is chosen (the song made,
 *  Write melody, New melody, New rhythm) and never by words, so every verse is fitted to the tune itself and rewriting
 *  the words again and again does not wear it down (a merge loses a note's pitch). */
export const CHILDREN_TUNES_PARAM = 'childrenTunes';

/** The stored tunes, by type. */
export function storedChildrenTunes(params: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, ChosenMelody>> {
  const raw = params?.[CHILDREN_TUNES_PARAM];
  return raw === undefined ? {} : z.record(z.string().min(1), ChosenMelodySchema).parse(raw);
}

/** The params with the type's tune stored as `tune`. */
export function withChildrenTune(params: GenerateParams, type: string, tune: ChosenMelody): GenerateParams {
  if (!isChildren(params.genre)) throw new Error(`children's words: the song is ${params.genre}, not a children's song`);
  return { ...params, params: { ...(params.params ?? {}), [CHILDREN_TUNES_PARAM]: { ...storedChildrenTunes(params.params), [type]: tune } } };
}

/** The tunes after a children's song's melodies are made (orchestrate): a type whose melody was chosen just now (it had
 *  none recorded) stores it as its tune; the others keep theirs. */
export function childrenTunesAfter(params: Readonly<Record<string, unknown>> | undefined, melodies: ChosenMelodies): Readonly<Record<string, ChosenMelody>> {
  const recorded = Object.keys(chosenMelodiesOf(params)).map((part) => segmentType(part));
  const out = { ...storedChildrenTunes(params) };
  for (const [part, melody] of Object.entries(melodies)) {
    if (segmentType(part) !== part || recorded.includes(part) || out[part]) continue;
    out[part] = melody;
  }
  return out;
}
