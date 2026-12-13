// Ad-libs sung by SoulX (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the "Ad-libs" vocal lane the app
// writes and how it was made, kept in the generator params (`params.adlibs`) for Edit ad-libs. Free of node built-ins:
// the web app reads it too.

import { z } from 'zod';

/** The vocal lane the ad-libs are written on and sung on. */
export const ADLIBS_TRACK = 'Ad-libs';
export const ADLIBS_PARAM = 'adlibs';

export const AdlibsSettingsSchema = z
  .object({
    /** The ad-lib lines sung, in turn (1-4 words each, as the dialog suggests them). */
    lines: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
    /** The sections they go into (sung sections). */
    sections: z.array(z.string().min(1)).min(1),
    /** The singer who sings them (a singer of their own, owner 2026-12-13). */
    singerId: z.string().min(1),
    /** The take: the same number always writes the same notes. */
    take: z.number().int().min(1),
  })
  .strict();
export type AdlibsSettings = z.infer<typeof AdlibsSettingsSchema>;

/** How the song's ad-libs were made, or undefined when it has none. */
export function adlibsOf(song: { readonly generator?: { readonly params?: unknown } | undefined }): AdlibsSettings | undefined {
  const raw = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params?.[ADLIBS_PARAM];
  return raw === undefined ? undefined : AdlibsSettingsSchema.parse(raw);
}
