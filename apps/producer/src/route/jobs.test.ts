import { describe, expect, it } from 'vitest';

import { waitForStepJobs, type JobView } from './jobs.js';

/** A list() that answers each call with the next of `answers` (the last one repeated). */
function sequence(answers: JobView[][]) {
  let i = 0;
  return async () => answers[Math.min(i++, answers.length - 1)]!;
}
const clock = () => {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
};
const old: JobView = { id: 'old', label: 'sing: Old', state: 'failed', message: 'long ago' };

describe('waitForStepJobs', () => {
  it('waits until the jobs the step started are done, later jobs they start too, and ignores the jobs from before', async () => {
    const list = sequence([
      [old, { id: 'w', label: 'sing: S', state: 'running' }],
      [old, { id: 'w', label: 'sing: S', state: 'ready' }],
      [old, { id: 'w', label: 'sing: S', state: 'done' }, { id: 'fx', label: 'vocalFx: S', state: 'running' }],
      [old, { id: 'w', label: 'sing: S', state: 'done' }, { id: 'fx', label: 'vocalFx: S', state: 'done' }],
    ]);
    const done = await waitForStepJobs({ list, ...clock() }, { step: 'sing', known: new Set(['old']) });
    expect(done.map((j) => j.id)).toEqual(['w', 'fx']);
  });

  it('applies a ready job when it is given how (the route check has no Studio page to do it)', async () => {
    const applied: string[] = [];
    let state: JobView['state'] = 'ready';
    const list = async () => [{ id: 'w', label: 'writeLyrics: S', state }];
    await waitForStepJobs({ list, apply: async (id) => void (applied.push(id), (state = 'done')), ...clock() }, { step: 'write_lyrics', known: new Set() });
    expect(applied).toEqual(['w']);
  });

  it('throws with the error of a failed job, when the step started no job, and after the time limit', async () => {
    await expect(waitForStepJobs({ list: sequence([[old, { id: 'w', label: 'sing: S', state: 'failed', message: 'SoulX is down' }]]), ...clock() }, { step: 'sing', known: new Set(['old']) })).rejects.toThrow(
      /sing: the job sing: S \(w\) failed: SoulX is down/u,
    );
    let applied = 0;
    await expect(
      waitForStepJobs({ list: sequence([[{ id: 'w', label: 'sing: S', state: 'ready' }]]), apply: async () => void applied++, ...clock() }, { step: 'sing', known: new Set(), timeoutMs: 60_000 }),
    ).rejects.toThrow(/still waiting after 1 minutes for sing: S \[ready\]/u);
    // tried once a poll (3 s) over the minute, then given up
    expect(applied).toBe(22);
    await expect(waitForStepJobs({ list: sequence([[old]]), ...clock() }, { step: 'sing', known: new Set(['old']) })).rejects.toThrow(/started no job/u);
    await expect(waitForStepJobs({ list: sequence([[{ id: 'w', label: 'sing: S', state: 'running' }]]), ...clock() }, { step: 'sing', known: new Set(), timeoutMs: 60_000 })).rejects.toThrow(/still waiting after 1 minutes for sing: S \[running\]/u);
  });
});
