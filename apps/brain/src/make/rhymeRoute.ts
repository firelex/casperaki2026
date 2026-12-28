// Rhymes for make·write's Poems tab (rhymes.ts). No model; the dictionary is loaded on the first request and answered
// from memory after. Like every /api route, these need a signed-in user when the brain has sign-in (bootstrap.ts guards
// all of /api). Nothing the child writes is logged.
//
// GET /api/make/rhymes?word=cat → { word, known, perfect: [{ syllables, words }], near: [words] }
// POST /api/make/rhyme-scheme { text } → { stanzas: ["ABAB", "CDCD"...] } (null for a stanza too long to letter)

import { Router } from 'express';
import { z } from 'zod';

import { loadRhymeIndex } from './rhymes.js';

/** The longest poem the rhyme scheme is worked out for. */
export const MAX_POEM_TEXT = 20_000;

const Query = z.object({ word: z.string().trim().min(1).max(40) }).strict();
const SchemeBody = z.object({ text: z.string().max(MAX_POEM_TEXT) }).strict();

export function createRhymeRouter(): Router {
  const router = Router();

  router.get('/api/make/rhymes', async (req, res) => {
    const parsed = Query.safeParse(req.query);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({ error: 'Mark one word to find its rhymes.', code: 'invalid_query', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid query' });
    }
    const index = await loadRhymeIndex();
    res.json(index.rhymes(parsed.data.word));
  });

  router.post('/api/make/rhyme-scheme', async (req, res) => {
    const parsed = SchemeBody.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const tooLong = issue?.code === 'too_big';
      return res.status(400).json({ error: tooLong ? 'This poem is too long to find its rhyme scheme.' : 'The rhyme scheme could not be worked out. Please try again.', code: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const index = await loadRhymeIndex();
    res.json({ stanzas: index.rhymeScheme(parsed.data.text) });
  });

  return router;
}
