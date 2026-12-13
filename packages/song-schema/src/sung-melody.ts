// The sung melody: the lead vocal of some sections as it was actually sung and transcribed back (the "Sing" task,
// docs/superpowers/specs/2026-11-25-sing-and-transcribe-design.md), recorded in the generator block as
// `params.sungMelody` (section name → notes). Its schema lives here, in a module free of node built-ins, because the
// web app reads the sung lines too (the Add vocal effect menu, vocal-fx-moments.ts); @casperaki/arrangement re-exports
// it from its vocals/sung-melody.ts.

import { z } from 'zod';

import { PICKUP_MAX_BEATS } from './pickup.js';

export const SUNG_MELODY_PARAM = 'sungMelody';

export const SungNoteSchema = z
  .object({
    /** Beats from the section start (a pickup: up to a bar before it, pickup.ts). */
    start: z.number().min(-PICKUP_MAX_BEATS),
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

/** The played melody: the lead vocal of some sections as the owner played it in from a MIDI keyboard (spec
 *  2026-12-11-midi-keyboard-note-entry), recorded in the generator block as `params.playedMelody`. Same shape as the sung
 *  melody (section name → notes, usually without words); it is the section's lead the same way. A section never has
 *  both a played and a sung melody. */
export const PLAYED_MELODY_PARAM = 'playedMelody';

/** The played melody in generator params (empty when the key is absent). */
export function playedMelodyOf(params: Readonly<Record<string, unknown>> | undefined): SungMelody {
  const raw = params?.[PLAYED_MELODY_PARAM];
  if (raw === undefined) return {};
  return SungMelodySchema.parse(raw);
}

/** What Sing sang, by section, in songs whose lead keeps the melody as written (owner 2026-12-06: "Let's keep the
 *  written melody"): the notes, words and phonemes the singer got. A section sung before this (or transcribed) has
 *  its sung melody (SUNG_MELODY_PARAM) as its lead instead; a section never has both. */
export const SUNG_AS_PARAM = 'sungAs';

/** `sungAs` in generator params (empty when the key is absent). */
export function sungAsOf(params: Readonly<Record<string, unknown>> | undefined): SungMelody {
  const raw = params?.[SUNG_AS_PARAM];
  if (raw === undefined) return {};
  return SungMelodySchema.parse(raw);
}

/** The notes sung in each sung section of a song: its sung melody (sections whose lead it is) and its `sungAs`
 *  (sections whose lead keeps the written melody). A section in both is an error. */
export function sungNotesOfSong(song: { readonly generator?: { readonly params?: unknown } | undefined }): SungMelody {
  const melody = sungMelodyOfSong(song);
  const inner = (song.generator!.params as { params?: Record<string, unknown> }).params;
  const as = sungAsOf(inner);
  const both = Object.keys(as).filter((k) => k in melody);
  if (both.length > 0) throw new Error(`the sections ${both.join(', ')} have both a sung melody and a sungAs record`);
  return { ...melody, ...as };
}

