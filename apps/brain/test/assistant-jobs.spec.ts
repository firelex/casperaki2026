// The assistant starts the app's jobs (docs/superpowers/specs/2026-12-06-assistant-starts-jobs-design.md): the task
// manager checks a job without starting it (check) and starts it through one path (startJob); the job tools check
// with it and hand the page a startJob action; list_jobs / cancel_job see only this song's jobs.

import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { adlibsOf, type Song } from '@casperaki/song-schema';

import type { AssistantLlm, ChatMessage, ModelTurn } from '../src/assistant/llm.js';
import type { JobsContext } from '../src/assistant/jobTools.js';
import { runTool, ToolError, type ToolContext, type ToolResult } from '../src/assistant/tools.js';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { singersOf } from '../src/routes/singers.js';
import { DEV_OWNER_ID } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { TaskError, type BackgroundTasks } from '../src/tasks/tasks.js';
import { fakeLyricModel } from './fakeLyricModel.js';
import { startFakeVocalsService, type FakeVocalsService } from './fakeVocalsService.js';

interface Harness { url: string; store: SongsStore; tasks: BackgroundTasks; singersDir: string; stop: () => Promise<void> }

class FakeLlm implements AssistantLlm {
  round = 0;
  constructor(private readonly script: (messages: readonly ChatMessage[], round: number) => ModelTurn) {}
  async turn(messages: readonly ChatMessage[]): Promise<ModelTurn> {
    return this.script(messages, this.round++);
  }
}
const call = (id: string, name: string, args: unknown) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });

let dir: string;
let svc: FakeVocalsService;
let h: Harness | undefined;

async function boot(llm?: AssistantLlm): Promise<Harness> {
  const env = { VOCALS_SERVICE_URL: svc.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') } as NodeJS.ProcessEnv;
  const config = loadConfig(env);
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(config, { store, lyricModel: fakeLyricModel(), singPollMs: 5, ...(llm ? { assistantLlm: llm } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    store,
    tasks: (app.locals as { tasks: BackgroundTasks }).tasks,
    singersDir: config.singersDir,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, unknown> };
};

async function newSong(seed: string): Promise<{ id: string; song: Song }> {
  const made = await send('POST', `${h!.url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 110, seed, title: 'Test Song' });
  expect(made.status).toBe(201);
  return { id: made.body.id as string, song: made.body.song as Song };
}

/** A saved song with a melody and lyrics (Write melody, then Write lyrics applied): Sing can start on it. */
async function songWithLyrics(seed: string): Promise<{ id: string; song: Song }> {
  const made = await newSong(seed);
  const edited = await send('POST', `${h!.url}/api/tracks/edit`, { song: made.song, op: { kind: 'writeMelody' } });
  expect(edited.status).toBe(200);
  const task = (await send('POST', `${h!.url}/api/tasks`, { kind: 'writeLyrics', songId: made.id, song: edited.body.song })).body.task as { id: string };
  await h!.tasks.idle();
  const applied = await send('POST', `${h!.url}/api/tasks/${task.id}/apply`);
  expect(applied.status).toBe(200);
  const id = applied.body.songId as string;
  return { id, song: (await send('GET', `${h!.url}/api/songs/${id}`)).body.song as Song };
}

function ctxFor(songId: string, song: Song): ToolContext {
  const jobs: JobsContext = { ownerId: DEV_OWNER_ID, songId, tasks: h!.tasks, store: h!.store, singers: () => singersOf(h!.singersDir, undefined, DEV_OWNER_ID), now: () => new Date() };
  return { song, title: 'Test Song', pro: false, jobs };
}
const run = async (name: string, args: unknown, ctx: ToolContext) => (await runTool(name, args, ctx)) as ToolResult;
const refusal = async (name: string, args: unknown, ctx: ToolContext): Promise<string> => {
  try {
    await runTool(name, args, ctx);
  } catch (err) {
    if (err instanceof ToolError) return err.message;
    throw err;
  }
  throw new Error(`${name} was not refused`);
};
const taskCount = () => h!.store.listTasks(DEV_OWNER_ID, '').length;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'assistant-jobs-'));
  svc = await startFakeVocalsService();
});
afterEach(async () => {
  await h?.stop();
  h = undefined;
  await svc.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe('the task manager checks a job without starting it', () => {
  it('throws the error its start would, and starts nothing', async () => {
    h = await boot();
    const { id, song } = await songWithLyrics('jobs-check');
    const before = taskCount();
    const codeOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (err) {
        if (err instanceof TaskError) return err.code;
        throw err;
      }
      return 'none';
    };
    expect(codeOf(() => h!.tasks.check(DEV_OWNER_ID, id, song, { kind: 'sing', singerId: 'nobody' }))).toBe('unknown_singer');
    expect(codeOf(() => h!.tasks.startJob(DEV_OWNER_ID, id, song, { kind: 'sing', singerId: 'nobody' }))).toBe('unknown_singer');
    expect(codeOf(() => h!.tasks.check(DEV_OWNER_ID, id, song, { kind: 'aceLayer', instrument: 'banjo' as 'guitar' }))).not.toBe('none');
    expect(codeOf(() => h!.tasks.check(DEV_OWNER_ID, id, song, { kind: 'sing', singerId: 'yue2_female_dry2' }))).toBe('none');
    expect(taskCount()).toBe(before);
  });

  it('startJob starts a checked job', async () => {
    h = await boot();
    const { id, song } = await newSong('jobs-start');
    const melody = (await send('POST', `${h.url}/api/tracks/edit`, { song, op: { kind: 'writeMelody' } })).body.song as Song;
    const row = h.tasks.startJob(DEV_OWNER_ID, id, melody, { kind: 'writeLyrics', types: ['chorus'] });
    expect(row.kind).toBe('writeLyrics');
    expect(row.state).toBe('running');
    await h.tasks.idle();
  });
});

describe('the job tools', () => {
  it('hand the page a checked job to start, and start nothing themselves', async () => {
    h = await boot();
    const { id, song } = await songWithLyrics('jobs-tools');
    const ctx = ctxFor(id, song);
    const chorus = song.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    const before = taskCount();
    const sung = await run('sing', { sections: [chorus], singerId: 'yue2_female_dry2' }, ctx);
    expect(sung.action).toEqual({ kind: 'startJob', label: 'Sing', job: { kind: 'sing', singerId: 'yue2_female_dry2', sections: [chorus] } });
    expect(sung.summary).toContain('background');
    const lyrics = await run('write_lyrics', { sectionKinds: ['verse'] }, ctx);
    expect(lyrics.action).toEqual({ kind: 'startJob', label: 'Write lyrics', job: { kind: 'writeLyrics', types: ['verse'] } });
    expect(taskCount()).toBe(before);
  });

  it('add_adlibs writes the ad-libs into the song and hands the page Sing ad-libs to start', async () => {
    h = await boot();
    const { id, song } = await songWithLyrics('jobs-adlibs');
    const ctx = ctxFor(id, song);
    const choruses = song.songStructure.map((s) => s.name).filter((n) => n.startsWith('chorus'));
    const before = taskCount();
    const r = await run('add_adlibs', { lines: ['oh yeah', 'hey'], sections: choruses, singerId: 'yue2_female_dry2' }, ctx);
    expect(adlibsOf(r.song!)).toEqual({ lines: ['oh yeah', 'hey'], sections: choruses, singerId: 'yue2_female_dry2', take: 1 });
    expect(r.action).toEqual({ kind: 'startJob', label: 'Sing ad-libs', job: { kind: 'adlibs' } });
    expect(taskCount()).toBe(before);
    expect(await refusal('add_adlibs', { lines: ['oh yeah'], sections: choruses, singerId: 'katy' }, ctxFor(id, song))).toContain('no singer "katy"');
    expect(await refusal('add_adlibs', { lines: ['oh zorblax'], sections: choruses, singerId: 'yue2_female_dry2' }, ctxFor(id, song))).toContain('zorblax');
  });

  it('refuse what the buttons would refuse, saying why', async () => {
    h = await boot();
    const { id, song } = await newSong('jobs-refuse');
    const ctx = ctxFor(id, song);
    const chorus = song.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    expect(await refusal('sing', { sections: ['chorus9'], singerId: 'yue2_female_dry2' }, ctx)).toContain('no section "chorus9"');
    const noSinger = await refusal('sing', { sections: [chorus], singerId: 'katy' }, ctx);
    expect(noSinger).toContain('no singer "katy"');
    expect(noSinger).toContain('yue2_female_dry2');
    expect(await refusal('write_lyrics', {}, ctx)).toContain('Write a melody first');
    expect(await refusal('rap', { style: 'fast flow', sections: [chorus] }, ctx)).toContain('write rap lyrics first');
    expect(await refusal('add_ai_track', { instrument: 'guitar', hears: 'song', startBar: 4 }, ctx)).toContain('both startBar and endBar');
    expect(await refusal('add_ai_track', { instrument: 'guitar', hears: 'song' }, ctx)).toContain('AI tracks are not set up');
    expect(await refusal('sing', { sections: [chorus], singerId: 'yue2_female_dry2' }, { ...ctx, jobs: undefined })).toContain('use the buttons');
  });

  it('list and cancel only the jobs of this song', async () => {
    h = await boot();
    const a = await newSong('jobs-list-a');
    const b = await newSong('jobs-list-b');
    const melody = (await send('POST', `${h.url}/api/tracks/edit`, { song: b.song, op: { kind: 'writeMelody' } })).body.song as Song;
    const other = h.tasks.startJob(DEV_OWNER_ID, b.id, melody, { kind: 'writeLyrics' });
    const ctx = ctxFor(a.id, a.song);
    expect((await run('list_jobs', {}, ctx)).summary).toBe('No jobs on this song in the last day.');
    expect(await refusal('cancel_job', { jobId: other.id }, ctx)).toContain('no job');
    expect((await run('list_jobs', {}, ctxFor(b.id, melody))).summary).toContain(`Write lyrics [${other.id}]`);
    await h.tasks.idle();
  });

  it('come back through the chat route as a page action', async () => {
    const llm = new FakeLlm((_m, round) =>
      round === 0 ? { content: '', toolCalls: [call('c1', 'list_singers', {})] } : { content: 'Here they are.', toolCalls: [] },
    );
    h = await boot(llm);
    const { id, song } = await newSong('jobs-route');
    const res = await fetch(`${h.url}/api/assistant/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'who can sing?', history: [], songId: id, song, title: 't', pro: false }),
    });
    const events = (await res.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as Record<string, unknown>);
    const result = events.find((e) => e.type === 'tool_result') as { result: { summary: string } } | undefined;
    expect(result?.result.summary).toContain('[yue2_female_dry2]');
  });
});
