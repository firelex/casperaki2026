// The sung melody: the lead vocal of some sections as it was actually sung and transcribed back (the "Sing" task,
// docs/superpowers/specs/2026-11-25-sing-and-transcribe-design.md), recorded in the generator block as
// `params.sungMelody` (section name → notes). Its schema lives here, in a module free of node built-ins, because the
// web app reads the sung lines too (the Add vocal effect menu, vocal-fx-moments.ts); @casperaki/arrangement re-exports
// it from its vocals/sung-melody.ts.

import { z } from 'zod';

export const SUNG_MELODY_PARAM = 'sungMelody';

export const SungNoteSchema = z
  .object({
    /** Beats from the section start. */
    start: z.number().min(0),
    duration: z.number().positive(),
    midi: z.number().int().min(0).max(127),
    /** fullWord convention: "Un-" continues into the next syllable. Absent before lyrics are written. */
    word: z.string().min(1).optional(),
    /** Vocaloid phonemes, lowercase with stress digits. Absent exactly when the word is. */
    phonemes: z.array(z.string().min(1)).optional(),
  })
  .strict()
  .refine((n) => (n.word === undefined) === (n.phonemes === undefined), { message: 'a sung note has a word and its phonemes, or neither' });
export type SungNote = z.infer<typeof SungNoteSchema>;

/** Section name (as the generator names it) → the notes sung there. */
export const SungMelodySchema = z.record(z.string().min(1), z.array(SungNoteSchema).min(1));
export type SungMelody = z.infer<typeof SungMelodySchema>;

/** The sung melody in generator params (empty when the key is absent). */
export function sungMelodyOf(params: Readonly<Record<string, unknown>> | undefined): SungMelody {
  const raw = params?.[SUNG_MELODY_PARAM];
  if (raw === undefined) return {};
  return SungMelodySchema.parse(raw);
}

/** The sung melody of a song: its generator block's `params.sungMelody` (empty when the key is absent). Errors name a
 *  song without a generator block (it has no sung melody to read) and params that are not an object. */
export function sungMelodyOfSong(song: { readonly generator?: { readonly params?: unknown } | undefined }): SungMelody {
  const block = song.generator?.params;
  if (typeof block !== 'object' || block === null || Array.isArray(block)) throw new Error('the song has no generator block, so it has no sung melody');
  const inner = (block as { params?: unknown }).params;
  if (inner === undefined) return sungMelodyOf(undefined);
  if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) throw new Error("the song's generator params are not an object");
  return sungMelodyOf(inner as Record<string, unknown>);
}
