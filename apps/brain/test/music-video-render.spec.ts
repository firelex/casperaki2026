// The musicVideoRender task (docs/superpowers/plans/2026-11-29-music-video-shot-list.md, Task 9): a span of bars of the
// song filmed from a written shot list, the singer found from the latest Sing, levels measured here, its own file.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong } from '@casperaki/song-schema';
import type { AvatarRenderRequest } from '@casperaki/video';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { UserAvatars } from '../src/avatars/userAvatars.js';
import { EventHub } from '../src/events.js';
import { musicVideoFacts } from '../src/musicVideo/facts.js';
import { createMusicVideoRouter } from '../src/routes/musicVideo.js';
import { hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { BackgroundTasks, TaskError } from '../src/tasks/tasks.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const recipe = { pack: 'drophunter', parts: { body: '0' }, textures: {}, colors: {} };
const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'music-video-3' });
const facts = musicVideoFacts(song, 'Casper Pop');
const chorus = facts.sections.find((s) => /^chorus/u.test(s.name))!;
const songId = 'abcdef0123456789';
const seconds = facts.sections.at(-1)!.toBar * 2;

let dir: string;
let store: SongsStore;
let avatars: UserAvatars;
let renders: AvatarRenderRequest[];
let tasks: BackgroundTasks;

/** A finished shot list: one shot a bar over every chorus, the singer and one dancer. */
function shotListTask(withRapper = false, withLove = false): string {
  const shots = facts.sections
    .filter((s) => /^chorus/u.test(s.name))
    .flatMap((s) =>
      Array.from({ length: s.bars }, (_, i) => ({
        from: { bar: s.fromBar + i, beat: 0 },
        to: { bar: s.fromBar + i + 1, beat: 0 },
        set: 'neonChorus',
        cast: withLove
          ? [{ who: 'singer', mark: 'front', action: 'laugh' }, { who: 'loveInterest', mark: 'besideRight', action: 'pickUp' }]
          : withRapper
          ? [{ who: 'rapper', mark: 'front', action: 'rap' }, { who: 'singer', mark: 'right', action: 'dance' }, { who: 'dancer1', mark: 'left', action: 'slowDance' }]
          : [{ who: 'singer', mark: 'front', action: 'sing' }, { who: 'dancer1', mark: 'left', action: 'dance' }],
        camera: 'auto',
      })),
    );
  const id = withLove ? 'list-love' : withRapper ? 'list-rap' : 'list-1';
  store.insertTask({ id, ownerId: 'me', songId, kind: 'musicVideoShotList', input: '', startedAt: 't', options: { dancers: 1, title: 'Casper Pop' } });
  store.setTaskState(id, { state: 'done', result: { treatment: { contact: 'Sam', sections: [] }, shotList: { shots }, dancers: 1 }, message: null, finishedAt: 't' });
  return id;
}
function sung(singerId: string) {
  store.insertTask({ id: `sing-${singerId}`, ownerId: 'me', songId, kind: 'sing', input: '', startedAt: 't', options: { singerId } });
  store.setTaskState(`sing-${singerId}`, { state: 'done', result: {}, message: null, finishedAt: 't' });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'music-video-render-'));
  store = openSongsStore({ path: ':memory:' });
  const canonical = canonicalStringifySong(song, 2);
  store.put({ id: songId, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
  store.upsertProject({ ownerId: 'me', songId, title: 'Casper Pop', createdAt: 't', updatedAt: 't' });
  avatars = new UserAvatars(dir);
  renders = [];
  const audio = join(dir, 'song.mp3');
  writeFileSync(audio, 'mp3');
  tasks = new BackgroundTasks({
    store,
    events: new EventHub(),
    hash: hashCanonical,
    clock: () => new Date().toISOString(),
    musicVideo: {
      chat: { complete: async () => '{}' },
      filesDir: dir,
      render: {
        avatars,
        packsDir: '/packs',
        danceClipsDir: '/clips',
        actingClipsDir: '/acting',
        vocalTakesDir: join(dir, 'takes'),
        ffmpegBin: 'ffmpeg',
        videosDir: join(dir, 'videos'),
        exportSong: async () => ({ path: audio, seconds }),
        masterLevels: (_id, bin) => Array.from({ length: Math.round(seconds / bin) }, () => 0.5),
        renderVideo: async (request) => {
          renders.push(request);
          writeFileSync(request.outPath, 'mp4');
        },
      },
    },
  });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const refused = (f: () => unknown, status: number, code: string, message?: RegExp) => {
  try {
    f();
  } catch (err) {
    expect(err).toBeInstanceOf(TaskError);
    expect((err as TaskError).status).toBe(status);
    expect((err as TaskError).code).toBe(code);
    if (message) expect((err as TaskError).message).toMatch(message);
    return;
  }
  throw new Error(`expected a ${status} ${code}`);
};
const span = { fromBar: chorus.fromBar, toBar: chorus.toBar };

describe('rendering a music video span', () => {
  it('needs the song sung, by one of the owner\'s avatars (Review Focus 1)', () => {
    const list = shotListTask();
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [dancer.id], quality: 'preview' }), 400, 'not_sung', /no sung lead take: Sing it first/);
    sung('cassie');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [dancer.id], quality: 'preview' }), 400, 'no_singer_avatar');
  });
  it('needs a finished shot list of this song, tiling the span, with every role bound (Review Focus 5)', () => {
    const list = shotListTask();
    sung('cassie');
    avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: 'nope', span, dancerIds: [dancer.id], quality: 'preview' }), 400, 'no_shot_list');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span: { fromBar: chorus.fromBar - 1, toBar: chorus.toBar }, dancerIds: [dancer.id], quality: 'preview' }), 400, 'invalid_span');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [], quality: 'preview' }), 400, 'invalid_span', /dancer1/);
  });
  it('renders the span with the shots, the roles and the levels into its own file', async () => {
    const list = shotListTask();
    sung('cassie');
    const cassie = avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    const task = tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [dancer.id], quality: 'preview' });
    await tasks.idle();
    const done = store.getTask('me', task.id)!;
    expect(done.message).toBeNull();
    expect(done.state).toBe('done');
    expect(renders).toHaveLength(1);
    const input = renders[0]!.input;
    expect(input.storyboard).toBeUndefined();
    expect(input.span).toEqual(span);
    expect(input.shots!.shots.every((s) => s.from.bar >= span.fromBar && s.to.bar <= span.toBar)).toBe(true);
    expect(input.roles).toEqual({ singer: cassie.id.replace(/[^a-zA-Z0-9]/gu, ''), dancer1: dancer.id.replace(/[^a-zA-Z0-9]/gu, '') });
    expect(input.avatars.find((a) => a.sings)!.name).toBe('Cassie');
    expect(input.voice.length).toBe(input.master.length);
    // The lead melody's note starts, in order (the camera sometimes cuts on every note of an evenly spaced run).
    expect(input.melody!.length).toBeGreaterThan(10);
    expect([...input.melody!].sort((x, y) => x - y)).toEqual(input.melody);
    expect(renders[0]!.outPath.endsWith(join('videos', songId, 'shots-landscape-preview.mp4.tmp.mp4'))).toBe(true);
    expect(existsSync(join(dir, 'videos', songId, 'shots-landscape-preview.mp4'))).toBe(true);
    expect(existsSync(join(dir, 'videos', songId, 'avatars-landscape-preview.mp4'))).toBe(false);
  });
});

describe('the routes', () => {
  it('start both tasks and answer 202 with the task', async () => {
    shotListTask();
    sung('cassie');
    avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    const app = express();
    app.use(express.json());
    app.use(createMusicVideoRouter({ store, tasks, ownerOf: () => 'me', isAdminRequest: () => true }));
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const list = await fetch(`${base}/api/songs/${songId}/music-video/shot-list`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dancers: 1 }) });
      expect(list.status).toBe(202);
      const render = await fetch(`${base}/api/songs/${songId}/music-video/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ shotListTaskId: 'list-1', span, dancerIds: [dancer.id], quality: 'preview' }),
      });
      expect(render.status).toBe(202);
      const bad = await fetch(`${base}/api/songs/${songId}/music-video/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shotListTaskId: 'list-1', span: { fromBar: 'x' }, dancerIds: [], quality: 'preview' }) });
      expect(bad.status).toBe(400);
      // The rapper is passed on (an avatar the owner does not have is refused by name).
      const rapper = await fetch(`${base}/api/songs/${songId}/music-video/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shotListTaskId: 'list-1', span, dancerIds: [dancer.id], rapperId: 'nobody', quality: 'preview' }) });
      expect(rapper.status).toBe(400);
      expect(((await rapper.json()) as { error: string }).error).toBe('invalid_rapper');
    } finally {
      server.close();
      await tasks.idle();
    }
  });
});

describe('a shot list written for an earlier version of the song (owner 2026-11-29: "only minor sound changes ... use the same shot list")', () => {
  it('films a newer version with the same sections and bars, and refuses one whose sections changed', () => {
    const list = shotListTask();
    sung('cassie');
    avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    // A newer version: only the tempo nudged (the sound), the same sections and bars.
    const newer = { ...song, bpm: song.bpm + 1 };
    const canonical = canonicalStringifySong(newer, 2);
    const newerId = 'fedcba9876543210';
    store.put({ id: newerId, song: newer, canonical, hash: hashCanonical(canonical), createdAt: 't' });
    store.upsertProject({ ownerId: 'me', songId: newerId, title: 'Casper Pop', createdAt: 't', updatedAt: 't' });
    store.insertTask({ id: 'sing-new', ownerId: 'me', songId: newerId, kind: 'sing', input: '', startedAt: 't', options: { singerId: 'cassie' } });
    store.setTaskState('sing-new', { state: 'done', result: {}, message: null, finishedAt: 't' });
    const task = tasks.startMusicVideoRender('me', newerId, { shotListTaskId: list, span, dancerIds: [dancer.id], quality: 'preview' });
    expect(task.kind).toBe('musicVideoRender');
    // A version whose sections changed: refused, naming why.
    const other = { ...song, songStructure: song.songStructure.slice(1) };
    const oc = canonicalStringifySong(other, 2);
    store.put({ id: 'aaaabbbbccccdddd', song: other, canonical: oc, hash: hashCanonical(oc), createdAt: 't' });
    store.upsertProject({ ownerId: 'me', songId: 'aaaabbbbccccdddd', title: 'Casper Pop', createdAt: 't', updatedAt: 't' });
    refused(() => tasks.startMusicVideoRender('me', 'aaaabbbbccccdddd', { shotListTaskId: list, span, dancerIds: [dancer.id], quality: 'preview' }), 400, 'no_shot_list', /sections/);
  });
});

describe('the rapper (owner 2026-11-29: the rap performed on the stage)', () => {
  it('needs a rapper when the span has him, and none when it does not', () => {
    const list = shotListTask(true);
    sung('cassie');
    avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    const jun = avatars.save('me', { style: 'anime', name: 'Jun', recipe, singerId: null }, PNG, 't');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [dancer.id], quality: 'preview' }), 400, 'invalid_span', /rapper/);
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [dancer.id], rapperId: dancer.id, quality: 'preview' }), 400, 'invalid_rapper');
    const plain = shotListTask();
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: plain, span, dancerIds: [dancer.id], rapperId: jun.id, quality: 'preview' }), 400, 'invalid_rapper');
  });
  it('films him rapping: his role, his avatar rapping, his own voice measured from the rap takes', async () => {
    const list = shotListTask(true);
    sung('cassie');
    avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const dancer = avatars.save('me', { style: 'anime', name: 'Kade', recipe, singerId: null }, PNG, 't');
    const jun = avatars.save('me', { style: 'anime', name: 'Jun', recipe, singerId: null }, PNG, 't');
    const task = tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [dancer.id], rapperId: jun.id, quality: 'preview' });
    await tasks.idle();
    expect(store.getTask('me', task.id)!.message).toBeNull();
    const input = renders[0]!.input;
    expect(input.roles!.rapper).toBe(jun.id.replace(/[^a-zA-Z0-9]/gu, ''));
    expect(input.avatars.find((a) => a.raps)!.name).toBe('Jun');
    expect(input.rapVoice!.length).toBe(input.master.length);
    expect(input.rap).toEqual([]);
    // She dances sultry, so she is dressed for it (the video only; her avatar stays as it is).
    expect(input.avatars.find((a) => a.name === 'Kade')!.recipe!.parts.legs).toBe('skirt');
    expect(avatars.get('me', dancer.id)!.recipe.parts.legs).toBeUndefined();
  });
});

describe('the love interest (2026-11-29 design: the memory scenes)', () => {
  it('needs the love interest bound when the span has him, and films him acting, with the acting clips', async () => {
    const list = shotListTask(false, true);
    sung('cassie');
    avatars.save('me', { style: 'anime', name: 'Cassie', recipe, singerId: 'cassie' }, PNG, 't');
    const jun = avatars.save('me', { style: 'anime', name: 'Jun', recipe, singerId: null }, PNG, 't');
    refused(() => tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [], quality: 'preview' }), 400, 'invalid_span', /loveInterest/);
    const task = tasks.startMusicVideoRender('me', songId, { shotListTaskId: list, span, dancerIds: [], loveInterestId: jun.id, quality: 'preview' });
    await tasks.idle();
    expect(store.getTask('me', task.id)!.message).toBeNull();
    expect(renders[0]!.input.roles!.loveInterest).toBe(jun.id.replace(/[^a-zA-Z0-9]/gu, ''));
    expect(renders[0]!.actingClipsDir).toBe('/acting');
  });
});
