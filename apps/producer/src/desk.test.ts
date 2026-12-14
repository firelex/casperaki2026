import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CLICK_PATHS, OFF_SCREEN_TOOLS } from '../../web/src/producer/clickPaths';
import { startDesk, type Desk, type DeskDeps } from './desk.js';
import type { ToolOutcome } from './perform.js';
import { appendLog, readLog } from './sessionLog.js';

const brainTool = (name: string) => ({ type: 'function', function: { name, description: `the ${name} tool`, parameters: { type: 'object', properties: {} } } });
const ALLOWED = [...Object.keys(CLICK_PATHS), ...OFF_SCREEN_TOOLS];
const snap = (over: Record<string, unknown> = {}) => ({ songId: 'song-1', song: {}, playing: false, ended: false, settling: false, jobs: [], mixer: { muted: [], soloed: [] }, unsaved: false, ...over });

function fakes(opts: { perform?: (name: string, args: unknown) => Promise<ToolOutcome>; snaps?: unknown[] } = {}) {
  let t = 1000;
  const now = () => (t += 10);
  const snaps = [...(opts.snaps ?? [snap()])];
  const studio = {
    snapshot: vi.fn(async () => (snaps.length > 1 ? snaps.shift() : snaps[0])),
    openSong: vi.fn(async () => {}),
    waitSettled: vi.fn(async () => {}),
  };
  const brain = {
    tools: vi.fn(async () => ({ tools: [...ALLOWED, 'cancel_job', 'open_tab'].map(brainTool) })),
    listen: vi.fn(async () => ({ text: 'The kick is loud and clear.', clip: { fromS: 0, toS: 10 } })),
  };
  const perform = vi.fn(async (_deps: unknown, name: string, args: unknown): Promise<ToolOutcome> => {
    if (opts.perform) return opts.perform(name, args);
    const startMs = now();
    return { kind: 'done', summary: `did ${name}`, startMs, endMs: now() };
  });
  // A recording folder as the recorder leaves it while running: its index of frame times.
  const recDir = mkdtempSync(join(tmpdir(), 'desk-rec-'));
  writeFileSync(join(recDir, 'index.jsonl'), `${JSON.stringify({ kind: 'frame', file: join(recDir, 'frames', '000001.jpg'), atMs: 1 })}\n`);
  const recording = { dir: recDir, stop: vi.fn(async () => ({ frames: [{ file: '/rec/f.jpg', atMs: 1 }], audio: [], endMs: 2 })) };
  const deps = {
    studio,
    brain,
    perform,
    player: vi.fn(),
    now,
    sleep: vi.fn(async (ms: number) => void (t += ms)),
    startRecording: vi.fn(async () => recording),
  } as unknown as DeskDeps;
  return { deps, studio, brain, perform, recording };
}

let desk: Desk | undefined;
afterEach(async () => {
  await desk?.close();
  desk = undefined;
});

const fresh = () => mkdtempSync(join(tmpdir(), 'desk-'));
const open = async (deps: DeskDeps, episodeDir = fresh()) => {
  desk = await startDesk(deps, { episodeDir, brief: 'Make a happy dance song.', port: 0 });
  return { desk, episodeDir };
};
async function call(d: Desk, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${d.url}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
  return { status: res.status, json: await res.json() };
}
const tool = (d: Desk, name: string, args: unknown = {}) => call(d, 'POST', '/tool', { name, args });

describe('the producer desk', () => {
  it('tools lists only tools with a click path or off screen, plus the producer tools', async () => {
    const f = fakes();
    const { desk } = await open(f.deps);
    const { status, json } = await call(desk, 'GET', '/tools');
    expect(status).toBe(200);
    const names = json.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual([...ALLOWED, 'say', 'listen', 'wait_for_jobs', 'finish'].sort());
    expect(names).not.toContain('cancel_job');
    const play = json.tools.find((t: { name: string }) => t.name === 'play');
    expect(play).toEqual({ name: 'play', description: 'the play tool', inputSchema: { type: 'object', properties: {} } });
    expect(json.tools.find((t: { name: string }) => t.name === 'say').inputSchema.required).toEqual(['text']);
  });

  it('a refused tool comes back refused and clicks nothing', async () => {
    const f = fakes({ perform: async () => ({ kind: 'refused', error: 'There is no track Nope.', startMs: 1, endMs: 2 }) });
    const { desk, episodeDir } = await open(f.deps);
    const brainRefusal = await tool(desk, 'remove_track', { track: 'Nope' });
    expect(brainRefusal).toEqual({ status: 200, json: { kind: 'refused', error: 'There is no track Nope.', startMs: 1, endMs: 2 } });
    // A tool the producer may not use (no click path, not off screen) is refused by the desk itself.
    const deskRefusal = await tool(desk, 'cancel_job', { id: 'x' });
    expect(deskRefusal.status).toBe(200);
    expect(deskRefusal.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/cancel_job/) });
    expect(f.perform).toHaveBeenCalledOnce();
    expect(f.deps.player).not.toHaveBeenCalled();
    const log = readLog(episodeDir);
    expect(log.filter((e) => e.t === 'segment')).toEqual([]);
    expect(log.filter((e) => e.t === 'tool').map((e) => e.t === 'tool' && e.outcome.kind)).toEqual(['refused', 'refused']);
  });

  it('say lines are logged with their time and counted against the budget', async () => {
    const f = fakes();
    const { desk, episodeDir } = await open(f.deps);
    const said = await tool(desk, 'say', { text: 'Right, let us start with the drums.', direction: 'relaxed' });
    expect(said.status).toBe(200);
    expect(said.json.kind).toBe('done');
    const line = readLog(episodeDir).find((e) => e.t === 'say');
    expect(line).toMatchObject({ t: 'say', id: 'line-1', text: 'Right, let us start with the drums.', direction: 'relaxed' });
    expect(line?.t === 'say' && line.atMs).toBeGreaterThan(1000);
    expect((await call(desk, 'GET', '/status')).json).toMatchObject({ songId: 'song-1', words: 7, listens: 0, budget: { words: 1100, listens: 6 } });
    // More than 40 words in one line is refused and not counted.
    const long = await tool(desk, 'say', { text: Array.from({ length: 41 }, () => 'word').join(' ') });
    expect(long.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/40 words/) });
    expect((await call(desk, 'GET', '/status')).json.words).toBe(7);
  });

  it('finish is refused before export', async () => {
    const f = fakes();
    const { desk, episodeDir } = await open(f.deps);
    const early = await tool(desk, 'finish');
    expect(early.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/export/) });
    expect(f.recording.stop).not.toHaveBeenCalled();
    expect((await tool(desk, 'export_audio')).json.kind).toBe('done');
    const done = await tool(desk, 'finish');
    expect(done.json.kind).toBe('done');
    expect(f.recording.stop).toHaveBeenCalledOnce();
    await expect(desk.finished).resolves.toBeUndefined();
    // The exported tool was shown: its stretch of the recording is logged.
    expect(readLog(episodeDir).filter((e) => e.t === 'segment')).toHaveLength(1);
  });

  it('a failing tool answers 500 and the desk stays up', async () => {
    let fail = true;
    const f = fakes({
      perform: async (name) => {
        if (fail) throw new Error('remove_track, step 2 (click track-remove): the control did not show');
        return { kind: 'done', summary: `did ${name}`, startMs: 5000, endMs: 6000 };
      },
    });
    const { desk, episodeDir } = await open(f.deps);
    const failed = await tool(desk, 'remove_track', { track: 'Bass' });
    expect(failed).toEqual({ status: 500, json: { error: 'remove_track, step 2 (click track-remove): the control did not show' } });
    expect(readLog(episodeDir).filter((e) => e.t === 'tool')).toEqual([]);
    fail = false;
    expect((await tool(desk, 'remove_track', { track: 'Bass' })).json).toMatchObject({ kind: 'done' });
    expect((await call(desk, 'GET', '/status')).status).toBe(200);
  });

  it('resume continues from the last finished step', async () => {
    const episodeDir = fresh();
    appendLog(episodeDir, { t: 'song', songId: 'song-7' });
    appendLog(episodeDir, { t: 'say', atMs: 100, id: 'line-1', text: 'Here we go then.' });
    appendLog(episodeDir, { t: 'tool', name: 'remove_track', args: { track: 'Bass' }, outcome: { kind: 'done', summary: 'removed', startMs: 200, endMs: 300 } });
    // The earlier run died before finish: its recording has only its index.
    const crashed = join(episodeDir, 'recording-1');
    mkdirSync(crashed);
    writeFileSync(join(crashed, 'index.jsonl'), `${JSON.stringify({ kind: 'frame', file: join(crashed, 'frames', '000001.jpg'), atMs: 150 })}\n${JSON.stringify({ kind: 'frame', file: join(crashed, 'frames', '000002.jpg'), atMs: 320 })}\n`);
    appendLog(episodeDir, { t: 'segment', dir: crashed, startMs: 200, endMs: 300 });
    // The screen stood still after the last frame: a later segment ends after it.
    appendLog(episodeDir, { t: 'segment', dir: crashed, startMs: 330, endMs: 400 });
    const f = fakes({ snaps: [snap({ songId: 'song-7' })] });
    const { desk } = await open(f.deps, episodeDir);
    expect(f.studio.openSong).toHaveBeenCalledWith('song-7');
    expect(f.perform).not.toHaveBeenCalled();
    expect((await call(desk, 'GET', '/status')).json).toMatchObject({ songId: 'song-7', words: 4, lastStep: { index: 4 } });
    expect(JSON.parse(readFileSync(join(crashed, 'recording.json'), 'utf8'))).toMatchObject({ endMs: 400, frames: [{ atMs: 150 }, { atMs: 320 }] });
    expect((await tool(desk, 'say', { text: 'Next line.' })).json.kind).toBe('done');
    const log = readLog(episodeDir);
    expect(log.slice(0, 5).map((e) => e.t)).toEqual(['song', 'say', 'tool', 'segment', 'segment']);
    expect(log[5]).toMatchObject({ t: 'say', id: 'line-2', text: 'Next line.' });
  });

  it('listen saves, plays the stretch on screen, stops and logs the answer', async () => {
    const order: string[] = [];
    const f = fakes({
      snaps: [snap(), snap({ unsaved: true }), snap({ unsaved: false })],
      perform: async (name, args) => {
        order.push(`${name} ${JSON.stringify(args)}`);
        return { kind: 'done', summary: name, startMs: 1, endMs: 2 };
      },
    });
    const { desk, episodeDir } = await open(f.deps);
    const heard = await tool(desk, 'listen', { question: 'Is the kick loud enough?', fromSection: 'chorus', seconds: 10 });
    expect(heard.json).toMatchObject({ kind: 'done', summary: 'The kick is loud and clear.' });
    expect(order).toEqual(['save {}', 'play {"fromSection":"chorus"}', 'stop {}']);
    expect(f.deps.sleep).toHaveBeenCalledWith(10_000);
    expect(f.brain.listen).toHaveBeenCalledWith({ songId: 'song-1', question: 'Is the kick loud enough?', fromSection: 'chorus', seconds: 10 });
    const log = readLog(episodeDir);
    const listen = log.find((e) => e.t === 'listen');
    expect(listen).toMatchObject({ question: 'Is the kick loud enough?', answer: 'The kick is loud and clear.' });
    expect((await call(desk, 'GET', '/status')).json.listens).toBe(1);
  });

  it('a failed job is raised once; later waits pass it, even after a resume, and a new failure raises', async () => {
    const job = (id: string, state: string) => ({ id, label: `sing: ${id}`, state });
    const f = fakes({
      snaps: [
        snap(),
        snap({ jobs: [job('j1', 'failed')] }),
        snap({ jobs: [job('j1', 'failed'), job('j2', 'running')] }),
        snap({ jobs: [job('j1', 'failed'), job('j2', 'done')] }),
      ],
    });
    const { desk: d, episodeDir } = await open(f.deps);
    const first = await tool(d, 'wait_for_jobs');
    expect(first.status).toBe(500);
    expect(first.json.error).toMatch(/sing: j1.*failed/);
    expect(readLog(episodeDir).filter((e) => e.t === 'jobFailed')).toEqual([{ t: 'jobFailed', id: 'j1', label: 'sing: j1' }]);
    const second = await tool(d, 'wait_for_jobs');
    expect(second.status).toBe(200);
    expect(second.json).toMatchObject({ kind: 'done', summary: 'Done: sing: j2.' });
    await d.close();
    desk = undefined;

    // A resumed desk knows j1 was reported; a new failure (j3) raises.
    const r = fakes({ snaps: [snap({ jobs: [job('j1', 'failed'), job('j3', 'failed')] })] });
    const resumed = await startDesk(r.deps, { episodeDir, brief: 'b', port: 0 });
    try {
      const third = await tool(resumed, 'wait_for_jobs');
      expect(third.status).toBe(500);
      expect(third.json.error).toMatch(/sing: j3/);
      expect(third.json.error).not.toMatch(/sing: j1/);
    } finally {
      await resumed.close();
    }
  });

  it('a body that is not JSON answers 400 naming the problem', async () => {
    const f = fakes();
    const { desk } = await open(f.deps);
    const res = await fetch(`${desk.url}/tool`, { method: 'POST', body: '{"name": "say", ' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not JSON/);
  });

  it('wait_for_jobs waits until the jobs are done, and a failed job answers 500', async () => {
    const job = (state: string) => ({ id: 'j1', label: 'sing: Song', state });
    const f = fakes({ snaps: [snap(), snap({ jobs: [job('running')] }), snap({ jobs: [job('running')] }), snap({ jobs: [job('done')] }), snap({ jobs: [job('failed')] })] });
    const { desk, episodeDir } = await open(f.deps);
    expect((await tool(desk, 'wait_for_jobs')).json).toMatchObject({ kind: 'done' });
    expect(readLog(episodeDir).find((e) => e.t === 'wait')).toMatchObject({ what: 'sing: Song' });
    const failed = await tool(desk, 'wait_for_jobs');
    expect(failed.status).toBe(500);
    expect(failed.json.error).toMatch(/sing: Song.*failed/);
  });
});
