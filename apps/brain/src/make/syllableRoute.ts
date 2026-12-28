// Syllable counts for make·words's Poems tab: how many syllables each line of a poem has, from the CMU pronouncing
// dictionary that the rhymes use (rhymes.ts; no model). The poems book (chapter 5, "Poems with rules") teaches forms
// that count syllables: the haiku (5, 7, 5), the cinquain (2, 4, 6, 8, 2) and the limerick. Like every /api route,
// this needs a signed-in user when the brain has sign-in (bootstrap.ts guards all of /api). Nothing the child writes
// is logged.
//
// POST /api/make/syllables { lines: ["An old silent pond", ...] }
//   → { lines: [{ syllables: 5, unknown: [] }, ...] }, one per line, in order.
// A word the dictionary does not have (a made-up name, a number written in digits) is not counted and is listed in
// `unknown`, so the page can show "?" for it.

import { Router } from 'express';
import { z } from 'zod';

import { loadRhymeIndex, normalise, type RhymeIndex } from './rhymes.js';

/** The most lines counted at once, and the longest line. */
export const MAX_LINES = 400;
export const MAX_LINE = 300;

const Body = z.object({ lines: z.array(z.string().max(MAX_LINE)).max(MAX_LINES) }).strict();

export interface LineSyllables {
  /** The syllables of the words the dictionary knows. */
  syllables: number;
  /** The words it does not know, as they are written in the line. */
  unknown: string[];
}

/** A line's syllables: each word's vowel sounds, in the first (commonest) way the dictionary says it. */
export function countLine(index: RhymeIndex, line: string): LineSyllables {
  let syllables = 0;
  const unknown: string[] = [];
  for (const [written] of line.matchAll(/[A-Za-z0-9’']+/g)) {
    // A number in digits ("3", "3rd") is not in the dictionary, which spells numbers out.
    const word = /\d/.test(written) ? undefined : normalise(written);
    if (word === '') continue;
    const prons = word === undefined ? undefined : index.pronunciationsOf(word);
    if (!prons) {
      unknown.push(written);
      continue;
    }
    syllables += prons[0].filter((phone) => /\d$/.test(phone)).length;
  }
  return { syllables, unknown };
}

export function createSyllableRouter(): Router {
  const router = Router();

  router.post('/api/make/syllables', async (req, res) => {
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const tooLong = issue?.code === 'too_big';
      return res.status(400).json({ error: tooLong ? 'This poem is too long to count its syllables.' : 'The syllables could not be counted. Please try again.', code: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const index = await loadRhymeIndex();
    res.json({ lines: parsed.data.lines.map((line) => countLine(index, line)) });
  });

  return router;
}
