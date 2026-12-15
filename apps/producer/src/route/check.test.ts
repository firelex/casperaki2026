import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkRoute, runJob } from './check.js';

afterEach(() => vi.unstubAllGlobals());

describe('checkRoute', () => {
  it('runs only on the test brain: it writes a template project, so another brain is refused before anything is made', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL | string, init?: RequestInit) => {
        const u = new URL(String(url));
        calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
        if (u.pathname === '/api/auth/login') return new Response('{}', { status: 200, headers: { 'set-cookie': 'sid=1; Path=/' } });
        if (u.pathname === '/api/producer/songs-db') return new Response(JSON.stringify({ path: '/home/someone/casperaki-data/songs.sqlite' }), { status: 200 });
        throw new Error(`unexpected call ${u.pathname}`);
      }),
    );
    await expect(checkRoute({ brainUrl: 'http://brain.test', producerSecret: 'the-producer-secret-123' }, 'p1', { detour: false })).rejects.toThrow(/only on the test brain/);
    expect(calls).toEqual(['POST /api/auth/login', 'GET /api/producer/songs-db']);
  });
});

describe('runJob (a job step in the check: Write lyrics, Sing)', () => {
  const song = { id: 'the-song' } as never;
  /** A brain whose GET /api/tasks answers come from `tasks` in turn (the last repeated). */
  function fakeBrain(tasks: unknown[][]) {
    const calls: string[] = [];
    let t = 0;
    const call = vi.fn(async (method: string, path: string, body?: unknown) => {
      calls.push(`${method} ${path}${body !== undefined && method === 'POST' && path === '/api/tasks' ? ` ${JSON.stringify(body)}` : ''}`);
      if (method === 'GET' && path === '/api/projects/tmpl') return { status: 200, json: { id: calls.filter((c) => c.startsWith('GET /api/projects')).length === 1 ? 's1' : 's3', song: { id: 'after-the-jobs' } } };
      if (method === 'PUT' && path === '/api/songs/s1') return { status: 200, json: { id: 's2' } };
      if (method === 'GET' && path === '/api/tasks') return { status: 200, json: { tasks: tasks[Math.min(t++, tasks.length - 1)] } };
      if (method === 'POST' && path === '/api/tasks') return { status: 201, json: { task: {} } };
      if (method === 'POST' && path === '/api/tasks/w/apply') return { status: 200, json: { songId: 's3' } };
      throw new Error(`unexpected call ${method} ${path}`);
    });
    return { brain: { call } as never, calls };
  }
  const task = (id: string, kind: string, songId: string, state: string, message?: string) => ({ id, kind, title: 'Song', songId, state, ...(message ? { message } : {}), startedAt: 'x', steps: [] });
  const action = { kind: 'startJob', job: { kind: 'sing', singerId: 'u-1', sections: ['chorus1'] }, label: 'Sing' };
  const noWait = async () => undefined;

  it('saves the song, starts the job on it, puts each result in (and waits for the jobs it starts) and reads the song back', async () => {
    const { brain, calls } = fakeBrain([
      [task('old', 'sing', 'elsewhere', 'failed', 'long ago')],
      [task('old', 'sing', 'elsewhere', 'failed'), task('w', 'sing', 's2', 'running')],
      [task('old', 'sing', 'elsewhere', 'failed'), task('w', 'sing', 's2', 'ready')],
      [task('old', 'sing', 'elsewhere', 'failed'), task('w', 'sing', 's3', 'done'), task('fx', 'vocalFx', 's3', 'running')],
      [task('old', 'sing', 'elsewhere', 'failed'), task('w', 'sing', 's3', 'done'), task('fx', 'vocalFx', 's3', 'done')],
    ]);
    await expect(runJob(brain, 'tmpl', { tool: 'sing' }, action, song, noWait)).resolves.toEqual({ id: 'after-the-jobs' });
    expect(calls).toEqual([
      'GET /api/projects/tmpl',
      'PUT /api/songs/s1',
      'GET /api/tasks',
      'POST /api/tasks {"kind":"sing","singerId":"u-1","sections":["chorus1"],"songId":"s2","song":{"id":"the-song"}}',
      'GET /api/tasks',
      'GET /api/tasks',
      'POST /api/tasks/w/apply',
      'GET /api/tasks',
      'GET /api/tasks',
      'GET /api/projects/tmpl',
    ]);
  });

  it('throws with the error of a failed job, and when the dry run named no job', async () => {
    const { brain } = fakeBrain([[], [task('w', 'sing', 's2', 'failed', 'The singer is not available')]]);
    await expect(runJob(brain, 'tmpl', { tool: 'sing' }, action, song, noWait)).rejects.toThrow(/sing: the job sing: Song \(w\) failed: The singer is not available/u);
    await expect(runJob(fakeBrain([]).brain, 'tmpl', { tool: 'sing' }, { kind: 'export' }, song, noWait)).rejects.toThrow(/no song and no job to start/u);
  });
});
