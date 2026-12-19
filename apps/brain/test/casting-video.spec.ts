// Casting plan 5, Task 4 (docs/superpowers/plans/2026-11-28-casting-5-scenes.md): the castingVideo task renders the
// latest casting soundtrack with the video engine (injected here, so no Chrome), and its routes.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { freshGenerateParams, orchestrate } from '@casperaki/arrangement';
import type { CastingRenderRequest } from '@casperaki/video';
import { canonicalStringifySong, type Song } from '@casperaki/song-schema';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { UserAvatars } from '../src/avatars/userAvatars.js';
import { DEFAULT_CASTING_PLAN } from '@casperaki/video';
import { performanceLevels } from '../src/casting/video.js';
import { layOut, type CastingTimeline } from '../src/casting/timeline.js';
import { lineVoices } from '../src/casting/voices.js';
import { storedCastingScript, type CastingScript, type ScriptLine } from '../src/casting/writer.js';
import { EventHub } from '../src/events.js';
import { createCastingRouter } from '../src/routes/casting.js';
import { wavLevels } from '../src/routes/renders.js';
import { hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { BackgroundTasks, TaskError } from '../src/tasks/tasks.js';
import { lyricLines, songTiming } from '../src/video/videoInput.js';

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

describe('the castingVideo task', () => {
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
        planCastingVideo: () => Promise.reject(new Error('this spec does not plan live castings')),
        stageLiveFiles: () => Promise.reject(new Error('this spec does not stage live castings')),
        optimizeForBrowser: () => Promise.reject(new Error('this spec does not stage live castings')),
      },
    });
    const spoken = new Map(lineVoices(script, { description: 'x', seed: 1, referenceText: 'x' }, '/voices').map((r) => [r.id, { seconds: 2, levels: [0.1, 0.4, 0.2] }]));
    const sections = songTiming(song).sections;
    timeline = layOut({ script, spoken, sections, rapped: [], exportSeconds: sections.at(-1)!.endSeconds, entranceSeconds: 6, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'script-1' });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A finished script (for the avatar) and soundtrack (its timeline, its WAV: a tone growing louder). */
  const soundtrack = (avatarId: string) => {
    store.insertTask({ id: 'script-1', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't', options: { avatarId, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia' } });
    store.setTaskState('script-1', { state: 'done', result: stored, message: null, finishedAt: 't1' });
    store.insertTask({ id: 'sound-1', ownerId: 'me', songId, kind: 'castingSoundtrack', input: canonical, startedAt: 't', options: { scriptTaskId: 'script-1', singerVoice: { description: 'x', seed: 1, referenceText: 'x' } } });
    store.setTaskState('sound-1', { state: 'done', result: { ...timeline, music: { applause: 'a.wav' } }, message: null, finishedAt: 't2' });
    const out = join(dir, 'files', 'sound-1', 'soundtrack');
    mkdirSync(out, { recursive: true });
    const seconds = Math.ceil(timeline.durationSeconds) + 1;
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=sin(440*2*PI*t)*t/${seconds}:s=22050:d=${seconds}`, '-c:a', 'pcm_s16le', join(out, 'casting.wav')]);
    return join(out, 'casting.wav');
  };
  const refused = (f: () => unknown, status: number, code: string) => {
    try {
      f();
    } catch (err) {
      expect(err).toBeInstanceOf(TaskError);
      expect([(err as TaskError).status, (err as TaskError).code]).toEqual([status, code]);
      return;
    }
    throw new Error(`expected ${status} ${code}`);
  };
  const start = (dancerIds: unknown = []) => tasks.startCastingVideo('me', songId, { orientation: 'landscape', quality: 'preview', dancerIds, rapperId: null });

  it('refuses without a casting soundtrack', () => {
    refused(start, 400, 'no_soundtrack');
  });
  it("refuses with 400 when the soundtrack's avatar is gone", () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    avatars.remove('me', mia.id);
    refused(start, 400, 'avatar_gone');
  });
  it('refuses a missing orientation or quality, and names a missing judge', () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    refused(() => tasks.startCastingVideo('me', songId, { orientation: undefined, quality: 'preview', dancerIds: [], rapperId: null }), 400, 'invalid_orientation');
    refused(() => tasks.startCastingVideo('me', songId, { orientation: 'portrait', quality: 'best', dancerIds: [], rapperId: null }), 400, 'invalid_quality');
    refused(() => tasks.startCastingVideo('me', songId, { orientation: 'landscape', quality: 'preview', dancerIds: undefined, rapperId: null }), 400, 'invalid_dancers');
    refused(() => start([mia.id]), 400, 'invalid_dancers');
    refused(() => start(['a-000000000000']), 400, 'unknown_avatar');
    refused(() => tasks.startCastingVideo('me', songId, { orientation: 'landscape', quality: 'preview', dancerIds: [] }), 400, 'invalid_rapper');
    // This song has no rap: a rapper is refused.
    const kai = avatars.save('me', { style: 'anime', name: 'Kai', recipe, singerId: null }, PNG, 't');
    refused(() => tasks.startCastingVideo('me', songId, { orientation: 'landscape', quality: 'preview', dancerIds: [], rapperId: kai.id }), 400, 'invalid_rapper');
    rmSync(join(dir, 'judges', 'love.vrm'));
    try {
      start();
      throw new Error('expected a refusal');
    } catch (err) {
      expect((err as TaskError).code).toBe('judge_missing');
      expect((err as TaskError).message).toContain('love.vrm');
    }
  });
  it('builds the engine input from the soundtrack, the song, the singer and the judges, and keeps the MP4', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    const wav = soundtrack(mia.id);
    const zoe = avatars.save('me', { style: 'anime', name: 'Zoe', recipe, singerId: null }, PNG, 't');
    const task = start([zoe.id]);
    await tasks.idle();
    const done = store.getTask('me', task.id)!;
    expect(done.message ?? null).toBeNull();
    expect(done.state).toBe('done');
    expect(requests).toHaveLength(1);
    const r = requests[0]!;
    expect(r).toMatchObject({ orientation: 'landscape', quality: 'preview', packsDir: join(dir, 'packs'), clipsDir: join(dir, 'clips'), assetsDir: join(dir, 'assets') });
    const input = r.input;
    expect(input).toMatchObject({ title: 'Electric Daydream', artist: 'Kesha', outcome: 'threeOne', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' } });
    expect(input.audio.path).toBe(wav);
    expect(input.audio.durationSeconds).toBeCloseTo(Math.ceil(timeline.durationSeconds) + 1, 2);
    expect(input.singer).toEqual({ id: mia.id.replace(/[^a-zA-Z0-9]/gu, ''), name: 'Kesha', recipe });
    expect(input.rapper).toBeNull();
    expect(input.song.rap).toEqual([]);
    expect(input.dancers).toEqual([{ id: zoe.id.replace(/[^a-zA-Z0-9]/gu, ''), name: 'Zoe', recipe }]);
    expect(input.judges).toEqual(['ice', 'nicky', 'love', 'bob'].map((id) => ({ id, vrm: join(dir, 'judges', `${id}.vrm`) })));
    // The timeline as the soundtrack made it (its extra fields kept).
    expect(input.timeline).toMatchObject({ ...timeline, music: { applause: 'a.wav' } });
    // The song's timing through the recut (performance time): the intro, the verse leading in, the pre-chorus and the
    // first chorus.
    const timing = songTiming(song);
    expect(input.song).toMatchObject({ bpm: timing.bpm, firstBeatSeconds: 0, beatsPerBar: 4 });
    expect(input.song.sections).toEqual([
      { name: 'Intro', startSeconds: 0, endSeconds: 8 },
      { name: 'Verse 2', startSeconds: 8, endSeconds: 24 },
      { name: 'Pre-chorus 1', startSeconds: 24, endSeconds: 40 },
      { name: 'Chorus 1', startSeconds: 40, endSeconds: 56 },
    ]);
    expect(timeline.performance.songToSeconds).toBe(56);
    // Its levels from the soundtrack over the performance.
    expect(input.song.binSeconds).toBe(0.05);
    const bins = Math.ceil((timeline.performance.songToSeconds + timeline.performance.fadeSeconds) / 0.05);
    const from = Math.round(timeline.performance.videoStartSeconds / 0.05);
    expect(input.song.master).toHaveLength(bins);
    expect(input.song.master).toEqual(wavLevels(wav, 0.05).slice(from, from + bins));
    // No sung or rapped takes on this song: both voices are silent (the mouths follow only their own takes).
    expect(input.song.voice).toEqual(input.song.master.map(() => 0));
    expect(input.song.rapVoice).toEqual(input.song.master.map(() => 0));
    // The MP4 is the task's file; the step lists it.
    const mp4 = tasks.stepFile('me', task.id, 'video', 'casting.mp4');
    expect(readFileSync(mp4, 'utf8')).toBe('mp4 bytes');
    expect(done.steps.map((s) => [s.id, s.state, s.files])).toEqual([['render', 'done', ['video/casting.mp4']]]);
    expect(done.result).toMatchObject({ orientation: 'landscape', quality: 'preview', soundtrackTaskId: 'sound-1', file: 'video/casting.mp4' });
  });
  it('plays a soundtrack laid out before the director: its talk is the meeting moment, its plan the default plan', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    const { plan: _plan, ...rest } = timeline;
    const old = { ...rest, segments: timeline.segments.map((s) => (s.kind === 'meeting' ? { ...s, kind: 'talk' } : s)), music: { applause: 'a.wav' } };
    store.setTaskState('sound-1', { state: 'done', result: old, message: null, finishedAt: 't2' });
    const task = start();
    await tasks.idle();
    expect(store.getTask('me', task.id)!.message ?? null).toBeNull();
    const t = requests[0]!.input.timeline;
    expect(t.segments.map((s) => s.kind)).toEqual(['backstage', 'door', 'meeting', 'performance', 'verdicts']);
    expect(t.plan).toEqual(DEFAULT_CASTING_PLAN);
  });
  it('gives a realistic singer its VRM file', async () => {
    const vrmFrom = join(dir, 'person.vrm');
    writeFileSync(vrmFrom, 'vrm');
    const design = {
      body: { gender: 0, age: 26, weight: 0.45, muscle: 0.5, proportions: 0.75 },
      ancestry: { african: 0, asian: 0, european: 1 },
      face: { jawWidth: 0, chin: 0, noseWidth: 0, noseLength: 0, eyeSize: 0, lips: 0, cheekbones: 0, browAngle: 0, feminine: 0 },
      skin: 'young_caucasian_female', eyes: 'green', eyebrows: 'eyebrow003',
      hair: 'long01', hairColour: null, hairTint: null, lips: '#9E0F1A',
      clothes: ['punkduck_sleeveless_crop_top', 'elvs_jeans_bootcut', 'shoes02'],
    } as never;
    const ana = avatars.saveRealistic('me', { name: 'Ana', design, credits: [], singerId: 'kesha' }, vrmFrom, PNG, 't');
    soundtrack(ana.id);
    expect(tasks.castingVideoInputFor('me', 'sound-1', [], null).singer).toEqual({ id: ana.id.replace(/[^a-zA-Z0-9]/gu, ''), name: 'Kesha', vrm: avatars.vrmPath('me', ana.id) });
  });
  it('fails, keeping no file, when the renderer fails', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    soundtrack(mia.id);
    render = async () => {
      throw new Error('Chrome crashed');
    };
    const task = start();
    await tasks.idle();
    const done = store.getTask('me', task.id)!;
    expect([done.state, done.message]).toEqual(['failed', 'Chrome crashed']);
    refused(() => tasks.stepFile('me', task.id, 'video', 'casting.mp4'), 404, 'no_file');
  });
  it("refuses a soundtrack whose levels end before the performance does", () => {
    expect(() => performanceLevels([0.1, 0.2], timeline)).toThrow(/performance runs to/);
  });

  describe('the routes', () => {
    async function serve() {
      const app = express();
      app.use(express.json());
      app.use(createCastingRouter({ store, tasks, isAdminRequest: () => true, ownerOf: () => 'me' }));
      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
    }
    it('start a video and serve the latest finished MP4', async () => {
      const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
      const s = await serve();
      try {
        const post = (body: unknown) => fetch(`${s.url}/api/songs/${songId}/casting/video`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        expect((await post({ orientation: 'landscape', quality: 'preview', dancerIds: [], rapperId: null })).status).toBe(400);
        soundtrack(mia.id);
        expect((await fetch(`${s.url}/api/songs/${songId}/casting/video.mp4`)).status).toBe(404);
        const res = await post({ orientation: 'landscape', quality: 'preview', dancerIds: [], rapperId: null });
        expect(res.status).toBe(202);
        const { task } = (await res.json()) as { task: { id: string; kind: string } };
        expect(task.kind).toBe('castingVideo');
        await tasks.idle();
        const mp4 = await fetch(`${s.url}/api/songs/${songId}/casting/video.mp4`);
        expect(mp4.status).toBe(200);
        expect(await mp4.text()).toBe('mp4 bytes');
      } finally {
        await s.close();
      }
    });
  });
});

// ---- a rapped song
import { applyRapLyrics } from '@casperaki/arrangement';
import { parseSong } from '@casperaki/song-schema';
import { performanceLyrics, performedRap, rapParts } from '../src/casting/video.js';
import { cutOf } from '../src/casting/performanceCut.js';

describe('a rapped song in the casting video', () => {
  const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-video' });
  const verse = base.songStructure.find((s) => s.name.startsWith('verse'))!.name;
  const rapClip = {
    attachedTo: { instrument: 'Rap', scope: 'segment', segment: verse },
    conditioning: { hashes: ['b'.repeat(64)] },
    id: `ace:${verse}:Rap:1`,
    kind: 'ace-step-conditioned',
    modelId: 'ACE-Step',
    modelVersion: '1',
    output: { durationSeconds: 16, sha256: 'a'.repeat(64), uri: `vocal-take:${'a'.repeat(64)}.ogg` },
  };
  const song = applyRapLyrics(parseSong({ ...base, aiArtifacts: [...base.aiArtifacts, rapClip] }), { [verse]: ['Line one here', 'Line two there'] });
  // The whole song kept (as a performance starting on its first verse would be): the rap is where the song has it.
  const whole = cutOf([{ fromSeconds: 0, toSeconds: 1000 }]);
  it('finds the rapped sections in the performed part, with their lines', () => {
    const rap = performedRap(song, whole);
    expect(rap).toHaveLength(1);
    expect(rap[0]).toMatchObject({ name: verse, lines: ['Line one here', 'Line two there'] });
    expect(rap).toEqual(rapParts(song, 1000));
    expect(performedRap(song, cutOf([{ fromSeconds: 0, toSeconds: rap[0]!.startSeconds }]))).toEqual([]);
  });
  it('shows the rap lines spread over the rap part, and no sung line inside it', () => {
    const rap = performedRap(song, whole);
    const lyrics = performanceLyrics(song, whole, rap);
    const inside = lyrics.filter((l) => l.startSeconds < rap[0]!.endSeconds && l.endSeconds > rap[0]!.startSeconds);
    expect(inside.map((l) => l.text)).toEqual(['Line one here', 'Line two there']);
    // Every line has one start per word, in order, inside the line (the karaoke ball lands on them).
    for (const l of lyrics) {
      expect(l.words).toHaveLength(l.text.split(/\s+/u).filter(Boolean).length);
      expect([...l.words].sort((a, b) => a - b)).toEqual(l.words);
      expect(l.words[0]).toBeGreaterThanOrEqual(l.startSeconds - 1e-9);
      expect(l.words.at(-1)!).toBeLessThan(l.endSeconds);
    }
    expect(inside[1]!.endSeconds).toBeCloseTo(rap[0]!.endSeconds, 3);
  });
});

// ---- the singer's and the rapper's own voices
import { vocalTakeFingerprint } from '@casperaki/song-schema';
import { isLeadTake, isRapTake, takeLevels } from '../src/casting/video.js';

describe("the voices from the song's own takes", () => {
  it('places each take at its section, the lead and the rap apart, and leaves the rest silent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casting-takes-'));
    try {
      const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-voices' });
      const [first, second] = base.songStructure.map((s) => s.name);
      const take = (sha: string, kind: string, instrument: string, segment: string) => {
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-c:a', 'libvorbis', join(dir, `${sha}.ogg`)]);
        return { attachedTo: { instrument, scope: 'segment', segment }, conditioning: { hashes: [vocalTakeFingerprint(base, segment, instrument)] }, id: `${kind}:${segment}`, kind, modelId: 'm', modelVersion: '1', output: { durationSeconds: 2, sha256: sha, uri: `vocal-take:${sha}.ogg` } };
      };
      const song = parseSong({ ...base, aiArtifacts: [take('a'.repeat(64), 'soulx-vocal', 'Vocal', first!), take('b'.repeat(64), 'ace-step-conditioned', 'Rap', second!)] });
      const o = { takesDir: dir, ffmpegBin: 'ffmpeg', binSeconds: 0.05, toSeconds: 1000 };
      const lead = takeLevels(song, isLeadTake, o);
      const rap = takeLevels(song, isRapTake, o);
      const secondStart = Math.round((base.songStructure[0]!.lengthInBars ?? base.songStructure[0]!.bars.length) * 2 / 0.05);
      expect(lead[10]).toBeGreaterThan(0.05);
      expect(rap[10]).toBe(0);
      expect(rap[secondStart + 10]).toBeGreaterThan(0.05);
      expect(lead[secondStart + 10]).toBe(0);
      // 2 s of tone, then silence.
      expect(lead[60]).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Metre (task 14): the video engines get the waltz's three beats a bar and its sections at bars of three beats.
describe('songTiming of a waltz', () => {
  it('beatsPerBar 3 and the sections in seconds of bars of three quarter notes', () => {
    const waltz = orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 90, seed: 'timing-waltz', timeSignature: '3/4', allowAnyMetre: true }));
    const t = songTiming(waltz);
    expect(t.beatsPerBar).toBe(3);
    let bar = 0;
    for (const [i, seg] of waltz.songStructure.entries()) {
      expect(t.sections[i]!.startSeconds).toBeCloseTo(bar * 2, 3);
      bar += seg.bars.length;
      expect(t.sections[i]!.endSeconds).toBeCloseTo(bar * 2, 3);
    }
  });
});

// Metre (task 14): a lyric banner holds two lyric lines in every metre: 4 bars of 4/4 (as before), 8 bars of 3/4
// (a 3/4 line is 4 bars), 4 bars of 6/8 (a 6/8 line is 2 bars).
describe('lyric banners in 3/4 and 6/8', () => {
  const sungSong = (ts: '3/4' | '6/8' | '4/4'): Song => {
    const per = ts === '4/4' ? 4 : 3;
    const bars = Array.from({ length: 16 }, (_, i) => ({ notes: { '0.0': [{ type: 'vocalNote', note: 67, duration: 1, fullWord: `W${i}` }] } }));
    return parseSong({
      key: 'C', bpm: 120, genre: 'ballad', ...(ts === '4/4' ? {} : { timeSignature: ts }),
      songStructure: [{ name: 'verse1', bars: Array.from({ length: 16 }, () => ({ chords: Array<string>(ts === '6/8' ? 2 : per).fill('C') })) }],
      arrangement: { verse1: { instruments: { Vocal: true }, overrides: { Vocal: { bars } } } },
      instrumentDefinitions: [{ id: 'Vocal', name: 'Vocal', type: 'vocal' }],
    });
  };
  it.each([['4/4', 4], ['3/4', 8], ['6/8', 4]] as const)('%s: a banner every %d bars', (ts, bannerBars) => {
    const lines = lyricLines(sungSong(ts));
    expect(lines.map((l) => l.text)).toEqual(Array.from({ length: 16 / bannerBars }, (_, b) => Array.from({ length: bannerBars }, (_, i) => `W${b * bannerBars + i}`).join(' ')));
  });
});
