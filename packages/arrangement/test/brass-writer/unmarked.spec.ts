// Songs made before the brass writer keep their brass (docs/superpowers/specs/2026-12-09-brass-writer-design.md: "Old
// songs changing on their own" is an anti-goal). Their generator params lack the `brassWriter` mark; regenerating them
// must give exactly the song they were (hashed with sorted keys, as song ids are). The fixture holds the hashes of such songs, made before the writer existed.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import { canonicalStringifySong } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { freshParamsOfGenre } from '../../src/context.js';
import { orchestrate } from '../../src/index.js';

const FIXTURE = new URL('../fixtures/brass-unmarked.json', import.meta.url);

/** Old-song params: Schlager with the brass answers mark (fresh Schlager songs had it), Latin and Organic Vibes with
 *  no brass mark; seeds whose songs have brass. */
const CASES: { genre: string; seed: string; bpm: number; brassAnswers: boolean }[] = JSON.parse(readFileSync(new URL('../fixtures/brass-unmarked-cases.json', import.meta.url), 'utf8'));

const songHash = (c: (typeof CASES)[number]) => {
  const params = freshParamsOfGenre({ genre: c.genre, key: 'C', bpm: c.bpm, seed: c.seed });
  const inner = { ...(params.params ?? {}) } as Record<string, unknown>;
  delete inner['brassWriter'];
  // (nor the stress pushes, 2026-12-11: these songs were made before them)
  delete inner['stressPushes'];
  delete inner['joinedLeaps'];
  // (nor the real songs' forms nor the section pickups, 2026-12-13: they had the first genre forms)
  inner['genreForms'] = true;
  delete inner['sectionPickups'];
  if (c.brassAnswers) inner['brassAnswers'] = true;
  else delete inner['brassAnswers'];
  return createHash('sha256').update(canonicalStringifySong(orchestrate({ ...params, params: inner }))).digest('hex').slice(0, 16);
};

describe('songs without the brass writer mark', () => {
  it('regenerate exactly as before', () => {
    const hashes = Object.fromEntries(CASES.map((c) => [`${c.genre}/${c.seed}`, songHash(c)]));
    if (process.env['UPDATE_BRASS_UNMARKED'] === '1') writeFileSync(FIXTURE, `${JSON.stringify(hashes, null, 2)}\n`);
    expect(hashes).toEqual(JSON.parse(readFileSync(FIXTURE, 'utf8')));
  });
});
