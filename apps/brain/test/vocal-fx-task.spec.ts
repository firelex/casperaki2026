// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §5): the vocalFx task against a fake vocals
// service. The moments are chosen (the rules and a language model reading the lyrics), sent to the service's fx stage
// with the sung takes, and the patches it renders are stored as takes; the result goes in only while the takes it was
// made from are still the song's; the preview route plays a patch with and without its effect.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { VOCAL_FX_KIND, VOCAL_FX_MODE, vocalFxOf, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { TAKE_DELAY_MS } from '../src/sing/singTask.js';
import type { ServiceResult, VocalsClient } from '../src/sing/vocalsClient.js';
import { openSongsStore, type SongsStore, type TaskJobs, type TaskStep } from '../src/store.js';
import type { BackgroundTasks } from '../src/tasks/tasks.js';
import { chooseMoments, linesOf, melodyCandidates } from '../src/vocalFx/moments.js';
import { runVocalFx, VOCAL_FX_CHANGED, type VocalFxContext } from '../src/vocalFx/vocalFxTask.js';
import { fakeLyricModel } from './fakeLyricModel.js';
import { fakeVocalLevel } from './fakeVocalLevel.js';
import { startFakeVocalsService, toneWav, type FakeVocalsService } from './fakeVocalsService.js';

interface Harness { url: string; store: SongsStore; tasks: BackgroundTasks; stop: () => Promise<void> }
interface TaskJson { id: string; kind: string; songId: string; state: string; message?: string; steps: TaskStep[] }

let dir: string;
let svc: FakeVocalsService;
const brains: Harness[] = [];

/** The lyric writer of the tests, answering the vocal FX prompt with no cues (the melody's moments are used). */
function model(): ChatModel {
  const lyrics = fakeLyricModel();
  return {
    complete: (messages: readonly ChatMessage[], options: { readonly thinking: boolean }) =>
      messages.some((m) => m.content.includes('vocal effects')) ? Promise.resolve(JSON.stringify({ cues: [] })) : lyrics.complete(messages, options),
  };
}

async function boot(store: SongsStore): Promise<Harness> {
  const env = { VOCALS_SERVICE_URL: svc.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') } as NodeJS.ProcessEnv;
  const app = createApp(loadConfig(env), { store, lyricModel: model(), singPollMs: 5, vocalLevel: fakeVocalLevel() });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const h = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    store,
    tasks: (app.locals as { tasks: BackgroundTasks }).tasks,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  brains.push(h);
  return h;
}

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, unknown> };
};

/** A saved project whose song has a melody and written lyrics. */
async function songWithLyrics(h: Harness, seed: string): Promise<{ id: string; song: Song }> {
  const made = await send('POST', `${h.url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 110, seed });
  const edited = await send('POST', `${h.url}/api/tracks/edit`, { song: made.body.song, op: { kind: 'writeMelody' } });
  expect(edited.status).toBe(200);
  const task = (await send('POST', `${h.url}/api/tasks`, { kind: 'writeLyrics', songId: made.body.id, song: edited.body.song })).body.task as TaskJson;
  await h.tasks.idle();
  const applied = await send('POST', `${h.url}/api/tasks/${task.id}/apply`);
  expect(applied.status).toBe(200);
  const id = applied.body.songId as string;
  return { id, song: (await send('GET', `${h.url}/api/songs/${id}`)).body.song as Song };
}

/** A saved project whose song is sung (every sung section has its lead take). */
async function sungSong(h: Harness, seed = 'vocal-fx'): Promise<{ id: string; song: Song }> {
  const { id, song } = await songWithLyrics(h, seed);
  const r = await send('POST', `${h.url}/api/tasks`, { kind: 'sing', songId: id, song, singerId: 'yue2_female_dry2' });
  expect(r.status).toBe(201);
  await h.tasks.idle();
  const applied = await send('POST', `${h.url}/api/tasks/${(r.body.task as TaskJson).id}/apply`);
  expect(applied.status).toBe(200);
  const sid = applied.body.songId as string;
  return { id: sid, song: (await send('GET', `${h.url}/api/songs/${sid}`)).body.song as Song };
}

type Moment = { id: string; effect: string; words: string; word_start_s: number; word_end_s: number; notes: [number, number, number][] };
type Section = { segment: string; audio: string; moments: Moment[] };

/** An in-process vocals service: the fx stage renders the first two moments (a tone each, and a preview for an add
 *  effect) and drops the others for having no clear start. */
function fakeClient() {
  const submitted: Record<string, unknown>[] = [];
  const add = new Set(['delay_throw', 'reverse_swell']);
  const fxJson = () => {
    const sections = submitted[0]!['sections'] as Section[];
    const all = sections.flatMap((s) => s.moments.map((m) => ({ s, m })));
    return {
      patches: all.slice(0, 2).map(({ s, m }) => ({
        id: m.id,
        segment: s.segment,
        file: `${m.id}.wav`,
        ...(add.has(m.effect) ? { preview_file: `${m.id}_preview.wav` } : {}),
        start_s: m.word_start_s - 0.03,
        end_s: m.word_end_s,
      })),
      dropped: all.slice(2).map(({ m }) => ({ id: m.id, why: 'no clear start of the word in the audio' })),
    };
  };
  const client = {
    submit: async (p: Record<string, unknown>) => {
      submitted.push(p);
      return 'job-1';
    },
    result: async (): Promise<ServiceResult> => {
      const { patches } = fxJson();
      const files = patches.flatMap((p) => [p.file, ...('preview_file' in p ? [p.preview_file as string] : [])]);
      return {
        state: 'done',
        error: null,
        steps: [{ id: 'fx:render', label: 'Render the effects', state: 'done', started: 1_700_000_000, finished: 1_700_000_001, text: '2 effects', numbers: {}, files }],
      } as ServiceResult;
    },
    file: async (_job: string, name?: string) => (name === undefined ? Buffer.from(JSON.stringify(fxJson())) : toneWav(0.4)),
    cancel: async () => true,
  };
  return { client: client as unknown as VocalsClient, submitted, fxJson };
}

/** A language model that fails the test when it is asked anything. */
const noModel: ChatModel = { complete: () => Promise.reject(new Error('the language model was asked again')) };

describe('the vocalFx task', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vocal-fx-task-'));
    svc = await startFakeVocalsService();
  });
  afterEach(async () => {
    for (const b of brains.splice(0)) await b.stop();
    await svc.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const ctxOf = (song: Song, client: VocalsClient, over: Partial<VocalFxContext> = {}) => {
    let steps: TaskStep[] = [];
    let jobs: TaskJobs | null = null;
    const ctx: VocalFxContext = {
      input: song,
      model: model(),
      title: 'Night Call',
      client,
      takesDir: join(dir, 'takes'),
      filesDir: join(dir, 'files', 'fx-task'),
      ffmpegBin: 'ffmpeg',
      pollMs: 1,
      signal: new AbortController().signal,
      jobs: null,
      setJobs: (j) => (jobs = j),
      setSteps: (s) => (steps = s),
      now: () => '2026-11-29T00:00:00.000Z',
      ...over,
    };
    return { ctx, steps: () => steps, jobs: () => jobs };
  };

  it('renders the chosen moments, stores two patches as takes and names the dropped ones', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const { client, submitted, fxJson } = fakeClient();
    const run = ctxOf(song, client);
    const result = await runVocalFx(run.ctx);

    // The request: the fx stage, the tempo, one section per take with moments, each take decoded to stereo 44.1 kHz.
    expect(submitted).toHaveLength(1);
    const p = submitted[0]!;
    expect(p['stage']).toBe('fx');
    expect(p['bpm']).toBe(song.bpm);
    const sections = p['sections'] as Section[];
    expect(sections.length).toBeGreaterThan(0);
    for (const s of sections) {
      const wav = Buffer.from(s.audio, 'base64');
      expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
      expect(wav.readUInt16LE(22)).toBe(2);
      expect(wav.readUInt32LE(24)).toBe(44100);
      for (const m of s.moments) expect(m.id).toMatch(/^[A-Za-z0-9_.:-]+$/u);
    }
    // The times: beats from the section start in seconds, plus the take's delay.
    const lines = linesOf(song);
    const { chosen } = chooseMoments(melodyCandidates(song, lines), lines, song.bpm);
    const first = chosen[0]!;
    const line = lines.find((l) => l.segment === first.segment && l.index === first.line)!;
    const m0 = sections.find((s) => s.segment === first.segment)!.moments[0]!;
    const note0 = line.notes[first.firstNote]!;
    const noteN = line.notes[first.lastNote]!;
    expect(m0.word_start_s).toBeCloseTo((note0.start * 60) / song.bpm + TAKE_DELAY_MS / 1000, 9);
    expect(m0.word_end_s).toBeCloseTo(((noteN.start + noteN.duration) * 60) / song.bpm + TAKE_DELAY_MS / 1000, 9);
    expect(m0.notes[0]).toEqual([m0.word_start_s, ((note0.start + note0.duration) * 60) / song.bpm + TAKE_DELAY_MS / 1000, note0.midi]);

    // The result: two patches, stored as takes, with the service's times; the rest dropped and named.
    expect(result.patches).toHaveLength(2);
    const fx = fxJson();
    for (const [i, patch] of result.patches.entries()) {
      expect(existsSync(join(dir, 'takes', `${patch.sha256}.ogg`))).toBe(true);
      expect(patch.fx.startSec).toBe(fx.patches[i]!.start_s);
      expect(patch.fx.endSec).toBe(fx.patches[i]!.end_s);
      expect(patch.fx.mode).toBe(VOCAL_FX_MODE[patch.fx.effect]);
      if (patch.fx.mode === 'add') expect(existsSync(join(dir, 'takes', `${patch.fx.previewSha256!}.ogg`))).toBe(true);
      else expect(patch.fx.previewSha256).toBeUndefined();
      const take = song.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === patch.segment && a.attachedTo.instrument === 'Vocal')!;
      expect(patch.takeSha256).toBe(take.output.sha256);
    }
    expect(result.patches.map((x) => x.on)).toEqual(chosen.slice(0, 2).map((c) => c.on));
    const lost = result.dropped.filter((d) => d.why === 'no clear start of the word in the audio');
    expect(lost).toHaveLength(fx.dropped.length);

    // The steps: choosing (naming what was dropped), the service's, storing.
    expect(run.steps().map((s) => [s.id, s.state])).toEqual([
      ['moments', 'done'],
      ['fx:render', 'done'],
      ['store', 'done'],
    ]);
    for (const d of result.dropped) expect(run.steps()[0]!.text).toContain(d.why);
    expect(run.jobs()).toEqual({ fx: 'job-1' });
    expect(existsSync(join(dir, 'files', 'fx-task', 'moments.json'))).toBe(true);
  });

  it('resumes a running job after a restart (jobs.fx): the moments are read back, not chosen again', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const { client } = fakeClient();
    const first = await runVocalFx(ctxOf(song, client).ctx);
    const resumedClient = { ...(client as unknown as Record<string, unknown>), submit: () => Promise.reject(new Error('submitted again')) } as unknown as VocalsClient;
    const again = await runVocalFx(ctxOf(song, resumedClient, { jobs: { fx: 'job-1' }, model: noModel }).ctx);
    // The same moments and patches (an Ogg encode differs in its stream serial number, so the files' hashes differ).
    const shaless = (r: typeof first) => ({ ...r, patches: r.patches.map(({ sha256: _s, fx: { previewSha256: _p, ...fx }, ...p }) => ({ ...p, fx })) });
    expect(shaless(again)).toEqual(shaless(first));
    for (const p of again.patches) expect(existsSync(join(dir, 'takes', `${p.sha256}.ogg`))).toBe(true);
  });

  it('a resumed task without its moments.json fails naming the file', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    await expect(runVocalFx(ctxOf(song, fakeClient().client, { jobs: { fx: 'job-1' }, model: noModel }).ctx)).rejects.toThrow(/moments\.json/u);
  });

  it('start fails without a sung take', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await songWithLyrics(h, 'vocal-fx-unsung');
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'no_takes', message: 'Sing the lead vocal first: Add vocal FX needs a sung take' });
  });

  it('applies the patches as vocal-fx artifacts and plays them with and without the effect', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const task = (r.body.task as TaskJson).id;
    const done = ((await send('GET', `${h.url}/api/tasks`)).body.tasks as TaskJson[]).find((t) => t.id === task)!;
    expect([done.state, done.message]).toEqual(['ready', undefined]);
    expect(svc.jobs.at(-1)!.stage).toBe('fx');
    const applied = await send('POST', `${h.url}/api/tasks/${task}/apply`);
    expect(applied.status).toBe(200);
    const sid = applied.body.songId as string;
    const saved = (await send('GET', `${h.url}/api/songs/${sid}`)).body.song as Song;
    const fx = vocalFxOf(saved);
    expect(fx.length).toBeGreaterThan(0);
    expect(fx.every((a) => a.kind === VOCAL_FX_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal')).toBe(true);

    const add = fx.find((a) => a.vocalFx!.mode === 'add');
    const replace = fx.find((a) => a.vocalFx!.mode === 'replace');
    for (const a of [add, replace]) {
      if (!a) continue;
      for (const which of ['with', 'without']) {
        const res = await fetch(`${h.url}/api/songs/${sid}/vocal-fx/${encodeURIComponent(a.id)}/${which}`);
        expect([a.vocalFx!.effect, which, res.status, res.headers.get('content-type')]).toEqual([a.vocalFx!.effect, which, 200, 'audio/mpeg']);
        expect(Buffer.from(await res.arrayBuffer()).length).toBeGreaterThan(0);
      }
    }
    expect(add ?? replace).toBeDefined();
    const unknown = await fetch(`${h.url}/api/songs/${sid}/vocal-fx/${encodeURIComponent('vocal-fx:nowhere:hardTune:00000000')}/with`);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { message: string }).message).toMatch(/vocal-fx:nowhere:hardTune:00000000/u);
    // a song the owner has no project for
    const other = await fetch(`${h.url}/api/songs/nosuchsong/vocal-fx/${encodeURIComponent(fx[0]!.id)}/with`);
    expect(other.status).toBe(404);
  });

  it('apply fails when the take was re-sung', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    expect(r.status).toBe(201);
    await h.tasks.idle();
    // Every lead take sung again: new audio.
    const resung: Song = {
      ...song,
      aiArtifacts: song.aiArtifacts.map((a, i) => {
        if (a.kind !== 'soulx-vocal' || a.attachedTo.scope !== 'segment' || a.attachedTo.instrument !== 'Vocal') return a;
        const sha = i.toString(16).padStart(64, '7');
        return { ...a, output: { ...a.output, uri: `vocal-take:${sha}.ogg`, sha256: sha } };
      }),
    };
    const put = await send('PUT', `${h.url}/api/songs/${id}`, { song: resung });
    expect(put.status).toBeLessThan(300);
    const applied = await send('POST', `${h.url}/api/tasks/${(r.body.task as TaskJson).id}/apply`);
    expect(applied.status).toBe(409);
    expect(applied.body).toEqual({ error: 'song_changed', message: VOCAL_FX_CHANGED });
    expect(VOCAL_FX_CHANGED).toBe('The vocal was sung again while effects were added: run Add vocal FX again');
  });
});
