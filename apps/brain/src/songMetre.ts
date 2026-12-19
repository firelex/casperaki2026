// The metre a new-song request names (POST /api/songs/generate, POST /api/songs/ai): one of the genre's metres
// (the arrangement's metresOfGenre), checked at the request boundary with one plain message.

import { metresOfGenre } from '@casperaki/arrangement';
import { genreLabel, TIME_SIGNATURES } from '@casperaki/song-schema';
import { z } from 'zod';

/** A request's `timeSignature` field: any of the three metres, optional (absent: the genre's recipe draws it). */
export const RequestTimeSignatureSchema = z.enum(TIME_SIGNATURES).optional();

/** The metres a genre's songs can be in, said plainly: "Bright pop songs can be 4/4 only.", or a list ending "... or 6/8.". */
export function metresMessage(genre: string): string {
  const metres = metresOfGenre(genre);
  const list = metres.length === 1 ? `${metres[0]!} only` : `${metres.slice(0, -1).join(', ')} or ${metres.at(-1)!}`;
  return `${genreLabel(genre)} songs can be ${list}.`;
}

/** Adds the zod issue for a named metre the genre does not have. */
export function checkRequestMetre(genre: string, timeSignature: string | undefined, ctx: z.RefinementCtx): void {
  if (timeSignature !== undefined && !(metresOfGenre(genre) as readonly string[]).includes(timeSignature)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['timeSignature'], message: metresMessage(genre) });
  }
}
