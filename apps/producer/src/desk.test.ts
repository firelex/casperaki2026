import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CLICK_PATHS, OFF_SCREEN_TOOLS, PRO_MODE_ON } from '../../web/src/producer/clickPaths';
import { CUT_WARN_S, lengthWarning, ROUTE_SNAPSHOT_FILE, startDesk, type Desk, type DeskDeps } from './desk.js';
import type { ToolOutcome } from './perform.js';
import { clone, fixtureSong } from './route/fixtures.js';
import type { DeskRoute } from './route/session.js';
import { appendLog, readLog } from './sessionLog.js';

const brainTool = (name: string) => ({ type: 'function', function: { name, description: `the ${name} tool`, parameters: { type: 'object', properties: {} } } });
const ALLOWED = [...Object.keys(CLICK_PATHS), ...OFF_SCREEN_TOOLS];
const snap = (over: Record<string, unknown> = {}) => ({ songId: 'song-1', song: {}, playing: false, ended: false, settling: false, jobs: [], mixer: { muted: [], soloed: [] }, unsaved: false, pro: true, ...over });

type Saved = { projectId: string; song: unknown; mix: unknown };
function fakes(opts: { perform?: (name: string, args: unknown) => Promise<ToolOutcome>; snaps?: unknown[]; saved?: () => Saved } = {}) {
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
  const recording = { dir: recDir, stop: vi.fn(async () => ({ frames: [{ file: '/rec/f.jpg', atMs: 1 }], audio: [], endMs: 2 })), audioProblem: vi.fn((): string | null => null) };
  const deps = {
    studio,
    brain,
    perform,
    player: vi.fn(),
    now,
    sleep: vi.fn(async (ms: number) => void (t += ms)),
    startRecording: vi.fn(async () => recording),
    exportedFile: vi.fn(async () => '/ep/export/Nobody-knows.mp3'),
    taskMessages: vi.fn(async () => new Map<string, string | undefined>([['s1', 'The singing model is not running']])),
    savedSong: vi.fn(async () => {
      if (!opts.saved) throw new Error('this test gives no saved song');
      return opts.saved();
    }),
  } as unknown as DeskDeps;
  return { deps, studio, brain, perform, recording };
}

let desk: Desk | undefined;
afterEach(async () => {
  await desk?.close();
  desk = undefined;
});

const fresh = () => mkdtempSync(join(tmpdir(), 'desk-'));
const open = async (deps: DeskDeps, episodeDir = fresh(), route?: DeskRoute) => {
  desk = await startDesk(deps, { episodeDir, brief: 'Make a happy dance song.', port: 0, ...(route === undefined ? {} : { route }) });
  return { desk, episodeDir };
};

/** A route of three steps to the fixture song (the finished project is "fin"). */
const ROUTE: DeskRoute = {
  projectId: 'fin',
  templateProjectId: 'tpl',
  steps: [
    { tool: 'new_song', args: { genre: 'edm', key: 'C', bpm: 128, seed: 'seed-x' }, group: 'start', show: 'full', why: 'I start from New song.', how: 'Click New song.' },
    { tool: 'remove_track', args: { track: 'Bass' }, group: 'tracks', show: 'full', why: 'The bass fights the kick.', how: 'Right-click the track and choose Delete.' },
    { tool: 'save', args: {}, group: 'finish', show: 'full', why: 'Done, so I save.', how: 'Click Save.' },
  ],
  finished: { song: fixtureSong(), mix: null, standard: [] },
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
    expect((await call(desk, 'GET', '/status')).json).toMatchObject({ songId: 'song-1', words: 7, listens: 0, budget: { words: 1100, listens: 60 } });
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

  it('a tool off the route is recorded as off-route but allowed; the next step done marks it done', async () => {
    const f = fakes({ saved: () => ({ projectId: 'p', song: clone(fixtureSong()), mix: null }) });
    const { desk: d, episodeDir } = await open(f.deps, fresh(), ROUTE);
    const off = await tool(d, 'mute_track', { track: 'Drums' });
    expect(off.json).toMatchObject({ kind: 'done', route: { onRoute: false, next: { index: 0, tool: 'new_song' } } });
    const first = await tool(d, 'new_song', { seed: 'seed-x', bpm: 128, key: 'C', genre: 'edm' });
    expect(first.json).toMatchObject({ kind: 'done', route: { onRoute: true, step: 0, next: { index: 1, tool: 'remove_track', args: { track: 'Bass' }, show: 'full', why: 'The bass fights the kick.', how: 'Right-click the track and choose Delete.' } } });
    // A tool that only reads gets no route verdict (it is neither on nor off the route).
    const look = await tool(d, 'get_song', {});
    expect(look.json.kind).toBe('done');
    expect(look.json.route).toBeUndefined();
    // The right tool with other arguments is off the route.
    await tool(d, 'listen', { question: 'How does it sound?', seconds: 6 });
    expect((await tool(d, 'remove_track', { track: 'Keys' })).json.route).toMatchObject({ onRoute: false, next: { index: 1 } });
    // The persona carries the plan: every step's reason and how it is shown.
    const persona = (await call(d, 'GET', '/persona')).json.prompt as string;
    for (const s of ROUTE.steps) expect(persona).toContain(`(show in full) ${s.why}`);
    const route = (await call(d, 'GET', '/route')).json;
    expect(route.steps.map((s: { done: boolean }) => s.done)).toEqual([true, false, false]);
    expect(route).toMatchObject({ done: 1, total: 3, next: { index: 1, tool: 'remove_track' } });
    expect(readLog(episodeDir).filter((e) => e.t === 'route')).toEqual([
      { t: 'route', tool: 'mute_track', step: null },
      { t: 'route', tool: 'new_song', step: 0 },
      { t: 'route', tool: 'remove_track', step: null },
    ]);
    await d.close();
    desk = undefined;
    // A resumed desk knows which steps are done.
    const resumed = await startDesk(fakes().deps, { episodeDir, brief: 'b', port: 0, route: ROUTE });
    try {
      expect((await call(resumed, 'GET', '/route')).json).toMatchObject({ done: 1, next: { index: 1 } });
    } finally {
      await resumed.close();
    }
  });

  it('a desk without a route has no route to show', async () => {
    const { desk } = await open(fakes().deps);
    const r = await call(desk, 'GET', '/route');
    expect(r.status).toBe(500);
    expect(r.json.error).toMatch(/without a route/);
  });

  it('finish is refused while route steps are left, and while the saved song differs from the finished song', async () => {
    let saved: Saved = { projectId: 'p-episode', song: clone(fixtureSong()), mix: null };
    const changed = clone(fixtureSong()) as any;
    changed.arrangement.bridge1.overrides.Synths.bars[0].notes['0'][0].note = 67;
    const f = fakes({ saved: () => saved });
    const { desk } = await open(f.deps, fresh(), ROUTE);
    await tool(desk, 'new_song', ROUTE.steps[0]!.args);
    await tool(desk, 'listen', { question: 'How does it sound?', seconds: 6 });
    expect((await tool(desk, 'export_audio')).json.kind).toBe('done');
    const early = await tool(desk, 'finish');
    expect(early.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/2 steps of the route are left.*remove_track/s) });
    await tool(desk, 'remove_track', { track: 'Bass' });
    await tool(desk, 'listen', { question: 'How does it sound?', seconds: 6 });
    await tool(desk, 'save', {});
    await tool(desk, 'export_audio');
    saved = { projectId: 'p-episode', song: changed, mix: null };
    const differs = await tool(desk, 'finish');
    expect(differs.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/bridge1 \/ Synths \(part\)/) });
    // The finished song's own project proves nothing.
    saved = { projectId: 'fin', song: clone(fixtureSong()), mix: null };
    expect((await tool(desk, 'finish')).json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/finished song's own project fin/) });
    saved = { projectId: 'p-episode', song: clone(fixtureSong()), mix: null };
    expect(f.recording.stop).not.toHaveBeenCalled();
    expect((await tool(desk, 'finish')).json.kind).toBe('done');
    expect(f.recording.stop).toHaveBeenCalledOnce();
  });

  it('finish is refused while the page has unsaved edits (the saved song is what is compared)', async () => {
    const f = fakes({ snaps: [snap()], saved: () => ({ projectId: 'p', song: clone(fixtureSong()), mix: null }) });
    const route: DeskRoute = { ...ROUTE, steps: [ROUTE.steps[0]!] };
    const { desk } = await open(f.deps, fresh(), route);
    await tool(desk, 'new_song', route.steps[0]!.args);
    await tool(desk, 'listen', { question: 'How does it sound?', seconds: 6 });
    await tool(desk, 'export_audio');
    f.studio.snapshot.mockImplementation(async () => snap({ unsaved: true }));
    expect((await tool(desk, 'finish')).json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/unsaved/) });
  });

  it('a Pro tool turns Pro mode on first, by the mixer\'s PRO button, shown as its own stretch', async () => {
    const f = fakes({ snaps: [snap({ pro: false }), snap({ pro: false }), snap({ pro: true })], perform: async () => ({ kind: 'refused', error: 'no such bus', startMs: 5000, endMs: 5001 }) });
    const { desk, episodeDir } = await open(f.deps);
    expect((await tool(desk, 'reset_bus_setting', { bus: 'nope', slot: 1, setting: 0 })).json.kind).toBe('refused');
    expect(f.deps.player).toHaveBeenCalledWith(f.studio, PRO_MODE_ON, expect.any(Function), 'pro_mode');
    expect(f.perform).toHaveBeenCalledOnce();
    // The press is kept in the cut even when the tool is then refused: Pro mode stays on in what follows.
    const log = readLog(episodeDir);
    const press = log.find((e) => e.t === 'tool' && e.name === 'pro_mode');
    expect(press).toMatchObject({ outcome: { kind: 'done' } });
    expect(log.filter((e) => e.t === 'segment')).toHaveLength(1);
  });

  it('the route verdict is logged before anything else can fail', async () => {
    const f = fakes();
    const { desk: d, episodeDir } = await open(f.deps, fresh(), ROUTE);
    // the snapshot read after the clicks (for the song id) fails
    f.studio.snapshot.mockImplementationOnce(async () => {
      throw new Error('the page crashed');
    });
    expect((await tool(d, 'new_song', ROUTE.steps[0]!.args)).status).toBe(500);
    expect(readLog(episodeDir).filter((e) => e.t === 'route')).toEqual([{ t: 'route', tool: 'new_song', step: 0 }]);
    expect((await call(d, 'GET', '/route')).json.done).toBe(1);
  });

  it('an edit after the export makes the export stale: finish asks for it again', async () => {
    const f = fakes();
    const { desk: d } = await open(f.deps);
    await tool(d, 'export_audio');
    await tool(d, 'remove_track', { track: 'Bass' });
    expect((await tool(d, 'finish')).json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/export/) });
    // playing and muting change nothing in the song
    await tool(d, 'listen', { question: 'How does it sound?', seconds: 6 });
    await tool(d, 'export_audio');
    await tool(d, 'play', {});
    await tool(d, 'mute_track', { track: 'Bass' });
    expect((await tool(d, 'finish')).json.kind).toBe('done');
  });

  it('a desk resumed on a log that followed a route refuses to start without the route', async () => {
    const episodeDir = fresh();
    appendLog(episodeDir, { t: 'song', songId: 'song-1' });
    appendLog(episodeDir, { t: 'route', tool: 'new_song', step: 0 });
    await expect(startDesk(fakes().deps, { episodeDir, brief: 'b', port: 0 })).rejects.toThrow(/followed a route/);
  });

  it('status lists the audible changes not yet heard; a listen clears them; save, play and the like add nothing; a resume rebuilds them', async () => {
    const f = fakes({ snaps: [snap(), snap({ unsaved: true }), snap({ unsaved: false })] });
    const { desk, episodeDir } = await open(f.deps);
    const unheard = async () => (await call(desk, 'GET', '/status')).json.unheard;
    expect(await unheard()).toEqual([]);
    await tool(desk, 'save', {});
    await tool(desk, 'play', {});
    await tool(desk, 'mute_track', { track: 'Bass' });
    await tool(desk, 'solo_track', { track: 'Bass' });
    expect(await unheard()).toEqual([]);
    await tool(desk, 'move_note', { track: 'Bass', section: 'verse1' });
    await tool(desk, 'move_note', { track: 'Bass', section: 'verse1' });
    expect(await unheard()).toEqual(['move_note', 'move_note']);
    await tool(desk, 'listen', { question: 'Does the bass sit?', seconds: 10 });
    expect(await unheard()).toEqual([]);
    await tool(desk, 'change_sound', { track: 'Keys' });
    expect(await unheard()).toEqual(['change_sound']);
    await desk.close();
    const again = await open(fakes().deps, episodeDir);
    expect((await call(again.desk, 'GET', '/status')).json.unheard).toEqual(['change_sound']);
  });

  it('refuses a change to another part, and finish, until the last change is heard; written lyrics need no listen', async () => {
    const f = fakes({ snaps: [snap(), snap({ unsaved: true }), snap({ unsaved: false })] });
    const { desk } = await open(f.deps);
    await tool(desk, 'write_lyrics', {});
    expect((await call(desk, 'GET', '/status')).json.unheard).toEqual([]);
    await tool(desk, 'change_sound', { track: 'Bass' });
    const other = (await tool(desk, 'change_sound', { track: 'Keys' })).json;
    expect(other).toMatchObject({ kind: 'refused', error: expect.stringMatching(/has not been heard yet/) });
    const sameTrackOtherTool = (await tool(desk, 'move_note', { track: 'Bass' })).json;
    expect(sameTrackOtherTool.kind).toBe('refused');
    // B then back to A is two versions: the second change_sound on Bass is refused until B is heard
    expect((await tool(desk, 'change_sound', { track: 'Bass' })).json.kind).toBe('refused');
    await tool(desk, 'export_audio');
    expect((await tool(desk, 'finish')).json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/not been heard/) });
    await tool(desk, 'listen', { question: 'How does the bass sound?', seconds: 8 });
    expect((await tool(desk, 'change_sound', { track: 'Keys' })).json.kind).toBe('done');
  });

  it('a resumed desk tells which mutes and solos the reload lost', async () => {
    const episodeDir = fresh();
    const done = (name: string, track: string) => appendLog(episodeDir, { t: 'tool', name, args: { track }, outcome: { kind: 'done', summary: name, startMs: 1, endMs: 2 } });
    appendLog(episodeDir, { t: 'song', songId: 'song-1' });
    done('mute_track', 'Bass');
    done('mute_track', 'Keys');
    done('unmute_track', 'Keys');
    done('solo_track', 'Synths');
    const f = fakes({ snaps: [snap({ mixer: { muted: [], soloed: [] } })] });
    const { desk: d } = await open(f.deps, episodeDir);
    const status = (await call(d, 'GET', '/status')).json;
    expect(status.lostOnResume).toMatchObject({ muted: ['Bass'], soloed: ['Synths'], note: expect.stringMatching(/Bass.*Synths/s) });
    // The first tool answer after the resume carries the note too (a producer need not ask for status), once.
    expect((await tool(d, 'say', { text: 'Back again.' })).json.notice).toMatch(/Bass.*Synths/s);
    expect((await tool(d, 'say', { text: 'Go on.' })).json.notice).toBeUndefined();
    // A fresh session has nothing lost.
    await d.close();
    desk = undefined;
    const { desk: d2 } = await open(fakes().deps);
    expect((await call(d2, 'GET', '/status')).json.lostOnResume).toBeNull();
  });

  it('refuses every call once the recording has lost its audio, saying why, and does nothing', async () => {
    const f = fakes();
    const { desk: d } = await open(f.deps);
    expect((await tool(d, 'say', { text: 'All good.' })).json.kind).toBe('done');
    f.recording.audioProblem.mockReturnValue('no audio chunk has arrived for 12 s');
    for (const [name, args] of [['say', { text: 'Hello.' }], ['remove_track', { track: 'Bass' }], ['finish', {}]] as const) {
      const r = await tool(d, name, args);
      expect(r.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/lost its audio.*12 s.*desk resume/s) });
    }
    expect(f.perform).not.toHaveBeenCalled();
  });

  it('export_audio is done only once the exported file is there, and says where it is', async () => {
    const f = fakes();
    const { desk: d, episodeDir } = await open(f.deps);
    const r = await tool(d, 'export_audio');
    expect(r.json).toMatchObject({ kind: 'done', summary: expect.stringMatching(/Nobody-knows\.mp3/) });
    expect(f.deps.exportedFile).toHaveBeenCalledWith(r.json.startMs);
    expect(readLog(episodeDir).find((e) => e.t === 'tool' && e.name === 'export_audio')).toMatchObject({ outcome: { summary: expect.stringMatching(/Nobody-knows\.mp3/) } });

    const g = fakes();
    (g.deps.exportedFile as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('no exported MP3 arrived in /ep/export within 60 s'));
    await d.close();
    desk = undefined;
    const { desk: d2, episodeDir: ep2 } = await open(g.deps);
    const failed = await tool(d2, 'export_audio');
    expect(failed).toMatchObject({ status: 500, json: { error: expect.stringMatching(/no exported MP3/) } });
    expect((await tool(d2, 'finish')).json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/export/) });
    expect(readLog(ep2).filter((e) => e.t === 'tool' && e.name === 'export_audio')).toEqual([]);
  });
  it('a job tool answers once its jobs, and the jobs their results start, are done and the page shows the song they left', async () => {
    const before = fixtureSong();
    const after = clone(fixtureSong()) as any;
    after.bpm = 120;
    const sing = { id: 's1', label: 'sing: Song', state: 'running' };
    const fx = { id: 'fx1', label: 'addVocalFx: Song', state: 'running' };
    let jobs: unknown[] = [{ id: 'old', label: 'writeLyrics: Song', state: 'done' }];
    let page: unknown = before;
    let calls = 0;
    const f = fakes({
      saved: () => ({ projectId: 'p', song: clone(after), mix: null }),
      perform: async (name) => {
        if (name === 'sing') jobs = [...jobs, sing];
        calls += 1;
        return { kind: 'done', summary: name, startMs: calls * 100, endMs: calls * 100 + 50 };
      },
    });
    f.studio.snapshot.mockImplementation(async () => snap({ song: page, jobs }));
    let polls = 0;
    (f.deps.sleep as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      polls += 1;
      // Sing's takes go in and start Add vocal FX; then that is done; then the page shows the new song
      if (polls === 1) jobs = [jobs[0], { ...sing, state: 'done' }, fx];
      if (polls === 2) jobs = [jobs[0], { ...sing, state: 'done' }, { ...fx, state: 'done' }];
      if (polls === 3) page = after;
    });
    const { desk: d, episodeDir } = await open(f.deps);
    const r = await tool(d, 'sing', { section: 'chorus1' });
    expect(r.json).toMatchObject({ kind: 'done' });
    expect(polls).toBe(3);
    const log = readLog(episodeDir);
    expect(log.find((e) => e.t === 'wait')).toMatchObject({ what: 'sing: Song, addVocalFx: Song' });
    expect(log.filter((e) => e.t === 'segment')).toHaveLength(2);
    // a tool that starts no job does not wait
    await tool(d, 'listen', { question: 'How does it sound?', seconds: 6 });
    polls = 0;
    expect((await tool(d, 'remove_track', { track: 'Bass' })).json.kind).toBe('done');
    expect(polls).toBe(0);
  });

  it('a job tool whose job fails fails with the brain\'s message; wait_for_jobs does not raise it again', async () => {
    let jobs: unknown[] = [];
    const f = fakes({
      saved: () => ({ projectId: 'p', song: clone(fixtureSong()), mix: null }),
      perform: async (name) => {
        jobs = [{ id: 's1', label: 'sing: Song', state: 'failed' }];
        return { kind: 'done', summary: name, startMs: 5000, endMs: 6000 };
      },
    });
    f.studio.snapshot.mockImplementation(async () => snap({ song: fixtureSong(), jobs }));
    const { desk: d, episodeDir } = await open(f.deps);
    const r = await tool(d, 'sing', { section: 'chorus1' });
    expect(r).toEqual({ status: 500, json: { error: 'sing: the job sing: Song (s1) failed: The singing model is not running' } });
    expect(readLog(episodeDir).filter((e) => e.t === 'jobFailed')).toEqual([{ t: 'jobFailed', id: 's1', label: 'sing: Song' }]);
    expect((await tool(d, 'wait_for_jobs')).json).toMatchObject({ kind: 'done', summary: 'No job was running.' });
  });

  it('status projects the cut so far; past 1740 s every tool answer warns', async () => {
    const f = fakes();
    const { desk: d, episodeDir } = await open(f.deps);
    // 33 words: 10 s at 3.3 words a second, with nothing shown yet
    const words33 = Array.from({ length: 33 }, () => 'word').join(' ');
    const said = await tool(d, 'say', { text: words33 });
    expect(said.json.warning).toBeUndefined();
    expect((await call(d, 'GET', '/status')).json.projectedCutS).toBe(10);
    await d.close();
    desk = undefined;
    // a log already past the mark (a resumed session): 5,800 more words, about 1758 s more
    appendLog(episodeDir, { t: 'say', atMs: 1, id: 'line-2', text: Array.from({ length: 5800 }, () => 'word').join(' ') });
    const again = await open(fakes().deps, episodeDir);
    const status = (await call(again.desk, 'GET', '/status')).json;
    expect(status.projectedCutS).toBeGreaterThan(CUT_WARN_S);
    const r = await tool(again.desk, 'remove_track', { track: 'Bass' });
    expect(r.json.kind).toBe('done');
    expect(r.json.warning).toMatch(/about 1768 seconds.*at most 1800 seconds \(30 minutes\)/s);
    expect(lengthWarning(1740)).toBeNull();
    expect(lengthWarning(1741)).toMatch(/1741 seconds/);
  });

  it('status lists what the saved song changed since the last route step, kept for a resume', async () => {
    let saved: Saved = { projectId: 'p', song: clone(fixtureSong()), mix: null };
    const changed = clone(fixtureSong()) as any;
    changed.arrangement.bridge1.overrides.Synths.bars[0].notes['0'][0].note = 67;
    const f = fakes({ saved: () => saved });
    const { desk: d, episodeDir } = await open(f.deps, fresh(), ROUTE);
    expect((await call(d, 'GET', '/status')).json.offRoute).toEqual({ unknown: expect.stringMatching(/No step of the route is done yet/) });
    await tool(d, 'new_song', ROUTE.steps[0]!.args);
    expect((await call(d, 'GET', '/status')).json.offRoute).toEqual({ sinceStep: 0, differences: [] });
    saved = { ...saved, song: changed };
    const off = (await call(d, 'GET', '/status')).json.offRoute;
    expect(off.sinceStep).toBe(0);
    expect(off.differences.join('\n')).toMatch(/bridge1 \/ Synths \(part\)/);
    expect(existsSync(join(episodeDir, ROUTE_SNAPSHOT_FILE))).toBe(true);
    await d.close();
    desk = undefined;
    // a resume compares with the song kept beside the log
    const r1 = await open(fakes({ saved: () => saved }).deps, episodeDir, ROUTE);
    expect((await call(r1.desk, 'GET', '/status')).json.offRoute.differences.join('\n')).toMatch(/bridge1 \/ Synths \(part\)/);
    await r1.desk.close();
    desk = undefined;
    // without it: the saved song now, when nothing off the route came after the step; unknown when something did
    rmSync(join(episodeDir, ROUTE_SNAPSHOT_FILE));
    const r2 = await open(fakes({ saved: () => saved }).deps, episodeDir, ROUTE);
    expect((await call(r2.desk, 'GET', '/status')).json.offRoute).toEqual({ sinceStep: 0, differences: [] });
    await r2.desk.close();
    desk = undefined;
    rmSync(join(episodeDir, ROUTE_SNAPSHOT_FILE));
    appendLog(episodeDir, { t: 'route', tool: 'mute_track', step: null });
    const r3 = await open(fakes({ saved: () => saved }).deps, episodeDir, ROUTE);
    expect((await call(r3.desk, 'GET', '/status')).json.offRoute).toEqual({ unknown: expect.stringMatching(/route step 0 .*unknown since the resume/s) });
  });
  it('a done tool is never hidden behind a projection error; a clicking tool is refused while the log cannot be planned', async () => {
    // every click is logged at the same stretch: the second makes the log unplannable (a tool spanning two segments)
    const f = fakes({ saved: () => ({ projectId: 'p', song: clone(fixtureSong()), mix: null }), perform: async (name) => ({ kind: 'done', summary: `did ${name}`, startMs: 100, endMs: 200 }) });
    // (the second step is one that needs no listen after the first: save)
    const route: DeskRoute = { ...ROUTE, steps: [ROUTE.steps[0]!, ROUTE.steps[2]!] };
    const { desk: d, episodeDir } = await open(f.deps, fresh(), route);
    const first = await tool(d, 'new_song', ROUTE.steps[0]!.args);
    expect(first.json.projectionError).toBeUndefined();
    const second = await tool(d, 'save', {});
    expect(second.status).toBe(200);
    expect(second.json).toMatchObject({ kind: 'done', summary: 'did save', route: { onRoute: true, step: 1 }, projectionError: expect.stringMatching(/outcome above stands.*spans 2 recording segments/s) });
    // now nothing is clicked until the log can be planned; tools that only talk or read still answer
    const third = await tool(d, 'play', {});
    expect(third.json).toMatchObject({ kind: 'refused', error: expect.stringMatching(/play: nothing was clicked.*spans 2 recording segments/s) });
    expect(f.perform).toHaveBeenCalledTimes(2);
    expect(readLog(episodeDir).filter((e) => e.t === 'route')).toHaveLength(2);
  });

});
