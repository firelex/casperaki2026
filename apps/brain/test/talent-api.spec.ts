// 1 in 360's API (docs/superpowers/specs/2026-12-05-talent-submit-design.md, "The brain's API for 1 in 360"): the
// verdict draw, the singers and the songs each can perform, submitting a casting (its script, then its soundtrack by
// itself), the castings' states, and the live player's routes open to a signed-in user who is not an admin.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { applyRapLyrics, orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong, parseSong, type Song } from '@casperaki/song-schema';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UserAvatars } from '../src/avatars/userAvatars.js';
import { drawVerdict, talentCastings, type TalentCasting } from '../src/casting/talent.js';
import { EventHub } from '../src/events.js';
import { createCastingRouter } from '../src/routes/casting.js';
import { hashCanonical } from '../src/routes/songs.js';
import { createTalentRouter } from '../src/routes/talent.js';
import { VocalsClient } from '../src/sing/vocalsClient.js';
import { openSongsStore, type SongsStore, type TaskRow } from '../src/store.js';
import { BackgroundTasks, CASTING_SOUNDTRACK_NOT_STARTED, soundtrackScriptId } from '../src/tasks/tasks.js';
import { fakeChat, fakeListening, SHOW } from './fakeCastingChat.js';
import { startFakeSpeechService, type FakeSpeechService } from './fakeSpeechService.js';

/** A seeded random source (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the verdict draw', () => {
  it('draws all three verdicts, about 30% four yeses, 40% three to one, 30% not this time', () => {
    const random = seeded(360);
    const counts = { fourYes: 0, threeOne: 0, notThisTime: 0 };
    for (let i = 0; i < 2000; i++) counts[drawVerdict(random)] += 1;
    expect(counts.fourYes / 2000).toBeCloseTo(0.3, 1);
    expect(counts.threeOne / 2000).toBeCloseTo(0.4, 1);
    expect(counts.notThisTime / 2000).toBeCloseTo(0.3, 1);
    for (const n of Object.values(counts)) expect(n).toBeGreaterThan(0);
  });
  it('maps the random number onto the weights and refuses a broken random source', () => {
    expect([0, 0.29, 0.3, 0.69, 0.7, 0.999].map((u) => drawVerdict(() => u))).toEqual(['fourYes', 'fourYes', 'threeOne', 'threeOne', 'notThisTime', 'notThisTime']);
    expect(() => drawVerdict(() => 1)).toThrow(/not a number from 0 up to 1/);
    expect(() => drawVerdict(() => Number.NaN)).toThrow(/NaN/);
  });
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const recipe = { pack: 'drophunter', parts: { body: '0' }, textures: {}, colors: {} };
const tone = (p: string, seconds: number) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=330:duration=${seconds}`, p]);

// Intro 0-16, Verse 1 16-32, Verse 2 32-48, Pre-chorus 1 48-64, Chorus 1 64-80, …: performed 0-16 then 48-80.
const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-3' });
const rapOn = (segment: string): Song => {
  const clip = {
    attachedTo: { instrument: 'Rap', scope: 'segment', segment },
    conditioning: { hashes: ['b'.repeat(64)] },
    id: `ace:${segment}:Rap:1`,
    kind: 'ace-step-conditioned',
    modelId: 'ACE-Step',
    modelVersion: '1',
    output: { durationSeconds: 16, sha256: 'a'.repeat(64), uri: `vocal-take:${'a'.repeat(64)}.ogg` },
  };
  return applyRapLyrics(parseSong({ ...base, aiArtifacts: [...base.aiArtifacts, clip] }), { [segment]: ['Line one here', 'Line two there'] });
};
const verse = base.songStructure.find((s) => s.name.startsWith('verse'))!.name;
const chorus = base.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
const noChorus = parseSong({ ...base, songStructure: base.songStructure.filter((s) => !s.name.startsWith('chorus')) });

const SONGS = { plain: 'a000000000000001', verseRap: 'a000000000000002', chorusRap: 'a000000000000003', noChorus: 'a000000000000004', unsung: 'a000000000000005', karla: 'a000000000000006' } as const;

// Making a soundtrack runs ffmpeg many times: these take seconds each.
describe('1 in 360', { timeout: 60_000 }, () => {
  let dir: string;
  let store: SongsStore;
  let avatars: UserAvatars;
  let speech: FakeSpeechService;
  let tasks: BackgroundTasks;
  let chat: ReturnType<typeof fakeChat>;
  let random: () => number;
  let server: { url: string; close: () => Promise<void> };

  const makeTasks = () =>
    new BackgroundTasks({
      store,
      events: new EventHub(),
      hash: hashCanonical,
      clock: () => new Date().toISOString(),
      casting: { chat, avatars, findSinger: (_o, id) => ({ name: id === 'kesha' ? 'Kesha' : id === 'mute' ? 'Mute' : 'Karla', description: 'bright pop voice' }), listening: fakeListening(dir) },
      castingSoundtrack: {
        client: new VocalsClient(speech.url, 'speech service'),
        filesDir: join(dir, 'files'),
        pollMs: 5,
        ffmpegBin: 'ffmpeg',
        musicDir: join(dir, 'music'),
        avatars,
        singerVoice: (_o, id) => (id === 'kesha' || id === 'karla' ? { description: 'A young woman with a bright voice', seed: 33, line: "Hi, I'm Kesha." } : undefined),
        exportSong: async () => ({ path: join(dir, 'song.mp3'), seconds: 120 }),
      },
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
        renderCastingVideo: () => Promise.reject(new Error('this spec renders no video')),
        planCastingVideo: () => Promise.reject(new Error('this spec plans no live casting')),
        stageLiveFiles: () => Promise.reject(new Error('this spec stages no live casting')),
        optimizeForBrowser: () => Promise.reject(new Error('this spec stages no live casting')),
      },
    });

  const put = (songId: string, song: Song, title: string, singer: string | null) => {
    const canonical = canonicalStringifySong(song, 2);
    store.put({ id: songId, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
    store.upsertProject({ ownerId: 'me', songId, title, createdAt: 't', updatedAt: 't' });
    if (singer) {
      store.insertTask({ id: `sing-${songId}`, ownerId: 'me', songId, kind: 'sing', input: '', startedAt: 't', options: { singerId: singer } });
      store.setTaskState(`sing-${songId}`, { state: 'done', result: {}, message: null, finishedAt: 't' });
    }
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'talent-'));
    mkdirSync(join(dir, 'music', 'applause'), { recursive: true });
    mkdirSync(join(dir, 'music', 'verdict-beds'));
    for (const f of ['Poised and Ready.mp3', 'outro.mp3']) tone(join(dir, 'music', f), 30);
    tone(join(dir, 'music', 'The Grand Entrance.mp3'), 4);
    for (const f of ['applause/a1.wav', 'applause/a2.wav']) tone(join(dir, 'music', f), 8);
    for (const f of ['verdict-beds/b1.wav', 'verdict-beds/b2.wav']) tone(join(dir, 'music', f), 60);
    tone(join(dir, 'song.mp3'), 120);
    store = openSongsStore({ path: ':memory:' });
    avatars = new UserAvatars(join(dir, 'singers'));
    speech = await startFakeSpeechService();
    chat = fakeChat();
    random = () => 0.5;
    put(SONGS.plain, base, 'Electric Daydream', 'kesha');
    put(SONGS.verseRap, rapOn(verse), 'Verse Rap', 'kesha');
    put(SONGS.chorusRap, rapOn(chorus), 'Chorus Rap', 'kesha');
    put(SONGS.noChorus, noChorus, 'No Hook', 'kesha');
    put(SONGS.unsung, base, 'Never Sung', null);
    put(SONGS.karla, base, "Karla's Song", 'karla');
    tasks = makeTasks();
    const app = express();
    app.use(express.json());
    // A signed-in user who is not an admin.
    app.use((req, _res, next) => {
      (req as unknown as { user: unknown }).user = { id: 'me', email: 'me@example.com' };
      next();
    });
    app.use(createTalentRouter({ store, tasks, avatars, voiceName: (_o, id) => ({ kesha: 'Kesha', karla: 'Karla' })[id] ?? null, random: () => random(), ownerOf: () => 'me' }));
    app.use(createCastingRouter({ store, tasks, isAdminRequest: () => false, ownerOf: () => 'me' }));
    const s = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const l = app.listen(0, '127.0.0.1', () => resolve(l));
    });
    server = { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => s.close(() => r())) };
  }, 30_000);
  afterEach(async () => {
    await tasks.idle();
    await server.close();
    await speech.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  const get = async (path: string) => {
    const res = await fetch(`${server.url}${path}`);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const submit = async (body: unknown) => {
    const res = await fetch(`${server.url}/api/talent/castings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { error?: string; message?: string; casting?: TalentCasting } };
  };
  const avatar = (name: string, singerId: string | null) => avatars.save('me', { style: 'anime', name, recipe, singerId }, PNG, 't');

  it('lists the singers with their voices and backstories', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha', backstory: 'Grew up by the sea.' }, PNG, 't');
    const kai = avatar('Kai', null);
    const gone = avatar('Gone', 'deleted-voice');
    const { status, body } = await get('/api/talent/singers');
    expect(status).toBe(200);
    expect(body.singers).toEqual([
      { id: mia.id, name: 'Mia', style: 'anime', portraitUrl: `/api/avatars/${mia.id}/portrait?v=t`, singerId: 'kesha', voiceName: 'Kesha', backstory: 'Grew up by the sea.' },
      { id: kai.id, name: 'Kai', style: 'anime', portraitUrl: `/api/avatars/${kai.id}/portrait?v=t`, singerId: null, voiceName: null, backstory: null },
      { id: gone.id, name: 'Gone', style: 'anime', portraitUrl: `/api/avatars/${gone.id}/portrait?v=t`, singerId: 'deleted-voice', voiceName: null, backstory: null },
    ].sort((a, b) => avatars.list('me').findIndex((x) => x.id === a.id) - avatars.list('me').findIndex((x) => x.id === b.id)));
  });

  it('reads the tasks once for the whole song list, not once per song (they hold whole songs: it took 34 s)', async () => {
    const mia = avatar('Mia', 'kesha');
    const reads = vi.spyOn(store, 'listTasks');
    expect((await get(`/api/talent/songs?avatarId=${mia.id}`)).status).toBe(200);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("lists the songs a singer can perform: sung by its voice, with a chorus, and whether the performance is rapped", async () => {
    const mia = avatar('Mia', 'kesha');
    const { status, body } = await get(`/api/talent/songs?avatarId=${mia.id}`);
    expect(status).toBe(200);
    const songs = body.songs as { songId: string; title: string; hasRap: boolean; rapInPerformance: boolean }[];
    expect([...songs].sort((a, b) => a.songId.localeCompare(b.songId))).toEqual([
      { songId: SONGS.plain, title: 'Electric Daydream', hasRap: false, rapInPerformance: false },
      { songId: SONGS.verseRap, title: 'Verse Rap', hasRap: true, rapInPerformance: false },
      { songId: SONGS.chorusRap, title: 'Chorus Rap', hasRap: true, rapInPerformance: true },
    ]);
    const kai = avatar('Kai', null);
    expect((await get(`/api/talent/songs?avatarId=${kai.id}`)).body.songs).toEqual([]);
    expect((await get('/api/talent/songs')).status).toBe(400);
    expect((await get('/api/talent/songs?avatarId=a-000000000000')).status).toBe(404);
  });

  it('refuses a casting naming the reason', async () => {
    const mia = avatar('Mia', 'kesha');
    const kai = avatar('Kai', null);
    const zoe = avatar('Zoe', 'karla');
    const mute = avatar('Mute', 'mute');
    const refused = async (body: unknown, status: number, error: string) => {
      const r = await submit(body);
      expect([r.status, r.body.error]).toEqual([status, error]);
      expect(r.body.message).toBeTruthy();
    };
    await refused({ avatarId: mia.id }, 400, 'invalid_body');
    await refused({ songId: SONGS.plain }, 400, 'invalid_body');
    await refused({ songId: 'ffffffffffffffff', avatarId: mia.id }, 404, 'not_found');
    await refused({ songId: SONGS.unsung, avatarId: mia.id }, 400, 'not_sung');
    await refused({ songId: SONGS.karla, avatarId: mia.id }, 400, 'wrong_singer');
    await refused({ songId: SONGS.noChorus, avatarId: mia.id }, 400, 'no_chorus');
    await refused({ songId: SONGS.chorusRap, avatarId: mia.id }, 400, 'needs_rapper');
    await refused({ songId: SONGS.chorusRap, avatarId: mia.id, rapperId: kai.id }, 400, 'invalid_rapper');
    await refused({ songId: SONGS.chorusRap, avatarId: mia.id, rapperId: mia.id }, 400, 'invalid_rapper');
    await refused({ songId: SONGS.chorusRap, avatarId: mia.id, rapperId: 'a-000000000000' }, 400, 'invalid_rapper');
    // A rapped verse is cut away: no rapper.
    await refused({ songId: SONGS.verseRap, avatarId: mia.id, rapperId: zoe.id }, 400, 'invalid_rapper');
    await refused({ songId: SONGS.plain, avatarId: mia.id, backstory: 'x'.repeat(1201) }, 400, 'invalid_backstory');
    expect(store.listTasks('me', '').filter((t) => t.kind === 'castingScript')).toEqual([]);
    // A stage casting has only the judges speak: a singer with no speaking voice is accepted.
    put('a000000000000007', base, 'Mute Song', 'mute');
    expect((await submit({ songId: 'a000000000000007', avatarId: mute.id })).status).toBe(202);
  });

  it('lists and submits beside soundtracks stored in an older shape (they are read only for their script)', async () => {
    const mia = avatar('Mia', 'kesha');
    store.insertTask({ id: 'old-script', ownerId: 'me', songId: SONGS.plain, kind: 'castingScript', input: '', startedAt: 't0', options: { avatarId: mia.id, outcome: 'threeOne', title: 'Plain', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia' } });
    store.setTaskState('old-script', { state: 'failed', result: null, message: 'old', finishedAt: 't0' });
    // Before voices had a reference text.
    store.insertTask({ id: 'old-sound', ownerId: 'me', songId: SONGS.plain, kind: 'castingSoundtrack', input: '', startedAt: 't0', options: { scriptTaskId: 'old-script', singerVoice: { description: 'x', seed: 1 } } });
    store.setTaskState('old-sound', { state: 'failed', result: null, message: 'old', finishedAt: 't0' });
    expect((await get('/api/talent/castings')).status).toBe(200);
    random = () => 0.1;
    expect((await submit({ songId: SONGS.chorusRap, avatarId: mia.id, rapperId: avatar('Zoe', 'karla').id })).status).toBe(202);
  });

  it('writes the script, then makes the soundtrack by itself; the casting goes from writing to ready', async () => {
    const mia = avatar('Mia', 'kesha');
    const zoe = avatar('Zoe', 'karla');
    random = () => 0.1;
    const r = await submit({ songId: SONGS.chorusRap, avatarId: mia.id, backstory: 'From Leeds.', rapperId: zoe.id });
    expect(r.status).toBe(202);
    expect(r.body.casting).toMatchObject({ songId: SONGS.chorusRap, title: 'Chorus Rap', singerName: 'Kesha', avatarId: mia.id, rapperId: zoe.id, state: 'writing', percent: 0 });
    const script = store.listTasks('me', '').find((t) => t.kind === 'castingScript')!;
    expect(script.options).toMatchObject({ outcome: 'fourYes', backstory: 'From Leeds.', thenSoundtrack: true, rapperId: zoe.id });
    // One under way for the song: refused.
    expect((await submit({ songId: SONGS.chorusRap, avatarId: mia.id, rapperId: zoe.id })).status).toBe(409);
    await tasks.idle();
    const soundtrack = store.listTasks('me', '').find((t) => t.kind === 'castingSoundtrack')!;
    expect(soundtrack.message ?? null).toBeNull();
    expect(soundtrack.state).toBe('done');
    expect(soundtrackScriptId(soundtrack)).toBe(script.id);
    // The performance is recut: the intro (16 s), then the verse leading in, the pre-chorus and the first chorus (48 s).
    expect((soundtrack.result as { performance: { songToSeconds: number } }).performance.songToSeconds).toBe(64);
    const { body } = await get('/api/talent/castings');
    expect(body.castings).toEqual([expect.objectContaining({ songId: SONGS.chorusRap, state: 'ready', rapperId: zoe.id, playable: true })]);
    // The performance was made beside the script, and the soundtrack reused it.
    const performance = store.listTasks('me', '').find((t) => t.kind === 'castingPerformance')!;
    expect([performance.state, performance.options]).toEqual(['done', { scriptTaskId: script.id }]);
    expect(soundtrack.options).toMatchObject({ performanceTaskId: performance.id });
    // The live player's soundtrack is open to the owner (not an admin); the MP4 video stays admins'.
    const wav = await fetch(`${server.url}/api/songs/${SONGS.chorusRap}/casting/soundtrack.wav`);
    expect(wav.status).toBe(200);
    expect((await fetch(`${server.url}/api/songs/${SONGS.chorusRap}/casting/video.mp4`)).status).toBe(403);
    expect((await fetch(`${server.url}/api/songs/${SONGS.chorusRap}/casting/video`, { method: 'POST' })).status).toBe(403);
  });

  it("fails the casting with the script's message when the script fails", async () => {
    const mia = avatar('Mia', 'kesha');
    chat = fakeChat();
    // The judges never vote: the script breaks the rules twice.
    chat.stream = async (_m, _o, onText) => {
      const bad = JSON.stringify({ lines: [{ speaker: 'Ice', text: 'Hello there everyone.', delivery: 'dry', gesture: 'nod' }] });
      onText(bad);
      return bad;
    };
    tasks = makeTasks();
    const app = express();
    app.use(express.json());
    app.use(createTalentRouter({ store, tasks, avatars, voiceName: () => 'Kesha', random: () => 0.5, ownerOf: () => 'me' }));
    const s = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const l = app.listen(0, '127.0.0.1', () => resolve(l));
    });
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${url}/api/talent/castings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ songId: SONGS.plain, avatarId: mia.id }) });
      expect(res.status).toBe(202);
      await tasks.idle();
      const { castings } = (await (await fetch(`${url}/api/talent/castings`)).json()) as { castings: TalentCasting[] };
      expect(castings).toHaveLength(1);
      expect(castings[0]).toMatchObject({ songId: SONGS.plain, state: 'failed' });
      expect(castings[0]!.message).toMatch(/casting writer: the stage script still breaks its rules after one correction/);
      expect(store.listTasks('me', '').some((t) => t.kind === 'castingSoundtrack')).toBe(false);
    } finally {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it('fails the casting saying why when its soundtrack cannot start after the script', async () => {
    const mia = avatar('Mia', 'kesha');
    // Started directly, so the music goes before the script is written (no request round trip in between).
    tasks.startCastingScript('me', SONGS.plain, { avatarId: mia.id, outcome: 'threeOne', thenSoundtrack: true });
    rmSync(join(dir, 'music', 'applause', 'a2.wav'));
    await tasks.idle();
    const script = store.listTasks('me', '').find((t) => t.kind === 'castingScript')!;
    expect(script.state).toBe('done');
    const { body } = await get('/api/talent/castings');
    const [c] = body.castings as TalentCasting[];
    expect(c).toMatchObject({ state: 'failed' });
    expect(c!.message).toContain(CASTING_SOUNDTRACK_NOT_STARTED);
    expect(c!.message).toContain('needs at least 2 WAV files');
  });

  it('starts the soundtrack after a script resumed by a restart (the chaining is in the task options)', async () => {
    const mia = avatar('Mia', 'kesha');
    store.insertTask({
      id: 'script-r',
      ownerId: 'me',
      songId: SONGS.plain,
      kind: 'castingScript',
      input: canonicalStringifySong(base, 2),
      startedAt: 't',
      options: { avatarId: mia.id, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia', thenSoundtrack: true, rapperId: null },
    });
    // The brain starts again: it resumes the running script, and the soundtrack follows.
    const restarted = makeTasks();
    restarted.resumeAll();
    await restarted.idle();
    const soundtrack = store.listTasks('me', '').find((t) => t.kind === 'castingSoundtrack');
    expect(soundtrack && soundtrackScriptId(soundtrack)).toBe('script-r');
    expect([soundtrack!.state, soundtrack!.message]).toEqual(['done', null]);
  });

  it('opens the live player to the song\'s owner who is not an admin', async () => {
    const mia = avatar('Mia', 'kesha');
    await submit({ songId: SONGS.plain, avatarId: mia.id });
    await tasks.idle();
    // Past the admin check: the judges' people are missing in this spec (503), not refused (403).
    const live = await fetch(`${server.url}/api/songs/${SONGS.plain}/casting/live?orientation=landscape`);
    expect(live.status).toBe(503);
    expect(((await live.json()) as { error: string }).error).toBe('judge_missing');
    expect((await fetch(`${server.url}/api/songs/${SONGS.plain}/casting/live/0123456789abcdef/files/scene.json`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/live-files/0123456789abcdef/fonts/a.woff2`)).status).toBe(404);
    // A song without a casting has no soundtrack.
    expect((await fetch(`${server.url}/api/songs/${SONGS.unsung}/casting/soundtrack.wav`)).status).toBe(404);
    // The script and the timeline stay admins'.
    expect((await fetch(`${server.url}/api/songs/${SONGS.plain}/casting/timeline`)).status).toBe(403);
  });
});

describe('the castings list', () => {
  const row = (t: Partial<TaskRow> & Pick<TaskRow, 'id' | 'kind' | 'state'>): TaskRow & { title: string } => ({
    ownerId: 'me',
    songId: 'song-1',
    input: '',
    result: null,
    message: null,
    startedAt: '2026-12-05T10:00:00Z',
    finishedAt: null,
    steps: [],
    jobs: null,
    options: null,
    title: 'Electric Daydream',
    ...t,
  });
  const options = { avatarId: 'a-000000000001', outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia', thenSoundtrack: true, rapperId: null };
  const l = (speaker: string) => ({ speaker, text: 'Hi.', delivery: 'x', gesture: 'nod' });
  const written = { outcome: 'threeOne', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' }, plan: SHOW, backstage: [l('narrator'), l('narrator')], moments: [{ kind: 'meeting', lines: [l('bob'), l('singer')] }, { kind: 'verdicts', lines: [l('ice'), l('nicky'), l('love'), l('bob')] }] };
  const step = (id: string, label: string, state: 'waiting' | 'running' | 'done') => ({ id, label, state });

  it('shows a script being written with its moment and how far it is', () => {
    const script = row({ id: 's1', kind: 'castingScript', state: 'running', options, steps: [step('plan', 'Planning the show', 'done'), step('backstage', 'Backstage (narrator)', 'done'), step('meeting', 'The judges meet the singer', 'running'), step('verdicts', 'The verdicts', 'waiting')] });
    expect(talentCastings([script])).toEqual([{ songId: 'song-1', title: 'Electric Daydream', singerName: 'Kesha', avatarId: 'a-000000000001', rapperId: null, state: 'writing', step: 'The judges meet the singer', percent: 50, playable: false, updatedAt: '2026-12-05T10:00:00Z' }]);
  });
  it('talent marks a casting playable when its performance is done', () => {
    const withPerformance = { ...options, performanceTaskId: 'p1' };
    const script = row({ id: 's1', kind: 'castingScript', state: 'running', options: withPerformance, steps: [step('judges', "Writing the judges' comments", 'running')] });
    const performance = (state: 'running' | 'done' | 'failed', message: string | null = null) => row({ id: 'p1', kind: 'castingPerformance', state, message, options: { scriptTaskId: 's1' }, startedAt: '2026-12-05T10:00:00Z' });
    expect(talentCastings([script, performance('running')])[0]).toMatchObject({ state: 'writing', playable: false });
    // The judges are still being written, but the song can start.
    expect(talentCastings([script, performance('done')])[0]).toMatchObject({ state: 'writing', playable: true });
    // A failed performance fails the casting, saying why.
    expect(talentCastings([script, performance('failed', 'the export broke')])[0]).toMatchObject({ state: 'failed', message: 'the export broke', playable: false });
    // An old casting (no performance task) is playable when its soundtrack is ready.
    const old = row({ id: 's2', kind: 'castingScript', state: 'done', options, result: written, finishedAt: '2026-12-05T10:01:00Z' });
    const sound = (state: 'running' | 'done') => row({ id: 'm2', kind: 'castingSoundtrack', state, startedAt: '2026-12-05T10:01:00Z', options: { scriptTaskId: 's2', singerVoice: { description: 'x', seed: 1, referenceText: 'x' } } });
    expect(talentCastings([old, sound('running')])[0]).toMatchObject({ state: 'voicing', playable: false });
    expect(talentCastings([old, sound('done')])[0]).toMatchObject({ state: 'ready', playable: true });
  });
  it('shows a soundtrack being voiced line by line, then exported and mixed', () => {
    const script = row({ id: 's1', kind: 'castingScript', state: 'done', options, result: written, finishedAt: '2026-12-05T10:01:00Z' });
    const sound = (steps: ReturnType<typeof step>[]) => row({ id: 'm1', kind: 'castingSoundtrack', state: 'running', startedAt: '2026-12-05T10:01:00Z', options: { scriptTaskId: 's1', singerVoice: { description: 'x', seed: 1, referenceText: 'x' } }, steps });
    // 8 lines, then the export and the mix: 10 steps.
    const three = ['backstage-1', 'backstage-2', 'meeting-1'].map((id) => step(id, 'line', 'done'));
    expect(talentCastings([sound([...three, step('export', 'Export the song', 'waiting'), step('mix', 'Mix the soundtrack', 'waiting')]), script])[0]).toMatchObject({ state: 'voicing', step: 'Speaking line 4 of 8', percent: 30 });
    const all = ['backstage-1', 'backstage-2', 'meeting-1', 'meeting-2', 'verdicts-1', 'verdicts-2', 'verdicts-3', 'verdicts-4'].map((id) => step(id, 'line', 'done'));
    expect(talentCastings([sound([...all, step('export', 'Export the song', 'done'), step('mix', 'Mix the soundtrack', 'running')]), script])[0]).toMatchObject({ state: 'voicing', step: 'Mix the soundtrack', percent: 90 });
  });
  it("shows a failed soundtrack's message, one casting per song (its latest script), newest first", () => {
    const old = row({ id: 's0', kind: 'castingScript', state: 'failed', message: 'old', options, startedAt: '2026-12-04T10:00:00Z' });
    const script = row({ id: 's1', kind: 'castingScript', state: 'done', options, result: written, finishedAt: '2026-12-05T10:01:00Z' });
    const failed = row({ id: 'm1', kind: 'castingSoundtrack', state: 'failed', message: 'Breeze ran out of memory', startedAt: '2026-12-05T10:01:00Z', finishedAt: '2026-12-05T10:02:00Z', options: { scriptTaskId: 's1', singerVoice: { description: 'x', seed: 1, referenceText: 'x' } } });
    const other = row({ id: 's2', songId: 'song-2', title: 'Other', kind: 'castingScript', state: 'running', options, startedAt: '2026-12-05T11:00:00Z' });
    const list = talentCastings([old, script, failed, other]);
    expect(list.map((c) => [c.songId, c.state, c.message])).toEqual([['song-2', 'writing', undefined], ['song-1', 'failed', 'Breeze ran out of memory']]);
  });
});
