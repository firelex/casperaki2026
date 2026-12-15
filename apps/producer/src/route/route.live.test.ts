// The route check on a running test brain (scripts/test-brain.sh; TEST_SET=live): the route from today's New song with
// the seed of "Nobody knows" (demo project bedec9e1c9f98954) must land exactly on the finished song.

import { describe, expect, it } from 'vitest';

import { producerSecret, required } from '../config.js';
import { checkRoute } from './check.js';

const NOBODY_KNOWS = 'bedec9e1c9f98954';

describe('the route to "Nobody knows"', () => {
  it('leaves no difference and no refused step', async () => {
    const r = await checkRoute({ brainUrl: required(process.env, 'PRODUCER_BRAIN_URL'), producerSecret: producerSecret() }, NOBODY_KNOWS, { detour: false });
    expect(r.refused).toEqual([]);
    expect(r.left).toEqual([]);
  }, 900_000);
});
