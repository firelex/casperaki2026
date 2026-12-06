// POST /api/songs/:id/loudness-check { song, mixOverrides?, groups? } -> { check, comparison? }
// The loudness check (render/loudnessCheck.ts): the posted working song with the editor's Pro mix, rendered and
// mastered as export makes it, measured per section; compared with the project's last check.

import { Router, type Request } from 'express';
import { z } from 'zod';
import { MixOverridesSchema, parseSong, type Song } from '@casperaki/song-schema';

import { CHECK_GROUPS, MAX_CHECK_GROUPS, type LoudnessChecks } from '../render/loudnessCheck.js';
import type { SongsStore } from '../store.js';

const Body = z
  .object({
    song: z.unknown(),
    mixOverrides: MixOverridesSchema.optional(),
    groups: z.array(z.enum(CHECK_GROUPS)).max(MAX_CHECK_GROUPS).default([]),
  })
  .strict();

/** The key a project's last check is kept under: its owner and created time (its song id changes with every save). */
export const checkKey = (ownerId: string, createdAt: string) => `${ownerId}\u0000${createdAt}`;

export function createLoudnessRouter(deps: { store: SongsStore; ownerOf: (req: Request) => string; checks: LoudnessChecks | undefined }): Router {
  const router = Router();
  router.post('/api/songs/:id/loudness-check', async (req, res) => {
    if (!deps.checks) return res.status(503).json({ error: 'render_not_configured', message: 'Loudness checks need rendering (CASPERAKI_SAMPLE_LIBRARY_ROOT and the mix config).' });
    const owner = deps.ownerOf(req);
    const project = deps.store.getProject(owner, req.params.id);
    if (!project) return res.status(404).json({ error: 'not_found', id: req.params.id });
    const body = Body.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    let song: Song;
    try {
      song = parseSong(body.data.song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    }
    return res.json(await deps.checks.check(checkKey(owner, project.createdAt), song, body.data.mixOverrides, body.data.groups));
  });
  return router;
}
