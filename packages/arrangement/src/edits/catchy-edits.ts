// Edits of songs with catchy melodies (vocals/catchy/): a section type's melody is chosen again, whole or only its half
// that changes, and recorded. The chords and every other track stay.

import type { Song } from '@casperaki/song-schema';

import { segmentType } from '../arrangement-polish/segment-type.js';
import { generatorContext, type GenerateParams } from '../context.js';
import { CHOSEN_MELODIES_PARAM, chooseMelody, chordsOf, chosenMelodiesOf, usesCatchy, type ChooseRequest, type ChosenMelodies, type ChosenMelody } from '../vocals/catchy/choose.js';
import { register } from '../vocals/catchy/cost.js';
import type { RecutRhythm } from '../vocals/recut.js';
import { withoutLineStarts } from '../vocals/written-lyrics.js';

/** Whether the song's melody for a section type is a chosen one. */
export const isChosenType = (params: GenerateParams, type: string): boolean => usesCatchy(generatorContext(params), type);

/** The order the types' melodies are written in: chosen melodies are measured against the chorus, so it comes first; an
 *  older song's stay in the order given. */
export const chosenOrder = (params: GenerateParams, types: readonly string[]): string[] =>
  types.some((t) => isChosenType(params, t)) ? [...types].sort((a, b) => Number(b === 'chorus') - Number(a === 'chorus')) : [...types];

/** The type's chosen melodies, by part. */
export const chosenOfType = (params: GenerateParams, type: string): ChosenMelodies =>
  Object.fromEntries(Object.entries(chosenMelodiesOf(params.params)).filter(([part]) => segmentType(part) === type));

/** The chorus the type is measured against: the chosen one, or the hummed one as it is sung. */
function chorusRegister(params: GenerateParams, generated: Song): ReturnType<typeof register> | undefined {
  const chosen = Object.values(chosenOfType(params, 'chorus'))[0];
  if (chosen) return register(chosen.notes);
  const section = generated.songStructure.find((s) => segmentType(s.name) === 'chorus');
  const notes = (section ? generated.arrangement[section.name]?.overrides['Vocal']?.bars ?? [] : []).flatMap((b) =>
    Object.values(b.notes ?? {}).flatMap((evs) => (evs ?? []).map((e) => ({ midi: (e as { note: number }).note }))),
  );
  return notes.length > 0 ? register(notes) : undefined;
}

/** The params with the type's melody chosen again (`generated`: the song as these params make it), and the rhythms cut to
 *  the words, by part. */
export function withChosenAgain(
  params: GenerateParams,
  generated: Song,
  type: string,
  request: Pick<ChooseRequest, 'bars' | 'parts' | 'keep' | 'not' | 'stream'>,
): { readonly params: GenerateParams; readonly recuts: Readonly<Record<string, RecutRhythm>> } {
  const section = generated.songStructure.find((s) => segmentType(s.name) === type);
  if (!section) throw new Error(`catchy: the song has no ${type} section`);
  const chorus = type === 'chorus' ? undefined : chorusRegister(params, generated);
  // a type that opens the song takes no pickup (pickups: recut.ts sectionPickups)
  const opensSong = segmentType(generated.songStructure[0]!.name) === type;
  const sungTypes = [...new Set(generated.songStructure.map((s) => segmentType(s.name)))];
  const ctx = generatorContext(params);
  const chosen = chooseMelody({ ...request, ctx, type, chordAt: chordsOf(ctx.timeSignature, section.bars), ...(chorus ? { chorus } : {}), ...(opensSong ? { opensSong } : {}), sungTypes });
  const recuts: Record<string, RecutRhythm> = {};
  const melodies = Object.fromEntries(Object.entries(chosenMelodiesOf(params.params)).filter(([part]) => segmentType(part) !== type));
  for (const [part, { recut, ...melody }] of Object.entries(chosen)) {
    melodies[part] = melody;
    if (recut) recuts[part] = recut;
  }
  // a new melody's lines are cut afresh
  return { params: { ...params, params: { ...withoutLineStarts(params.params ?? {}, new Set([type]), segmentType), [CHOSEN_MELODIES_PARAM]: melodies } }, recuts };
}

/** The params with the type's melodies replaced by `melodies` (by part), as written to new words without choosing
 *  again (a children's song: the same tune, children-words.ts). */
export function withChosenMelodies(params: GenerateParams, type: string, melodies: Readonly<Record<string, ChosenMelody>>): GenerateParams {
  const others = Object.fromEntries(Object.entries(chosenMelodiesOf(params.params)).filter(([part]) => segmentType(part) !== type));
  // the words' lines are cut afresh
  return { ...params, params: { ...withoutLineStarts(params.params ?? {}, new Set([type]), segmentType), [CHOSEN_MELODIES_PARAM]: { ...others, ...melodies } } };
}
