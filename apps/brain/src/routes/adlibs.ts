// Ad-libs (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md):
//   POST /api/adlibs/suggest   body { song, sections } -> { lines } (4 to 6 short ad-lib lines the language model suggests from
//                              the chorus's lyrics; 400 bad body or no lyrics, 502 the model failed, 503 ASSISTANT_LLM_URL
//                              not set)
// Writing them on the Ad-libs lane is a track edit (op setAdlibs, routes/tracks.ts); singing them the adlibs task.

import { Router } from 'express';
import { z } from 'zod';

import { parseSong, SungNotesError, type Song } from '@casperaki/song-schema';

import type { ChatModel } from '../llm/chatModel.js';
import { NoLyricsError, suggestAdlibLines } from '../sing/adlibLines.js';

const SuggestSchema = z.object({ song: z.unknown(), sections: z.array(z.string().min(1)).min(1) }).strict();

export function createAdlibsRouter(deps: { readonly chat?: ChatModel }): Router {
  const router = Router();
  router.post('/api/adlibs/suggest', async (req, res) => {
    if (!deps.chat) return res.status(503).json({ error: 'not_configured', message: 'Suggesting ad-libs is not set up: ASSISTANT_LLM_URL is not set.' });
    const body = SuggestSchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message ?? 'invalid body' });
    let song: Song;
    try {
      song = parseSong(body.data.song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: (err as Error).message });
    }
    try {
      return res.json({ lines: await suggestAdlibLines(deps.chat, song, body.data.sections) });
    } catch (err) {
      if (err instanceof NoLyricsError || err instanceof SungNotesError) return res.status(400).json({ error: 'no_lyrics', message: err.message });
      return res.status(502).json({ error: 'model_failed', message: `The ad-libs could not be suggested: ${(err as Error).message}` });
    }
  });
  return router;
}
