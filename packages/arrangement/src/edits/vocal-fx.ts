// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, section 2): the finished task's patches become
// `vocal-fx` artifacts on the Vocal track, and the person ticks them on and off by muting them.

import { z } from 'zod';

import { parseSong, Sha256Schema, VOCAL_FX_EFFECTS, VOCAL_FX_KIND, VocalFxSchema, type AIArtifact, type Song } from '@casperaki/song-schema';

export const VOCAL_FX_MODEL_ID = 'casperaki-vocal-fx';

export const VocalFxPatchSchema = z
  .object({
    segment: z.string().min(1),
    /** The patch audio (stored as vocal-take:<sha256>.ogg). */
    sha256: Sha256Schema,
    durationSeconds: z.number().positive(),
    /** The audio hash of the sung take the patch was made from. */
    takeSha256: Sha256Schema,
    /** Ticked (plays) or not. */
    on: z.boolean(),
    fx: VocalFxSchema,
  })
  .strict();
export type VocalFxPatch = z.infer<typeof VocalFxPatchSchema>;

export const VocalFxResultSchema = z
  .object({
    patches: z.array(VocalFxPatchSchema),
    /** Moments that could not be made (no onset found, etc.), named so the person sees why. */
    dropped: z
      .array(z.object({ segment: z.string().min(1), words: z.string(), effect: z.enum(VOCAL_FX_EFFECTS), why: z.string().min(1) }).strict()),
  })
  .strict();
export type VocalFxResult = z.infer<typeof VocalFxResultSchema>;

/** The song with this result's patches as its vocal-fx artifacts (every earlier one removed). */
export function applyVocalFx(song: Song, result: VocalFxResult): Song {
  const r = VocalFxResultSchema.parse(result);
  for (const p of r.patches) {
    if (!song.songStructure.some((s) => s.name === p.segment)) throw new Error(`applyVocalFx: the song has no section "${p.segment}"`);
  }
  const artifacts: AIArtifact[] = r.patches.map((p) => ({
    id: `${VOCAL_FX_KIND}:${p.segment}:${p.fx.effect}:${p.sha256.slice(0, 8)}`,
    kind: VOCAL_FX_KIND,
    modelId: VOCAL_FX_MODEL_ID,
    modelVersion: '1',
    conditioning: { hashes: [p.takeSha256] },
    output: { uri: `vocal-take:${p.sha256}.ogg`, sha256: p.sha256, durationSeconds: p.durationSeconds },
    attachedTo: { scope: 'segment', segment: p.segment, instrument: 'Vocal' },
    vocalFx: p.fx,
    ...(p.on ? {} : { muted: true }),
  }));
  return parseSong({ ...song, aiArtifacts: [...song.aiArtifacts.filter((a) => a.kind !== VOCAL_FX_KIND), ...artifacts] });
}

/** The song with exactly the vocal-fx artifacts in `onIds` ticked (unmuted) and every other one muted. */
export function setVocalFxOn(song: Song, onIds: readonly string[]): Song {
  const fxIds = new Set(song.aiArtifacts.filter((a) => a.kind === VOCAL_FX_KIND).map((a) => a.id));
  for (const id of onIds) {
    if (!fxIds.has(id)) throw new Error(`setVocalFxOn: "${id}" is not a vocal-fx artifact of the song`);
  }
  const on = new Set(onIds);
  return parseSong({
    ...song,
    aiArtifacts: song.aiArtifacts.map((a) => {
      if (a.kind !== VOCAL_FX_KIND) return a;
      const { muted: _old, ...rest } = a;
      return on.has(a.id) ? rest : { ...rest, muted: true };
    }),
  });
}
