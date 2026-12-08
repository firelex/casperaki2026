// Casting plan 4 (docs/superpowers/plans/2026-11-28-casting-4-soundtrack.md): every line spoken in its character's
// voice, the timeline, the mix and the castingSoundtrack task.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { JUDGES, NARRATOR_VOICE } from '../src/casting/cast.js';
import { lineVoices, speakLines } from '../src/casting/voices.js';
import { DEFAULT_CASTING_PLAN } from '@casperaki/video';
import type { CastingScript, ScriptLine } from '../src/casting/writer.js';
import { VocalsClient } from '../src/sing/vocalsClient.js';
import { startFakeSpeechService, type FakeSpeechService } from './fakeSpeechService.js';

const line = (speaker: string, text: string) => ({ speaker, text, delivery: 'zzz-delivery', gesture: 'nod' }) as ScriptLine;
export const script: CastingScript = {
  outcome: 'threeOne',
  votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' },
  plan: DEFAULT_CASTING_PLAN,
  backstage: [line('narrator', 'This is Kesha, and tonight is her night.'), line('narrator', 'Here she goes.')],
  moments: [
    { kind: 'meeting', lines: [line('bob', 'Come on in, love!'), line('singer', 'Hi, I am Kesha.'), line('ice', 'Let us hear it.')] },
    { kind: 'verdicts', lines: [line('bob', 'No from me, love.'), line('nicky', 'Yes, baby!'), line('love', 'A yes from me.'), line('ice', 'Yes. Well done.')] },
  ],
};
const singerVoice = { description: 'A young woman with a bright voice', seed: 33, referenceText: "Hi, I'm Kesha." };

describe('line ids', () => {
  it('are lower-case letters, digits and hyphens, as the speech service takes them', async () => {
    const { lineId } = await import('../src/casting/writer.js');
    expect(lineId('judgesChat', 0)).toBe('judges-chat-1');
    expect(lineId('verdicts', 2)).toBe('verdicts-3');
  });
});

describe('the voices', () => {
  it('gives every line its speaker\'s voice, in script order with unique ids', () => {
    const reqs = lineVoices(script, singerVoice, '/voices');
    expect(reqs.map((r) => r.id)).toEqual(['backstage-1', 'backstage-2', 'meeting-1', 'meeting-2', 'meeting-3', 'verdicts-1', 'verdicts-2', 'verdicts-3', 'verdicts-4']);
    const ice = JUDGES.find((j) => j.id === 'ice')!.voice;
    expect(reqs[0]).toMatchObject({ instruction: NARRATOR_VOICE.description, seed: NARRATOR_VOICE.seed, reference_text: NARRATOR_VOICE.referenceText, text: 'This is Kesha, and tonight is her night.' });
    expect(reqs[3]).toMatchObject({ instruction: singerVoice.description, seed: 33, reference_text: "Hi, I'm Kesha." });
    // Ice speaks in a made voice (owner 2026-12-05), copied from its approved take: no recording.
    expect(reqs[4]).toMatchObject({ instruction: ice.description, seed: ice.seed, reference_text: ice.referenceText });
    expect(reqs[4]).not.toHaveProperty('reference_audio');
    expect(reqs[4]).not.toHaveProperty('tempo');
    expect(ice.description).toMatch(/camp and flamboyant/);
    expect(reqs[2]).not.toHaveProperty('tempo');
    // Every line is copied from its voice's reference, its delivery note steering the copy (the description stays the voice's).
    expect(reqs.every((r) => r.direction!.startsWith('zzz-delivery') && !r.instruction.includes('zzz-delivery'))).toBe(true);
    // Ice's style rides on every one of his lines' notes (owner 2026-12-08: the "warm" sample); the others get the note alone.
    expect(reqs[4]!.direction).toBe('zzz-delivery; spoken warmly and fondly, overly affectionate, a gay British man doting on everyone, never sing-song');
    expect(reqs[8]!.direction).toBe(reqs[4]!.direction);
    expect(reqs.filter((_, i) => i !== 4 && i !== 8).every((r) => r.direction === 'zzz-delivery')).toBe(true);
  });
});

describe('speaking the lines', () => {
  let speech: FakeSpeechService;
  let dir: string;
  beforeEach(async () => {
    speech = await startFakeSpeechService();
    dir = mkdtempSync(join(tmpdir(), 'casting-voices-'));
  });
  afterEach(async () => {
    await speech.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  it('has the speech service speak them and keeps each line\'s file and length', async () => {
    const client = new VocalsClient(speech.url, 'speech service');
    const spoken = await speakLines({ client, filesDir: dir, pollMs: 5, signal: new AbortController().signal, jobs: null, setJobs: () => undefined, setSteps: () => undefined }, lineVoices(script, singerVoice, '/voices'));
    expect(speech.jobs[0]!.params['stage']).toBe('lines');
    expect([...spoken.keys()]).toHaveLength(9);
    const first = spoken.get('backstage-1')!;
    expect(first.seconds).toBeGreaterThan(0);
    expect(existsSync(first.file)).toBe(true);
  });
  it('fails with the speech service\'s message', async () => {
    const client = new VocalsClient(speech.url, 'speech service');
    speech.fail('Breeze ran out of memory');
    await expect(speakLines({ client, filesDir: dir, pollMs: 5, signal: new AbortController().signal, jobs: null, setJobs: () => undefined, setSteps: () => undefined }, lineVoices(script, singerVoice, '/voices'))).rejects.toThrow(/out of memory/);
  });
});

// ---- the timeline
import { layOut, type CastingTimeline } from '../src/casting/timeline.js';

describe('the timeline', () => {
  const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r, i) => [r.id, { seconds: 2 + (i % 3), levels: [0.1, 0.5, 0.2] }]));
  const sections = [
    { name: 'Intro', startSeconds: 0, endSeconds: 8 },
    { name: 'Verse 1', startSeconds: 8, endSeconds: 24 },
    { name: 'Pre-chorus', startSeconds: 24, endSeconds: 32 },
    { name: 'Chorus 1', startSeconds: 32, endSeconds: 48 },
    { name: 'Verse 2', startSeconds: 48, endSeconds: 64 },
  ];
  const t: CastingTimeline = layOut({ script, spoken, sections, rapped: [], exportSeconds: 120, entranceSeconds: 14.544, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'task-1' });
  it('runs backstage, door, meeting, performance, verdicts, end to end, carrying the plan', () => {
    expect(t.segments.map((s) => s.kind)).toEqual(['backstage', 'door', 'meeting', 'performance', 'verdicts']);
    expect(t.plan).toEqual(DEFAULT_CASTING_PLAN);
    for (let i = 1; i < t.segments.length; i++) expect(t.segments[i]!.startSeconds).toBeCloseTo(t.segments[i - 1]!.endSeconds, 6);
    expect(t.segments[0]!.startSeconds).toBe(0);
    expect(t.durationSeconds).toBeCloseTo(t.segments.at(-1)!.endSeconds, 6);
    expect(t.scriptTaskId).toBe('task-1');
  });
  it('starts the fanfare half a second early and has the first judge talk over its last 1.5 s', () => {
    const door = t.segments[1]!;
    expect(door.endSeconds - door.startSeconds).toBeCloseTo(14.544 - 1.5, 6);
    expect(t.doorMusic).toEqual({ startSeconds: door.startSeconds - 0.5, seconds: 14.544 });
  });
  it('performs the song recut: the intro, the verse leading in, the pre-chorus and the first chorus, then fades 3 s', () => {
    const perf = t.segments[3]!;
    // A second of silence before the song starts (the talk's music has faded to zero by then).
    expect(t.performance).toMatchObject({ songFromSeconds: 0, songToSeconds: 48, fadeSeconds: 3, videoStartSeconds: perf.startSeconds + 1 });
    expect(t.songSpans).toEqual([{ fromSeconds: 0, toSeconds: 48 }]);
    expect(perf.endSeconds - perf.startSeconds).toBeCloseTo(52, 6);
  });
  it('places every line inside its segment, in order, never overlapping', () => {
    expect(t.lines).toHaveLength(9);
    const kinds = ['backstage', 'backstage', 'meeting', 'meeting', 'meeting', 'verdicts', 'verdicts', 'verdicts', 'verdicts'];
    t.lines.forEach((l, i) => {
      const seg = t.segments.find((s) => s.kind === kinds[i])!;
      expect(l.startSeconds).toBeGreaterThanOrEqual(seg.startSeconds);
      expect(l.endSeconds).toBeLessThanOrEqual(seg.endSeconds);
      // Lines follow each other; a quick interjection may overlap the line before by a quarter of a second at most.
      if (i > 0 && kinds[i - 1] === kinds[i]) expect(l.startSeconds).toBeGreaterThanOrEqual(t.lines[i - 1]!.endSeconds - 0.25 - 1e-9);
    });
    expect(t.lines[0]).toMatchObject({ speaker: 'narrator', gesture: 'nod', levels: [0.1, 0.5, 0.2], id: 'backstage-1' });
    // The backstage music plays a moment before the narrator starts.
    expect(t.lines[0]!.startSeconds).toBeCloseTo(1.5, 6);
  });
  it('refuses a song whose export ends before the first chorus does, naming both', () => {
    expect(() => layOut({ script, spoken, sections, rapped: [], exportSeconds: 40, entranceSeconds: 14.544, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' })).toThrow(/48.*40/);
  });
  it('refuses a song without a chorus', () => {
    expect(() => layOut({ script, spoken, sections: sections.filter((s) => !s.name.startsWith('Chorus')), rapped: [], exportSeconds: 120, entranceSeconds: 14.544, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' })).toThrow(/chorus/);
  });
});

// ---- the mix (real ffmpeg on short tones)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mixSoundtrack } from '../src/casting/mix.js';
import { wavLevels } from '../src/routes/renders.js';
import { toneWav } from './fakeVocalsService.js';

describe('the mix', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'casting-mix-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const tone = (name: string, seconds: number, hz: number) => {
    const p = join(dir, name);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, p]);
    return p;
  };
  it('measures a line\'s loudness per bin', () => {
    const p = join(dir, 'l.wav');
    writeFileSync(p, toneWav(1));
    const levels = wavLevels(p, 0.1);
    expect(levels).toHaveLength(10);
    expect(Math.min(...levels)).toBeGreaterThan(0);
  });
  it('makes one 48 kHz file as long as the timeline, with the lines, the music and the song in place', () => {
    const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.3] }]));
    const sections = [{ name: 'Verse', startSeconds: 0, endSeconds: 4 }, { name: 'Chorus', startSeconds: 4, endSeconds: 8 }];
    const t = layOut({ script, spoken, sections, rapped: [], exportSeconds: 12, entranceSeconds: 3, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
    const lines = new Map([...spoken.keys()].map((id) => [id, tone(`${id}.wav`, 1, 440)]));
    const out = join(dir, 'casting.wav');
    mixSoundtrack(t, { gains: new Map([...spoken.keys()].map((id) => [id, 1])), lines, song: tone('song.mp3', 12, 220), poised: tone('poised.mp3', 30, 330), entrance: tone('entrance.mp3', 3, 550), applause: tone('applause.wav', 8, 880), applauseGain: 1, finalApplause: tone('fa.wav', 8, 990), finalApplauseGain: 1, verdictBed: tone('bed.wav', 60, 110), bedGain: 1, talkBed: tone('tb.wav', 60, 120), talkBedGain: 1, outro: tone('outro.mp3', 4, 660), outroGain: 1 }, out, 'ffmpeg');
    const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate:format=duration', '-of', 'json', out]).toString();
    const info = JSON.parse(probe) as { streams: { sample_rate: string }[]; format: { duration: string } };
    expect(info.streams[0]!.sample_rate).toBe('48000');
    expect(Number(info.format.duration)).toBeCloseTo(t.durationSeconds, 1);
  });
  it('fails naming a missing music file', () => {
    const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.3] }]));
    const t = layOut({ script, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 4 }], rapped: [], exportSeconds: 12, entranceSeconds: 3, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
    const lines = new Map([...spoken.keys()].map((id) => [id, tone(`${id}.wav`, 1, 440)]));
    expect(() => mixSoundtrack(t, { gains: new Map([...spoken.keys()].map((id) => [id, 1])), lines, song: tone('song.mp3', 12, 220), poised: join(dir, 'Poised and Ready.mp3'), entrance: tone('e.mp3', 3, 550), applause: tone('ap.wav', 8, 880), applauseGain: 1, finalApplause: tone('fa.wav', 8, 990), finalApplauseGain: 1, verdictBed: tone('vb.wav', 60, 110), bedGain: 1, talkBed: tone('tb.wav', 60, 120), talkBedGain: 1, outro: tone('outro.mp3', 4, 660), outroGain: 1 }, join(dir, 'o.wav'), 'ffmpeg')).toThrow(/Poised and Ready\.mp3/);
  });
});

// ---- the castingSoundtrack task
import { mkdirSync } from 'node:fs';
import { orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong } from '@casperaki/song-schema';
import { UserAvatars } from '../src/avatars/userAvatars.js';
import { EventHub } from '../src/events.js';
import { hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { BackgroundTasks, TaskError } from '../src/tasks/tasks.js';

describe('the castingSoundtrack task', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const songId = 'abcdef0123456789';
  let dir: string;
  let store: SongsStore;
  let speech: FakeSpeechService;
  let tasks: BackgroundTasks;
  let avatars: UserAvatars;
  let voiceOf: (singerId: string) => { description: string; seed: number } | undefined;
  const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-3' });
  const tone = (p: string, seconds: number) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=330:duration=${seconds}`, p]);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'casting-task-'));
    mkdirSync(join(dir, 'music'));
    tone(join(dir, 'music', 'Poised and Ready.mp3'), 60);
    tone(join(dir, 'music', 'The Grand Entrance.mp3'), 4);
    mkdirSync(join(dir, 'music', 'applause'));
    mkdirSync(join(dir, 'music', 'verdict-beds'));
    tone(join(dir, 'music', 'applause', 'applause-01.wav'), 8);
    tone(join(dir, 'music', 'applause', 'applause-02.wav'), 8);
    tone(join(dir, 'music', 'verdict-beds', 'bed-01.wav'), 60);
    tone(join(dir, 'music', 'verdict-beds', 'bed-02.wav'), 60);
    mkdirSync(join(dir, 'music', 'judge-voices'));
    tone(join(dir, 'music', 'judge-voices', 'ice.wav'), 4);
    tone(join(dir, 'music', 'judge-voices', 'love.wav'), 4);
    tone(join(dir, 'music', 'outro.mp3'), 4);
    tone(join(dir, 'song.mp3'), 400);
    store = openSongsStore({ path: ':memory:' });
    const canonical = canonicalStringifySong(song, 2);
    store.put({ id: songId, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
    store.upsertProject({ ownerId: 'me', songId, title: 'Electric Daydream', createdAt: 't', updatedAt: 't' });
    avatars = new UserAvatars(join(dir, 'singers'));
    speech = await startFakeSpeechService();
    voiceOf = (id) => (id === 'kesha' ? { description: singerVoice.description, seed: singerVoice.seed, line: "Hi, I'm Kesha. Honestly, I'm a bit nervous." } : id === 'old' ? { description: 'x', seed: 1 } : undefined);
    tasks = new BackgroundTasks({
      store,
      events: new EventHub(),
      hash: hashCanonical,
      clock: () => new Date().toISOString(),
      castingSoundtrack: {
        client: new VocalsClient(speech.url, 'speech service'),
        filesDir: join(dir, 'files'),
        pollMs: 5,
        ffmpegBin: 'ffmpeg',
        musicDir: join(dir, 'music'),
        avatars,
        singerVoice: (_o, id) => voiceOf(id),
        exportSong: async () => ({ path: join(dir, 'song.mp3'), seconds: 400 }),
      },
    });
  });
  afterEach(async () => {
    await speech.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const written = (avatarId: string) => {
    store.insertTask({ id: 'script-1', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't', options: { avatarId, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia' } });
    store.setTaskState('script-1', { state: 'done', result: script, message: null, finishedAt: 't' });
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
  const recipe = { pack: 'drophunter', parts: { body: '0' }, textures: {}, colors: {} };

  it('needs a written script and the singer\'s speaking voice', () => {
    refused(() => tasks.startCastingSoundtrack('me', songId), 400, 'no_script');
    const karla = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'karla' }, PNG, 't');
    written(karla.id);
    refused(() => tasks.startCastingSoundtrack('me', songId), 400, 'no_speaking_voice');
  });
  it('refuses a speaking voice that does not know its words, and copies the singer from those words', async () => {
    const old = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'old' }, PNG, 't');
    written(old.id);
    refused(() => tasks.startCastingSoundtrack('me', songId), 400, 'remake_speaking_voice');
  });
  it('fails naming a missing music file', () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    written(mia.id);
    rmSync(join(dir, 'music', 'The Grand Entrance.mp3'));
    refused(() => tasks.startCastingSoundtrack('me', songId), 503, 'music_missing');
  });
  it('needs no recorded judge voice: every judge speaks in a made voice', () => {
    expect(JUDGES.filter((j) => j.voice.referenceAudio !== undefined)).toEqual([]);
  });
  const stageScript = {
    format: 'stage',
    outcome: 'threeOne',
    votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'no' },
    lines: [
      { speaker: 'love', text: 'Lovely melody and the chorus lifts.', delivery: 'warm', gesture: 'nod' },
      { speaker: 'bob', text: 'Not for me.', delivery: 'flat', gesture: 'shakeHead' },
      { speaker: 'nicky', text: 'Yes, from me.', delivery: 'bright', gesture: 'clap', vote: 'yes' },
      { speaker: 'love', text: 'It is a yes.', delivery: 'warm', gesture: 'nod', vote: 'yes' },
      { speaker: 'bob', text: 'No, sorry.', delivery: 'flat', gesture: 'shakeHead', vote: 'no' },
      { speaker: 'ice', text: 'And a yes from me.', delivery: 'dry', gesture: 'point', vote: 'yes' },
    ],
  };
  const writtenStage = (avatarId: string) => {
    store.insertTask({ id: 'script-1', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't', options: { avatarId, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia' } });
    store.setTaskState('script-1', { state: 'done', result: stageScript, message: null, finishedAt: 't' });
  };
  it('a stage soundtrack needs no singer voice', async () => {
    // The singer has no speaking voice at all, and the show's backstage, door and closing music is not there.
    const karla = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'karla' }, PNG, 't');
    writtenStage(karla.id);
    rmSync(join(dir, 'music', 'The Grand Entrance.mp3'));
    rmSync(join(dir, 'music', 'Poised and Ready.mp3'));
    rmSync(join(dir, 'music', 'outro.mp3'));
    rmSync(join(dir, 'music', 'verdict-beds', 'bed-02.wav'));
    const task = tasks.startCastingSoundtrack('me', songId);
    expect(task.options).toEqual({ scriptTaskId: 'script-1' });
    await tasks.idle();
    const done = store.getTask('me', task.id)!;
    expect(done.message ?? null).toBeNull();
    expect(done.state).toBe('done');
    const timeline = storedCastingTimeline(done.result);
    expect(timeline).toMatchObject({ format: 'stage', scriptTaskId: 'script-1' });
    expect(timeline.lines.map((l) => l.speaker)).toEqual(['love', 'bob', 'nicky', 'love', 'bob', 'ice']);
    expect(timeline.segments.map((x) => x.kind)).toEqual(['performance', 'judges']);
    // Only the judges were spoken: no singer, no narrator.
    const spokenLines = speech.jobs[0]!.params['lines'] as { id: string }[];
    expect(spokenLines).toHaveLength(6);
    const wav = tasks.stepFile('me', task.id, 'soundtrack', 'casting.wav');
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString());
    expect(seconds).toBeCloseTo(timeline.durationSeconds, 1);
  });
  it('the soundtrack task throws naming a missing performance task', async () => {
    const karla = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'karla' }, PNG, 't');
    store.insertTask({ id: 'script-1', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't', options: { avatarId: karla.id, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia', thenSoundtrack: true, rapperId: null, performanceTaskId: 'perf-gone' } });
    store.setTaskState('script-1', { state: 'done', result: stageScript, message: null, finishedAt: 't' });
    const task = tasks.startCastingSoundtrack('me', songId);
    expect(task.options).toEqual({ scriptTaskId: 'script-1', performanceTaskId: 'perf-gone' });
    await tasks.idle();
    const gone = store.getTask('me', task.id)!;
    expect(gone.state).toBe('failed');
    expect(gone.message).toMatch(/perf-gone/);
    // A failed performance is named with its own message.
    store.insertTask({ id: 'perf-failed', ownerId: 'me', songId, kind: 'castingPerformance', input: '', startedAt: 't', options: { scriptTaskId: 'script-2' } });
    store.setTaskState('perf-failed', { state: 'failed', result: null, message: 'the export broke', finishedAt: 't' });
    store.insertTask({ id: 'script-2', ownerId: 'me', songId, kind: 'castingScript', input: '', startedAt: 't', options: { avatarId: karla.id, outcome: 'threeOne', title: 'Electric Daydream', singerName: 'Kesha', singerDescription: null, avatarName: 'Mia', thenSoundtrack: true, rapperId: null, performanceTaskId: 'perf-failed' } });
    store.setTaskState('script-2', { state: 'done', result: stageScript, message: null, finishedAt: 't' });
    const second = tasks.startCastingSoundtrack('me', songId, 'script-2');
    await tasks.idle();
    const failed = store.getTask('me', second.id)!;
    expect(failed.state).toBe('failed');
    expect(failed.message).toMatch(/perf-failed/);
    expect(failed.message).toMatch(/the export broke/);
  });
  it('still names a missing applause clip for a stage casting', () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    writtenStage(mia.id);
    rmSync(join(dir, 'music', 'applause', 'applause-02.wav'));
    refused(() => tasks.startCastingSoundtrack('me', songId), 503, 'music_missing');
  });
  it('an old show casting still makes its soundtrack', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    written(mia.id);
    const task = tasks.startCastingSoundtrack('me', songId);
    expect(task.options).toMatchObject({ singerVoice: { seed: singerVoice.seed } });
    await tasks.idle();
    expect(store.getTask('me', task.id)!.state).toBe('done');
  });
  it('speaks the script, lays it out and mixes one file, recording which script it came from', async () => {
    const mia = avatars.save('me', { style: 'anime', name: 'Mia', recipe, singerId: 'kesha' }, PNG, 't');
    written(mia.id);
    const task = tasks.startCastingSoundtrack('me', songId);
    await tasks.idle();
    const done = store.getTask('me', task.id)!;
    expect(done.message ?? null).toBeNull();
    expect(done.state).toBe('done');
    const timeline = done.result as CastingTimeline;
    expect(timeline.scriptTaskId).toBe('script-1');
    expect(timeline.lines).toHaveLength(9);
    expect(timeline.lines[0]!.levels.length).toBeGreaterThan(0);
    const wav = tasks.stepFile('me', task.id, 'soundtrack', 'casting.wav');
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString());
    expect(seconds).toBeCloseTo(timeline.durationSeconds, 1);
    expect(speech.jobs[0]!.params['lines']).toHaveLength(9);
    const singerLine = (speech.jobs[0]!.params['lines'] as { id: string; reference_text: string }[]).find((l) => l.id === 'meeting-2')!;
    expect(singerLine.reference_text).toBe("Hi, I'm Kesha. Honestly, I'm a bit nervous.");
  });
});

describe('the stage door music', () => {
  it('lasts as long as it is heard: the silence at its end is cut', async () => {
    const { audibleSeconds } = await import('../src/casting/mix.js');
    const dir = mkdtempSync(join(tmpdir(), 'casting-audible-'));
    try {
      const p = join(dir, 'entrance.mp3');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-af', 'apad=pad_dur=1.5', p]);
      expect(audibleSeconds('ffmpeg', p)).toBeCloseTo(3, 0);
      const q = join(dir, 'full.mp3');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', q]);
      expect(audibleSeconds('ffmpeg', q)).toBeCloseTo(3, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('voices at one loudness', () => {
  it('measures each speaker over all their lines and evens them out', async () => {
    const { loudness, speakerGains } = await import('../src/casting/mix.js');
    const dir = mkdtempSync(join(tmpdir(), 'casting-lufs-'));
    try {
      const tone = (name: string, volume: number) => {
        const p = join(dir, name);
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-af', `volume=${volume}`, p]);
        return p;
      };
      const quiet = [tone('q1.wav', 0.05), tone('q2.wav', 0.05)];
      const loud = [tone('l1.wav', 0.4)];
      expect(loudness('ffmpeg', loud) - loudness('ffmpeg', quiet)).toBeCloseTo(18, 0);
      const gains = speakerGains('ffmpeg', new Map([['bob', quiet], ['ice', loud]]), -16);
      // After the gains both stand at -16 LUFS.
      expect(loudness('ffmpeg', quiet) + 20 * Math.log10(gains.get('bob')!)).toBeCloseTo(-16, 0);
      expect(loudness('ffmpeg', loud) + 20 * Math.log10(gains.get('ice')!)).toBeCloseTo(-16, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('natural timing', () => {
  const talk = (speaker: string, text: string) => line(speaker, text);
  const long = 'Well I have to say that was really something quite special for a first audition.';
  const chatty: CastingScript = {
    ...script,
    moments: [{ kind: 'meeting', lines: [talk('ice', long), talk('nicky', 'Oh please.'), talk('ice', long), talk('bob', 'Ah, stop it.'), talk('love', long), talk('singer', long)] }, script.moments[1]!],
  };
  const spoken = new Map(lineVoices(chatty, singerVoice, '/voices').map((r) => [r.id, { seconds: 2.5, levels: [0.2] }]));
  const sections = [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }];
  const lay = (id: string) => layOut({ script: chatty, spoken, sections, rapped: [], exportSeconds: 20, entranceSeconds: 13, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: id });
  const gaps = (t: CastingTimeline, kind: string) => t.lines.filter((_, i) => i > 0).map((l, i) => ({ l, prev: t.lines[i]! })).filter(({ l, prev }) => {
    const seg = t.segments.find((s) => s.kind === kind)!;
    return l.startSeconds >= seg.startSeconds && prev.startSeconds >= seg.startSeconds && l.endSeconds <= seg.endSeconds;
  }).map(({ l, prev }) => ({ gap: l.startSeconds - prev.endSeconds, text: l.text, speaker: l.speaker, prevSpeaker: prev.speaker }));
  it('varies the pauses between lines, the same way for the same script', () => {
    const g = gaps(lay('script-a'), 'meeting');
    expect(new Set(g.map((x) => x.gap.toFixed(3))).size).toBeGreaterThan(2);
    expect(gaps(lay('script-a'), 'meeting')).toEqual(g);
  });
  it('lets a short interjection by someone else almost overlap the line before, and only that', () => {
    const all = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((k) => gaps(lay(`script-${k}`), 'meeting'));
    const overlaps = all.filter((x) => x.gap < 0);
    expect(overlaps.length).toBeGreaterThan(0);
    for (const o of overlaps) {
      expect(o.text.split(' ').length).toBeLessThanOrEqual(8);
      expect(o.speaker).not.toBe(o.prevSpeaker);
      expect(o.gap).toBeGreaterThanOrEqual(-0.25 - 1e-9);
    }
    for (const x of all) expect(x.gap).toBeLessThanOrEqual(0.75 + 1e-9);
  });
  it('never overlaps the narrator', () => {
    for (const k of ['a', 'b', 'c']) for (const x of gaps(lay(`script-${k}`), 'backstage')) expect(x.gap).toBeGreaterThanOrEqual(0.3 - 1e-9);
  });
});

describe('applause and the verdict music', () => {
  it('leaves the applause room before the first verdict, after the song', () => {
    const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.2] }]));
    const t = layOut({ script, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }], rapped: [], exportSeconds: 20, entranceSeconds: 13, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
    const verdicts = t.segments.find((s) => s.kind === 'verdicts')!;
    const firstVerdict = t.lines.find((l) => l.startSeconds >= verdicts.startSeconds)!;
    expect(firstVerdict.startSeconds - verdicts.startSeconds).toBeCloseTo(2.5, 6);
    // The applause starts as the song begins to fade.
    expect(t.applauseStartSeconds).toBeCloseTo(t.performance.videoStartSeconds + t.performance.songToSeconds, 6);
    // It comes in 1.5 s before the last line ends (not before it starts), and the video ends with the closing music.
    expect(t.finalApplauseStartSeconds).toBeCloseTo(Math.max(t.lines.at(-1)!.startSeconds, t.lines.at(-1)!.endSeconds - 1.5), 6);
    expect(t.durationSeconds - t.lines.at(-1)!.endSeconds).toBeCloseTo(5, 6);
    const shorter = layOut({ script, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }], rapped: [], exportSeconds: 20, entranceSeconds: 13, outroSeconds: 4.4, binSeconds: 0.05, scriptTaskId: 'x' });
    expect(shorter.durationSeconds - shorter.lines.at(-1)!.endSeconds).toBeCloseTo(4.4, 6);
  });
  it('picks one applause and one verdict bed per script, the same each time', async () => {
    const { pickFor } = await import('../src/casting/mix.js');
    const files = ['a.wav', 'b.wav', 'c.wav', 'd.wav'];
    expect(pickFor(files, 'script-1', 'applause')).toBe(pickFor(files, 'script-1', 'applause'));
    expect(new Set(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'].map((k) => pickFor(files, k, 'applause'))).size).toBeGreaterThan(1);
    expect(() => pickFor([], 'x', 'applause')).toThrow(/no applause/);
  });
  it('mixes the applause and the bed in', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casting-app-'));
    try {
      const tone = (name: string, seconds: number, hz: number) => {
        const p = join(dir, name);
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, p]);
        return p;
      };
      const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.3] }]));
      const t = layOut({ script, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 4 }], rapped: [], exportSeconds: 12, entranceSeconds: 3, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
      const lines = new Map([...spoken.keys()].map((id) => [id, tone(`${id}.wav`, 1, 440)]));
      const out = join(dir, 'o.wav');
      mixSoundtrack(t, { gains: new Map([...spoken.keys()].map((id) => [id, 1])), lines, song: tone('s.mp3', 12, 220), poised: tone('p.mp3', 30, 330), entrance: tone('e.mp3', 3, 550), applause: tone('ap.wav', 8, 880), applauseGain: 1, finalApplause: tone('fa.wav', 8, 990), finalApplauseGain: 1, verdictBed: tone('vb.wav', 60, 110), bedGain: 1, talkBed: tone('tb.wav', 60, 120), talkBedGain: 1, outro: tone('outro.mp3', 4, 660), outroGain: 1 }, out, 'ffmpeg');
      const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString());
      expect(seconds).toBeCloseTo(t.durationSeconds, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('right after the fanfare', () => {
  it('the judge starts at once, and the exchange moves quickly', () => {
    const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.2] }]));
    const t = layOut({ script, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }], rapped: [], exportSeconds: 20, entranceSeconds: 13, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
    const talk = t.segments.find((x) => x.kind === 'meeting')!;
    const lines = t.lines.filter((l) => l.startSeconds >= talk.startSeconds && l.endSeconds <= talk.endSeconds);
    expect(lines[0]!.startSeconds).toBeCloseTo(talk.startSeconds, 6);
    for (let i = 1; i < lines.length; i++) expect(lines[i]!.startSeconds - lines[i - 1]!.endSeconds).toBeLessThanOrEqual(0.45 + 1e-9);
  });
});

// ---- shows the director planned (docs/superpowers/specs/2026-12-05-casting-director-design.md)
import { CastingTimelineSchema, checkCastingPlan, type CastingPlan } from '@casperaki/video';
import { lineMixing, soundPlacement } from '../src/casting/mix.js';
import { storedCastingTimeline } from '../src/casting/timeline.js';

describe('a directed show', () => {
  const judges = ['ice', 'nicky', 'love', 'bob', 'singer'] as const;
  const base = { narrator: { angle: 'nerves', opening: 'with a question', words: 60 }, backstage: [{ beat: 'warmUp', share: 0.5 }, { beat: 'atDoor', share: 0.5 }], cameras: { backstage: 'highCorner', door: 'followBehind', performance: 'wingsView' } } as const;
  /** Chat before the door, a question before the song, a closing word after the verdicts. */
  const before: CastingPlan = {
    ...base,
    backstage: [...base.backstage],
    moments: [
      { kind: 'judgesChat', length: 'short', speakers: ['nicky', 'bob'], purpose: 'gossip', camera: 'sideOn' },
      { kind: 'meeting', length: 'short', speakers: ['love', 'singer'], purpose: 'greets', camera: 'overShoulder' },
      { kind: 'question', length: 'short', speakers: ['love', 'singer'], purpose: 'asks about home', camera: 'deskWide' },
      { kind: 'verdicts', length: 'short', speakers: [...judges], purpose: 'votes', camera: 'deskWide' },
      { kind: 'closing', length: 'short', speakers: ['narrator', 'singer'], purpose: 'goodbye', camera: 'fromAudience' },
    ],
  };
  /** A discussion after the song and a closing. */
  const after: CastingPlan = {
    ...base,
    backstage: [...base.backstage],
    moments: [
      { kind: 'meeting', length: 'short', speakers: ['bob', 'singer'], purpose: 'greets', camera: 'deskWide' },
      { kind: 'discussion', length: 'short', speakers: ['ice', 'nicky'], purpose: 'argue', camera: 'fromAudience' },
      { kind: 'verdicts', length: 'short', speakers: [...judges], purpose: 'votes', camera: 'deskWide' },
      { kind: 'closing', length: 'short', speakers: ['ice'], purpose: 'last jab', camera: 'sideOn' },
    ],
  };
  const v = script.moments[1]!.lines;
  const scriptOf = (plan: CastingPlan): CastingScript => ({
    ...script,
    plan,
    moments: plan.moments.map((m) => ({ kind: m.kind, lines: m.kind === 'verdicts' ? v : m.speakers.map((s) => line(s, `${m.kind} words from ${s}.`)) })),
  });
  const lay = (plan: CastingPlan, outro = 5) => {
    const s = scriptOf(plan);
    const spoken = new Map(lineVoices(s, singerVoice, '/voices').map((r) => [r.id, { seconds: 1.5, levels: [0.2] }]));
    return layOut({ script: s, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }], rapped: [], exportSeconds: 20, entranceSeconds: 6, outroSeconds: outro, binSeconds: 0.05, scriptTaskId: 'x' });
  };
  const segOf = (t: CastingTimeline, kind: string) => t.segments.find((s) => s.kind === kind)!;

  it('uses plans that keep the show\'s rules', () => {
    expect(checkCastingPlan(before)).toEqual([]);
    expect(checkCastingPlan(after)).toEqual([]);
  });
  it('lays the segments out in the plan\'s order, end to end, carrying the plan, each line in its own moment', () => {
    for (const [plan, kinds] of [
      [before, ['backstage', 'judgesChat', 'door', 'meeting', 'question', 'performance', 'verdicts', 'closing']],
      [after, ['backstage', 'door', 'meeting', 'performance', 'discussion', 'verdicts', 'closing']],
    ] as const) {
      const t = lay(plan);
      expect(t.segments.map((s) => s.kind)).toEqual(kinds);
      for (let i = 1; i < t.segments.length; i++) expect(t.segments[i]!.startSeconds).toBeCloseTo(t.segments[i - 1]!.endSeconds, 6);
      expect(t.plan).toEqual(plan);
      // Every line sits in the segment its moment names: the votes only in the verdicts.
      for (const l of t.lines) {
        const seg = segOf(t, l.id.replace(/-\d+$/u, '').replace(/-([a-z])/gu, (_, c: string) => c.toUpperCase()));
        expect(l.startSeconds).toBeGreaterThanOrEqual(seg.startSeconds);
        expect(l.endSeconds).toBeLessThanOrEqual(seg.endSeconds);
      }
      expect(t.lines.filter((l) => /\byes\b|\bno\b/iu.test(l.text)).every((l) => l.id.startsWith('verdicts-'))).toBe(true);
      // The engine takes it as it is.
      expect(() => CastingTimelineSchema.parse(t)).not.toThrow();
    }
  });
  it('has the judges chat before the door, the fanfare coming in after their last line', () => {
    const t = lay(before);
    const chat = segOf(t, 'judgesChat');
    const door = segOf(t, 'door');
    const lastChat = t.lines.filter((l) => l.id.startsWith('judges-chat-')).at(-1)!;
    expect(t.doorMusic.startSeconds).toBeCloseTo(door.startSeconds - 0.5, 6);
    expect(t.doorMusic.startSeconds).toBeGreaterThan(lastChat.endSeconds);
    expect(chat.endSeconds).toBeCloseTo(door.startSeconds, 6);
    // The meeting's judge still starts the moment the fanfare ends.
    expect(t.lines.find((l) => l.id === 'meeting-1')!.startSeconds).toBeCloseTo(segOf(t, 'meeting').startSeconds, 6);
  });
  it('gives the applause its time before the first line after the song, and ends with the closing\'s last line', () => {
    const t = lay(after);
    const perf = segOf(t, 'performance');
    expect(t.lines.find((l) => l.id === 'discussion-1')!.startSeconds - perf.endSeconds).toBeCloseTo(2.5, 6);
    const last = t.lines.at(-1)!;
    expect(last.id).toBe('closing-1');
    expect(t.finalApplauseStartSeconds).toBeCloseTo(Math.max(last.startSeconds, last.endSeconds - 1.5), 6);
    expect(t.durationSeconds - last.endSeconds).toBeCloseTo(5, 6);
    expect(segOf(t, 'closing').endSeconds).toBeCloseTo(t.durationSeconds, 6);
  });
  it('refuses a script whose moments are not its plan\'s', () => {
    const s = { ...scriptOf(after), plan: before };
    const spoken = new Map(lineVoices(s, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.2] }]));
    expect(() => layOut({ script: s, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }], rapped: [], exportSeconds: 20, entranceSeconds: 6, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' })).toThrow(/moments.*not its plan/);
  });
  it('places the sound by the rules: the talk bed under the chat and the talk before the song, the verdict music under all the talk after it', () => {
    const b = lay(before);
    const pb = soundPlacement(b);
    expect(pb.chatBed).toEqual(segOf(b, 'judgesChat'));
    expect(pb.musicFadeAt).toBeCloseTo(segOf(b, 'judgesChat').startSeconds - 0.5, 6);
    expect(pb.talk).toEqual({ startSeconds: segOf(b, 'meeting').startSeconds, endSeconds: segOf(b, 'question').endSeconds });
    expect(pb.firstLineAfterSong).toBeCloseTo(b.lines.find((l) => l.id === 'verdicts-1')!.startSeconds, 6);
    const a = lay(after);
    const pa = soundPlacement(a);
    expect(pa.chatBed).toBeNull();
    expect(pa.musicFadeAt).toBeCloseTo(a.doorMusic.startSeconds, 6);
    expect(pa.talk).toEqual({ startSeconds: segOf(a, 'meeting').startSeconds, endSeconds: segOf(a, 'meeting').endSeconds });
    const firstAfter = a.lines.find((l) => l.id === 'discussion-1')!.startSeconds;
    expect(pa.firstLineAfterSong).toBeCloseTo(firstAfter, 6);
    expect(pa.verdictBed).toEqual({ startSeconds: firstAfter, endSeconds: a.durationSeconds });
  });
  it('mixes a show with a chat before the door and a closing into one file as long as its timeline', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casting-directed-'));
    try {
      const tone = (name: string, seconds: number, hz: number) => {
        const p = join(dir, name);
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, p]);
        return p;
      };
      const t = lay(before);
      const lines = new Map(t.lines.map((l) => [l.id, tone(`${l.id}.wav`, 1.5, 440)]));
      const out = join(dir, 'o.wav');
      mixSoundtrack(t, { gains: new Map(t.lines.map((l) => [l.id, 1])), lines, song: tone('s.mp3', 12, 220), poised: tone('p.mp3', 30, 330), entrance: tone('e.mp3', 6, 550), applause: tone('ap.wav', 8, 880), applauseGain: 1, finalApplause: tone('fa.wav', 8, 990), finalApplauseGain: 1, verdictBed: tone('vb.wav', 60, 110), bedGain: 1, talkBed: tone('tb.wav', 60, 120), talkBedGain: 1, outro: tone('outro.mp3', 6, 660), outroGain: 1 }, out, 'ffmpeg');
      const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString());
      expect(seconds).toBeCloseTo(t.durationSeconds, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a timeline stored before the director', () => {
  const spoken = new Map(lineVoices(script, singerVoice, '/voices').map((r) => [r.id, { seconds: 1, levels: [0.2] }]));
  const t = layOut({ script, spoken, sections: [{ name: 'Chorus', startSeconds: 0, endSeconds: 8 }], rapped: [], exportSeconds: 20, entranceSeconds: 6, outroSeconds: 5, binSeconds: 0.05, scriptTaskId: 'x' });
  const { plan: _plan, ...rest } = t;
  const old = { ...rest, segments: t.segments.map((s) => (s.kind === 'meeting' ? { ...s, kind: 'talk' } : s)), music: { applause: 'a.wav' } };
  it('is read with its talk as the meeting and the default plan, its other fields kept', () => {
    const read = storedCastingTimeline(old);
    expect(read.segments.map((s) => s.kind)).toEqual(['backstage', 'door', 'meeting', 'performance', 'verdicts']);
    expect(read.plan).toEqual(DEFAULT_CASTING_PLAN);
    expect((read as unknown as { music: unknown }).music).toEqual({ applause: 'a.wav' });
    expect(() => CastingTimelineSchema.parse(read)).not.toThrow();
    // A timeline with a plan is read as it is.
    expect(storedCastingTimeline(t)).toBe(t);
  });
  it('refuses anything else, naming what it has', () => {
    expect(() => storedCastingTimeline({ ...old, segments: old.segments.slice(1) })).toThrow(/door, talk, performance, verdicts/);
    expect(() => storedCastingTimeline({ lines: [] })).toThrow(/no timeline segments/);
  });
});

describe('the voices in the mix', () => {
  it('mixes every narrator line as narration (the closing\u2019s too) and the meeting lines a little softer', () => {
    const place = { backstage: { startSeconds: 0, endSeconds: 20 }, talk: { startSeconds: 30, endSeconds: 40 } };
    expect(lineMixing({ speaker: 'narrator', startSeconds: 5 }, place)).toEqual({ narration: true, factor: lineMixing({ speaker: 'narrator', startSeconds: 130 }, place).factor });
    expect(lineMixing({ speaker: 'narrator', startSeconds: 130 }, place).narration).toBe(true);
    expect(lineMixing({ speaker: 'ice', startSeconds: 35 }, place)).toEqual({ narration: false, factor: lineMixing({ speaker: 'singer', startSeconds: 32 }, place).factor });
    expect(lineMixing({ speaker: 'ice', startSeconds: 35 }, place).factor).toBeLessThan(1);
    expect(lineMixing({ speaker: 'ice', startSeconds: 100 }, place)).toEqual({ narration: false, factor: 1 });
  });
});
