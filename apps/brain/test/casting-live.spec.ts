// Real-time casting 1, Task 3 (docs/superpowers/plans/2026-12-05-realtime-casting-1-live-player.md): the brain stages a
// casting's files once for the live player (the engine's planCastingVideo, injected here) and serves them with a
// manifest.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';

import { orchestrate } from '@casperaki/arrangement';
import type { CastingRenderRequest, VideoPlan } from '@casperaki/video';
import { canonicalStringifySong } from '@casperaki/song-schema';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UserAvatars } from '../src/avatars/userAvatars.js';
import { LIVE_CROWD_PEOPLE, liveCastingKey } from '../src/casting/live.js';
import { performanceLevels } from '../src/casting/video.js';
import { layOut, layOutPendingStage, layOutStage, type CastingTimeline, type PendingStageTimeline } from '../src/casting/timeline.js';
import { lineVoices } from '../src/casting/voices.js';
import { storedCastingScript, type CastingScript, type ScriptLine } from '../src/casting/writer.js';
import { EventHub } from '../src/events.js';
import { createCastingRouter } from '../src/routes/casting.js';
import { wavLevels } from '../src/routes/renders.js';
import { hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { BackgroundTasks, TaskError } from '../src/tasks/tasks.js';
import { songTiming } from '../src/video/videoInput.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const songId = 'abcdef0123456789';
const line = (speaker: string, text: string, gesture = 'nod') => ({ speaker, text, delivery: 'calm', gesture }) as ScriptLine;
/** A script stored before the director (three fixed scenes, no plan): read as the default plan. */
const stored = {
  outcome: 'threeOne',
  votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' },
  backstage: [line('narrator', 'This is Kesha.', 'none')],
  banter: [line('bob', 'Come on in!'), line('singer', 'Hi, I am Kesha.', 'shrug')],
  verdicts: [line('bob', 'No from me.', 'shakeHead'), line('nicky', 'Yes!', 'clap'), line('love', 'Yes.'), line('ice', 'Yes.', 'point')],
};
const script: CastingScript = storedCastingScript(stored);
const recipe = { pack: 'drophunter', parts: { body: '0' }, textures: {}, colors: {} };

describe('the live casting', () => {
  let plans: number;
  let planned: Omit<CastingRenderRequest, 'outPath'>[];
  let optimized: string[];
  /** What the fake engine stages, by orientation. */
  let stageFiles: (orientation: string) => Record<string, string>;
  let staged: string[];
  let dir: string;
  let store: SongsStore;
  let avatars: UserAvatars;
  let tasks: BackgroundTasks;
  let requests: CastingRenderRequest[];
  let render: (r: CastingRenderRequest) => Promise<string>;
  let timeline: CastingTimeline;
  const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-video' });
  const canonical = canonicalStringifySong(song, 2);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'casting-video-'));
    store = openSongsStore({ path: ':memory:' });
    store.put({ id: songId, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
    store.upsertProject({ ownerId: 'me', songId, title: 'Electric Daydream', createdAt: 't', updatedAt: 't' });
    avatars = new UserAvatars(join(dir, 'singers'));
    mkdirSync(join(dir, 'judges'));
    for (const id of ['ice', 'nicky', 'love', 'bob']) writeFileSync(join(dir, 'judges', `${id}.vrm`), 'vrm');
    requests = [];
    plans = 0;
    planned = [];
    optimized = [];
    stageFiles = () => ({ 'judges/ice.vrm': 'ice bytes' });
    staged = [];
    render = async (r) => {
      requests.push(r);
      writeFileSync(r.outPath, 'mp4 bytes');
      return r.outPath;
    };
    tasks = new BackgroundTasks({
      store,
      events: new EventHub(),
      hash: hashCanonical,
      clock: () => new Date().toISOString(),
      castingVideo: {
        filesDir: join(dir, 'files'),
        avatars,
        packsDir: join(dir, 'packs'),
        clipsDir: join(dir, 'clips'),
        assetsDir: join(dir, 'assets'),
        judgesVrmDir: join(dir, 'judges'),
        danceClipsDir: join(dir, 'dances'),
        vocalTakesDir: join(dir, 'takes'),
        ffmpegBin: 'ffmpeg',
        renderCastingVideo: (r) => render(r),
        planCastingVideo: async (r) => {
          plans++;
          planned.push(r);
          return {
            name: 'renderCastingVideo',
            id: r.orientation === 'portrait' ? 'CastingVideoPortrait' : 'CastingVideo',
            audioPath: r.input.audio.path,
            props: (audio: string) => ({ input: { ...r.input, audio: { ...r.input.audio, path: audio } }, crowd: Array.from({ length: 15 }, (_, i) => ({ pack: 'p', parts: { body: String(i) } })) }),
            stage: async (publicDir: string) => {
              staged.push(publicDir);
              for (const [path, bytes] of Object.entries(stageFiles(r.orientation))) {
                mkdirSync(dirname(join(publicDir, path)), { recursive: true });
                writeFileSync(join(publicDir, path), bytes);
              }
            },
          } as unknown as VideoPlan;
        },
        stageLiveFiles: (plan, dir) => plan.stage(dir),
        optimizeForBrowser: async (file) => void optimized.push(file.split('/').slice(-2).join('/')),
      },
    });
    const spoken = new Map(lineVoices(script, { description: 'x', seed: 1, referenceText: 'x' }, '/voices').map((r) => [r.id, { seconds: 2, levels: [0.1, 0.4, 0.2] }]));
    const sections = songTiming(song).sections;
    timeline = layOut({ script, spoken, sections, rapped: [], exportSeconds: sections.at(-1)!.endSeconds, entranceSeconds: 6, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'script-1' });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A finished script (for the avatar) and soundtrack (its timeline, its WAV: a tone growing louder). */
  const soundtrack = (avatarId: string, made: { script: unknown; timeline: CastingTimeline; options: object } = { script: stored, timeline, options: { singerVoice: { description: 'x', seed: 1, referenceText: 'x' } } }) => {
    store.insertTask({ id: 'script-1', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't', options: { avatarId, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia' } });
    store.setTaskState('script-1', { state: 'done', result: made.script, message: null, finishedAt: 't1' });
    store.insertTask({ id: 'sound-1', ownerId: 'me', songId, kind: 'castingSoundtrack', input: canonical, startedAt: 't', options: { scriptTaskId: 'script-1', ...made.options } });
    store.setTaskState('sound-1', { state: 'done', result: { ...made.timeline, music: { applause: 'a.wav' } }, message: null, finishedAt: 't2' });
    const out = join(dir, 'files', 'sound-1', 'soundtrack');
    mkdirSync(out, { recursive: true });
    const seconds = Math.ceil(made.timeline.durationSeconds) + 1;
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=sin(440*2*PI*t)*t/${seconds}:s=22050:d=${seconds}`, '-c:a', 'pcm_s16le', join(out, 'casting.wav')]);
    return join(out, 'casting.wav');
  };

  /** A casting submitted since the performance is made at submit: its script still being written, its performance
   *  made (a judges-pending timeline, the performance piece, the hold piece and the two end to end). */
  const L = (speaker: string, text: string, vote?: string) => ({ speaker, text, delivery: 'dry', gesture: 'nod', ...(vote ? { vote } : {}) });
  const stageScript = {
    format: 'stage',
    outcome: 'threeOne',
    votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' },
    lines: [L('love', 'Lovely.'), L('ice', 'Votes please.'), L('nicky', 'Yes.', 'yes'), L('love', 'Yes.', 'yes'), L('bob', 'No.', 'no'), L('ice', 'Yes.', 'yes')],
  };
  const tone = (path: string, seconds: number) => {
    mkdirSync(dirname(path), { recursive: true });
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=sin(440*2*PI*t)*0.5:s=48000:d=${seconds}`, '-c:a', 'pcm_s16le', path]);
  };
  const performed = (avatarId: string, state: 'running' | 'done' | 'failed' = 'done'): PendingStageTimeline => {
    const sections = songTiming(song).sections;
    const pending = layOutPendingStage({ sections, rapped: [], exportSeconds: sections.at(-1)!.endSeconds, binSeconds: 0.05, scriptTaskId: 'script-2' });
    store.insertTask({ id: 'script-2', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't3', options: { avatarId, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia', thenSoundtrack: true, rapperId: null, performanceTaskId: 'perf-1' } });
    store.insertTask({ id: 'perf-1', ownerId: 'me', songId, kind: 'castingPerformance', input: canonical, startedAt: 't3', options: { scriptTaskId: 'script-2' } });
    if (state === 'failed') store.setTaskState('perf-1', { state: 'failed', result: null, message: 'the renderer is down', finishedAt: 't4' });
    if (state !== 'done') return pending;
    const perfEnd = pending.segments[0]!.endSeconds;
    const out = join(dir, 'files', 'perf-1', 'performance');
    tone(join(out, 'performance-piece.wav'), perfEnd);
    tone(join(out, 'hold-piece.wav'), 34);
    tone(join(out, 'performance-and-hold.wav'), perfEnd + 34);
    store.setTaskState('perf-1', { state: 'done', result: { ...pending, music: { applause: 'a.wav', verdictBed: 'b.wav' } }, message: null, finishedAt: 't4' });
    return pending;
  };

  /** The judges' part of that casting: its soundtrack task (running, done with the final timeline and the judges' MP3, or
   *  failed). */
  const judgesPart = (state: 'running' | 'done' | 'failed') => {
    if (!store.getTask('me', 'sound-2')) store.insertTask({ id: 'sound-2', ownerId: 'me', songId, kind: 'castingSoundtrack', input: canonical, startedAt: 't5', options: { scriptTaskId: 'script-2', performanceTaskId: 'perf-1' } });
    if (state === 'failed') store.setTaskState('sound-2', { state: 'failed', result: null, message: 'casting soundtrack: the speech service fell over', finishedAt: 't6' });
    if (state !== 'done') return undefined;
    store.setTaskState('script-2', { state: 'done', result: stageScript, message: null, finishedAt: 't5' });
    const sections = songTiming(song).sections;
    const spoken = new Map(lineVoices(storedCastingScript(stageScript), null, '/voices').map((r) => [r.id, { seconds: 2, levels: [0.1, 0.4, 0.2] }]));
    const final = layOutStage({ script: stageScript as never, spoken, sections, rapped: [], exportSeconds: sections.at(-1)!.endSeconds, binSeconds: 0.05, scriptTaskId: 'script-2' });
    const out = join(dir, 'files', 'sound-2', 'soundtrack');
    tone(join(out, 'judges-piece.wav'), final.durationSeconds - final.segments[0]!.endSeconds);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(out, 'judges-piece.wav'), '-codec:a', 'libmp3lame', join(out, 'judges-piece.mp3')]);
    tone(join(out, 'judges-late.wav'), final.durationSeconds - final.lines[0]!.startSeconds);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(out, 'judges-late.wav'), '-codec:a', 'libmp3lame', join(out, 'judges-late.mp3')]);
    tone(join(out, 'casting.wav'), final.durationSeconds);
    store.setTaskState('sound-2', { state: 'done', result: { ...final, music: { applause: 'a.wav', finalApplause: 'c.wav', verdictBed: 'b.wav' } }, message: null, finishedAt: 't6' });
    return final;
  };

  const choice = { orientation: 'landscape', dancerIds: [], rapperId: null };

  it('the performance manifest is served before the script is written', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    const pending = performed(mia.id);
    stageFiles = () => ({ 'judges/ice.vrm': 'ice', 'judges/nicky.vrm': 'nicky', 'judges/love.vrm': 'love', 'judges/bob.vrm': 'bob' });
    const m = await tasks.liveCasting('me', songId, choice);
    if ('state' in m) throw new Error('expected the manifest');
    const perfEnd = pending.segments[0]!.endSeconds;
    expect(m).toMatchObject({
      audioUrl: `${m.filesBase}performance.mp3`,
      holdUrl: `${m.filesBase}hold.mp3`,
      holdLoopFromSeconds: 6.5,
    });
    expect(m.durationSeconds).toBeCloseTo(perfEnd + 34, 3);
    // The scene is the pending one, its sound the performance piece; the engine took the performance and the hold end to
    // end as the timeline's audio (as long as the pending timeline).
    const input = planned[0]!.input;
    expect(input.timeline).toMatchObject({ format: 'stage', judgesPending: true, lines: [] });
    expect(input.audio.path).toBe(join(dir, 'files', 'perf-1', 'performance', 'performance-and-hold.wav'));
    expect(input.audio.durationSeconds).toBeCloseTo(perfEnd + 34, 1);
    // The waiting scene shows no verdict (a judged casting's votes are not decided yet): it is given none to show.
    expect(input).toMatchObject({ outcome: 'notThisTime', votes: { ice: 'no', nicky: 'no', love: 'no', bob: 'no' } });
    expect((m.props as { input: { audio: { path: string } } }).input.audio.path).toBe(m.audioUrl);
    // Every judge's person is staged now: the judges' part needs no new files.
    expect(input.judges.map((j) => j.id).sort()).toEqual(['bob', 'ice', 'love', 'nicky']);
    expect(optimized.sort()).toEqual(['judges/bob.vrm', 'judges/ice.vrm', 'judges/love.vrm', 'judges/nicky.vrm']);
    const served = tasks.liveCastingDir('me', m.key);
    for (const f of ['performance.mp3', 'hold.mp3']) expect(existsSync(join(served, 'public', f))).toBe(true);
    // The script is still being written: nothing of the judges' part exists yet.
    expect(store.getTask('me', 'script-2')!.state).toBe('running');
  });

  it('an old casting still gets one manifest', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const m = await tasks.liveCasting('me', songId, choice);
    if ('state' in m) throw new Error('expected the manifest');
    expect(m.audioUrl).toBe(`${m.filesBase}soundtrack.mp3`);
    expect(m).not.toHaveProperty('holdUrl');
    expect(m).not.toHaveProperty('holdLoopFromSeconds');
    expect(planned[0]!.input.timeline).not.toHaveProperty('judgesPending');
    expect(planned[0]!.input.audio.path).toBe(join(dir, 'files', 'sound-1', 'soundtrack', 'casting.wav'));
    // It has no judges' part of its own.
    let thrown: unknown;
    try {
      tasks.liveJudges('me', songId);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({ status: 404 });
  });

  it('stages a casting once and gives the manifest', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const m = await tasks.liveCasting('me', songId, choice);
    expect(m.key).toMatch(/^[0-9a-f]{16}$/);
    expect(m).toMatchObject({
      compositionId: 'CastingVideo',
      width: 1920,
      height: 1080,
      filesBase: `/api/songs/${songId}/casting/live/${m.key}/files/`,
      audioUrl: `/api/songs/${songId}/casting/live/${m.key}/files/soundtrack.mp3`,
    });
    expect(m.durationSeconds).toBeCloseTo(timeline.durationSeconds, 3);
    expect((m.props as { input: { audio: { path: string } } }).input.audio.path).toBe(m.audioUrl);
    expect(m.localFiles).toEqual([]);
    // Every staged file went through the browser's shrinking before it was shared.
    expect(optimized).toEqual(['judges/ice.vrm']);
    const again = await tasks.liveCasting('me', songId, choice);
    expect(again).toEqual(m);
    expect(plans).toBe(1);
    expect(staged).toHaveLength(1);
    // Another orientation is another staging.
    const portrait = await tasks.liveCasting('me', songId, { ...choice, orientation: 'portrait' });
    expect(portrait.key).not.toBe(m.key);
    expect(portrait).toMatchObject({ compositionId: 'CastingVideoPortrait', width: 1080, height: 1920 });
  });

  it('live manifest for a stage casting', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    const L = (speaker: string, text: string, vote?: string) => ({ speaker, text, delivery: 'dry', gesture: 'nod', ...(vote ? { vote } : {}) });
    const stage = {
      format: 'stage',
      outcome: 'threeOne',
      votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' },
      lines: [L('love', 'Lovely.'), L('ice', 'Votes please.'), L('nicky', 'Yes.', 'yes'), L('love', 'Yes.', 'yes'), L('bob', 'No.', 'no'), L('ice', 'Yes.', 'yes')],
    };
    const sections = songTiming(song).sections;
    const spoken = new Map(lineVoices(storedCastingScript(stage), null, '/voices').map((r) => [r.id, { seconds: 2, levels: [0.1, 0.4, 0.2] }]));
    const stageTimeline = layOutStage({ script: stage as never, spoken, sections, rapped: [], exportSeconds: sections.at(-1)!.endSeconds, binSeconds: 0.05, scriptTaskId: 'script-1' });
    soundtrack(mia.id, { script: stage, timeline: stageTimeline, options: {} });
    const m = await tasks.liveCasting('me', songId, choice);
    // The engine's own schema parsed the input (castingVideoInput), and the manifest carries the stage timeline.
    expect((m.props as { input: { timeline: { format: string; votesAt: object } } }).input.timeline.format).toBe('stage');
    expect(planned[0]!.input.timeline).toMatchObject({ format: 'stage' });
    expect(m.durationSeconds).toBeCloseTo(stageTimeline.durationSeconds, 3);
  });
  it('serves files that every casting has from one shared folder, and keeps a casting’s different files its own', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    stageFiles = (o) => ({
      'judges/ice.vrm': 'ice bytes',
      'people/singer.vrm': `singer seen ${o}`,
      'sets/chair/chair.gltf': 'gltf',
      'sets/chair/chair.bin': o === 'portrait' ? 'other bin' : 'bin',
    });
    const a = await tasks.liveCasting('me', songId, choice);
    const b = await tasks.liveCasting('me', songId, { ...choice, orientation: 'portrait' });
    expect(a.sharedBase).toBe(b.sharedBase);
    expect(a.sharedBase).toMatch(/^\/api\/live-files\/[0-9a-f]{16}\/$/);
    // The first casting put everything in the shared folder; the second shares what is the same.
    expect(a.localFiles).toEqual([]);
    // Its singer differs; its chair's bin differs, so the whole chair (its glTF refers to the bin by a relative
    // address) stays with the casting.
    expect([...b.localFiles].sort()).toEqual(['people/singer.vrm', 'sets/chair/chair.bin', 'sets/chair/chair.gltf']);
  });

  it('builds a smaller audience live (the other seats are copies) and answers again without measuring again', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const measured = vi.spyOn(tasks, 'castingVideoInputFor');
    const m = await tasks.liveCasting('me', songId, choice);
    expect((m.props as { crowd: unknown[] }).crowd).toHaveLength(LIVE_CROWD_PEOPLE);
    // The live player's audience is the baked cut-out sheet.
    expect(planned[0]!.crowdSprites).toBe(true);
    await tasks.liveCasting('me', songId, choice);
    expect(measured).toHaveBeenCalledTimes(1);
  });

  it('gives the soundtrack as an MP3 of the casting', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const m = await tasks.liveCasting('me', songId, choice);
    expect(m.audioUrl).toBe(`${m.filesBase}soundtrack.mp3`);
  });

  it('stages once when two players ask at the same time', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const [a, b] = await Promise.all([tasks.liveCasting('me', songId, choice), tasks.liveCasting('me', songId, choice)]);
    expect(a).toEqual(b);
    expect(plans).toBe(1);
  });

  it('keys the staging by the engine and by the people files, not only the input', () => {
    const input = { title: 'x' } as unknown as Parameters<typeof liveCastingKey>[0];
    const base = liveCastingKey(input, 'landscape', 'engine-a');
    expect(liveCastingKey(input, 'landscape', 'engine-a')).toBe(base);
    expect(liveCastingKey(input, 'landscape', 'engine-b')).not.toBe(base);
    expect(liveCastingKey(input, 'portrait', 'engine-a')).not.toBe(base);
  });

  it('re-stages when a judge’s VRM file is rebuilt at the same path', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const first = await tasks.liveCasting('me', songId, choice);
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(dir, 'judges', 'ice.vrm'), later, later);
    const second = await tasks.liveCasting('me', songId, choice);
    expect(second.key).not.toBe(first.key);
    expect(plans).toBe(2);
  });

  it('a video start with both orientation and quality wrong names the orientation first', () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    expect(() => tasks.startCastingVideo('me', songId, { orientation: 'sideways', quality: 'best', dancerIds: [], rapperId: null })).toThrow(/orientation/);
  });

  it("refuses with avatar_gone when the casting's avatar was deleted", async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    avatars.remove('me', mia.id);
    await expect(tasks.liveCasting('me', songId, choice)).rejects.toMatchObject({ status: 400, code: 'avatar_gone' });
  });

  describe('routes', () => {
    async function serve() {
      const app = express();
      app.use(express.json());
      app.use(createCastingRouter({ store, tasks, isAdminRequest: () => true, ownerOf: () => 'me' }));
      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
    }

    it('the manifest waits for the performance, and names its failure', async () => {
      const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
      performed(mia.id, 'running');
      const s = await serve();
      try {
        const live = `${s.url}/api/songs/${songId}/casting/live?orientation=landscape`;
        const preparing = await fetch(live);
        expect(preparing.status).toBe(202);
        expect(await preparing.json()).toEqual({ state: 'pending' });
        store.setTaskState('perf-1', { state: 'failed', result: null, message: 'the renderer is down', finishedAt: 't4' });
        const failed = await fetch(live);
        expect(failed.status).toBe(409);
        expect(((await failed.json()) as { message: string }).message).toBe('the renderer is down');
      } finally {
        await s.close();
      }
    });

    it('judges endpoint: pending, then ready with the final timeline and the judges MP3, then failed with the task’s error', async () => {
      const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
      performed(mia.id);
      const s = await serve();
      try {
        const judges = `${s.url}/api/songs/${songId}/casting/live/judges`;
        // The script is being written: no soundtrack yet.
        let res = await fetch(judges);
        expect(res.status).toBe(202);
        expect(await res.json()).toEqual({ state: 'pending' });
        judgesPart('running');
        res = await fetch(judges);
        expect(res.status).toBe(202);
        expect(await res.json()).toEqual({ state: 'pending' });
        const final = judgesPart('done')!;
        res = await fetch(judges);
        expect(res.status).toBe(200);
        const ready = (await res.json()) as { timeline: { format: string; lines: unknown[]; votesAt: object; durationSeconds: number; music?: unknown }; audioUrl: string; startSeconds: number; lateAudioUrl: string; lateStartSeconds: number; soundtrackUrl: string };
        expect(ready.startSeconds).toBeCloseTo(final.segments[0]!.endSeconds, 3);
        // The verdict the script was written with: the waiting scene had none to show.
        expect((ready as unknown as { verdict: unknown }).verdict).toEqual({ outcome: 'threeOne', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' } });
        expect(ready.timeline).toMatchObject({ format: 'stage', durationSeconds: final.durationSeconds, votesAt: final.votesAt });
        expect(ready.timeline.lines).toHaveLength(final.lines.length);
        expect(ready.timeline).not.toHaveProperty('music');
        expect(ready.audioUrl).toBe(`/api/songs/${songId}/casting/live/judges/sound-2/judges-piece.mp3`);
        const mp3 = await fetch(`${s.url}${ready.audioUrl}`);
        expect(mp3.status).toBe(200);
        expect((await mp3.arrayBuffer()).byteLength).toBeGreaterThan(1000);
        // The late piece, from the first line.
        expect(ready.lateStartSeconds).toBeCloseTo(final.lines[0]!.startSeconds, 3);
        expect(ready.lateAudioUrl).toBe(`/api/songs/${songId}/casting/live/judges/sound-2/judges-late.mp3`);
        const late = await fetch(`${s.url}${ready.lateAudioUrl}`);
        expect(late.status).toBe(200);
        expect((await late.arrayBuffer()).byteLength).toBeGreaterThan(1000);
        // The whole soundtrack, for the MP4 export.
        expect(ready.soundtrackUrl).toBe(`/api/songs/${songId}/casting/live/judges/sound-2/casting.wav`);
        const wav = await fetch(`${s.url}${ready.soundtrackUrl}`);
        expect(wav.status).toBe(200);
        expect((await wav.arrayBuffer()).byteLength).toBeGreaterThan(1000);
        // No other file of the task is served there.
        expect((await fetch(`${s.url}/api/songs/${songId}/casting/live/judges/sound-2/judges-piece.wav`)).status).toBe(404);
        // Another song's address does not reach this casting's file.
        expect((await fetch(`${s.url}/api/songs/0000000000000000/casting/live/judges/sound-2/judges-piece.mp3`)).status).toBe(404);
        store.setTaskState('sound-2', { state: 'running', result: null, message: null, finishedAt: null });
        judgesPart('failed');
        res = await fetch(judges);
        expect(res.status).toBe(409);
        expect(((await res.json()) as { message: string }).message).toBe('casting soundtrack: the speech service fell over');
      } finally {
        await s.close();
      }
    });

    it('list the songs that have a casting, in one request', async () => {
      const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
      const s = await serve();
      try {
        expect(await (await fetch(`${s.url}/api/castings`)).json()).toEqual({ castings: [] });
        soundtrack(mia.id);
        expect(await (await fetch(`${s.url}/api/castings`)).json()).toEqual({ castings: [{ songId, title: 'Electric Daydream' }] });
      } finally {
        await s.close();
      }
    });

    it('serve the manifest and the staged files, and nothing outside them', async () => {
      const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
      const s = await serve();
      try {
        const live = `${s.url}/api/songs/${songId}/casting/live`;
        expect((await fetch(`${live}?orientation=landscape`)).status).toBe(404);
        soundtrack(mia.id);
        const res = await fetch(`${live}?orientation=landscape`);
        expect(res.status).toBe(200);
        const m = (await res.json()) as { key: string; filesBase: string; sharedBase: string; audioUrl: string };
        const ice = await fetch(`${s.url}${m.sharedBase}judges/ice.vrm`);
        expect(ice.status).toBe(200);
        expect(ice.headers.get('cache-control')).toContain('immutable');
        expect(await ice.text()).toBe('ice bytes');
        expect((await fetch(`${s.url}${m.sharedBase}..%2F..%2Fetc%2Fpasswd`)).status).toBe(400);
        // A JSON file with a gzipped copy beside it is sent gzipped to a browser that takes gzip.
        const dirOfShared = tasks.liveSharedDir(m.sharedBase.split('/')[3]!);
        mkdirSync(join(dirOfShared, 'clips'), { recursive: true });
        writeFileSync(join(dirOfShared, 'clips', 'c.json'), '{"a":1}');
        writeFileSync(join(dirOfShared, 'clips', 'c.json.gz'), gzipSync('{"a":1}'));
        const clip = await fetch(`${s.url}${m.sharedBase}clips/c.json`, { headers: { 'accept-encoding': 'gzip' } });
        expect(clip.headers.get('content-encoding')).toBe('gzip');
        expect(clip.headers.get('content-type')).toContain('application/json');
        expect(await clip.json()).toEqual({ a: 1 });
        const mp3 = await fetch(`${s.url}${m.audioUrl}`);
        expect(mp3.status).toBe(200);
        expect((await mp3.arrayBuffer()).byteLength).toBeGreaterThan(1000);
        expect((await fetch(`${s.url}${m.filesBase}..%2F..%2Fetc%2Fpasswd`)).status).toBe(400);
        expect((await fetch(`${s.url}${m.filesBase}judges/nobody.vrm`)).status).toBe(404);
        expect((await fetch(`${s.url}${m.filesBase}judges/ice.vrm`)).status).toBe(404);
        expect((await fetch(`${s.url}/api/songs/${songId}/casting/live/0123456789abcdef/files/judges/ice.vrm`)).status).toBe(404);
        expect((await fetch(`${live}?orientation=sideways`)).status).toBe(400);
        avatars.remove('me', mia.id);
        const gone = await fetch(`${live}?orientation=landscape`);
        expect(gone.status).toBe(400);
        expect(((await gone.json()) as { error: string }).error).toBe('avatar_gone');
      } finally {
        await s.close();
      }
    });
  });
});
