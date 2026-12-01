// The effects the person rejected (owner 2026-11-29), in the song's generator params: Add vocal FX never suggests the
// same effect on the same words in the same section again, and Approve in every Chorus skips them. Free of node
// built-ins (the web app imports it); @casperaki/arrangement re-exports it (edits/vocal-fx.ts writes it).

import { z } from 'zod';

import { aceInstrumentOfTrack } from './ace-layer.js';
import { VOCAL_FX_EFFECTS, type VocalFxEffect } from './vocal-fx.js';

/** The generator params key of the effects the person rejected (owner 2026-11-29): Add vocal FX never suggests the
 *  same effect on the same words in the same section again. */
export const VOCAL_FX_REJECTED_PARAM = 'vocalFxRejected';

export const VocalFxRejectionSchema = z
  .object({
    /** The section, as the song names it (the artifact's attachedTo.segment). */
    segment: z.string().min(1),
    effect: z.enum(VOCAL_FX_EFFECTS),
    /** The words the list showed (the artifact's vocalFx.words). */
    words: z.string(),
    /** The track the effect was on, for a rap effect ("Rap": rap FX plan, Task R2). Absent: the lead's Vocal (every
     *  record made before rap effects existed). */
    track: z.string().min(1).optional(),
  })
  .strict();
export type VocalFxRejection = z.infer<typeof VocalFxRejectionSchema>;

/** Whether a rejection is of this moment: its section, effect and words, on its track (a record with no track is the
 *  lead's; one naming a rap track, "Rap" or the older "ACE Rap", the rap's). */
export function rejectionMatches(r: VocalFxRejection, m: { readonly segment: string; readonly effect: VocalFxEffect; readonly words: string; readonly rap: boolean }): boolean {
  const rapRecord = r.track !== undefined && aceInstrumentOfTrack(r.track) === 'rap';
  if (r.track !== undefined && !rapRecord && r.track !== 'Vocal') throw new Error(`a rejected vocal effect names the track "${r.track}", which is neither Vocal nor a rap track`);
  return r.segment === m.segment && r.effect === m.effect && r.words === m.words && rapRecord === m.rap;
}
export const VocalFxRejectedSchema = z.array(VocalFxRejectionSchema);

/** The rejected effects in generator params (none when the key is absent). Errors name a malformed record. */
export function vocalFxRejectedOf(params: Readonly<Record<string, unknown>> | undefined): VocalFxRejection[] {
  const raw = params?.[VOCAL_FX_REJECTED_PARAM];
  if (raw === undefined) return [];
  const r = VocalFxRejectedSchema.safeParse(raw);
  if (!r.success) throw new Error(`the song's generator params "${VOCAL_FX_REJECTED_PARAM}" are not a list of {segment, effect, words}: ${r.error.message}`);
  return r.data;
}

/** The rejected effects of a song (none when its generator params have none). Errors name a song without a generator
 *  block's params object, and a malformed record. */
export function vocalFxRejectedOfSong(song: { readonly generator?: { readonly params?: unknown } | undefined }): VocalFxRejection[] {
  const block = song.generator?.params;
  if (typeof block !== 'object' || block === null || Array.isArray(block)) throw new Error('the song has no generator block, so it has no rejected vocal effects');
  const inner = (block as { params?: unknown }).params;
  if (inner === undefined) return [];
  if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) throw new Error("the song's generator params are not an object");
  return vocalFxRejectedOf(inner as Record<string, unknown>);
}
