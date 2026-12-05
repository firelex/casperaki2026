import { afterEach, describe, expect, it, vi } from 'vitest';

import { HarnessImageService } from '../src/artwork/tasks.js';

// The image service picks its own picture size and steps (each model has its own: small-sd 25 steps at 512 px,
// Z-Image-Turbo 9 steps at 1024 px); the brain sends what it draws and the seed.
describe('the harness image service', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for a picture with only the prompt and the seed', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/generate')) {
        bodies.push(JSON.parse(init!.body!));
        return new Response(JSON.stringify({ job_id: 'j1' }), { status: 202 });
      }
      if (url.includes('/result')) return new Response(JSON.stringify({ state: 'done' }));
      return new Response(new Uint8Array([1, 2, 3]));
    });
    const png = await new HarnessImageService('http://images:1/').draw('a fox', 7);
    expect(bodies).toEqual([{ prompt: 'a fox', seed: 7 }]);
    expect([...png]).toEqual([1, 2, 3]);
  });
});
