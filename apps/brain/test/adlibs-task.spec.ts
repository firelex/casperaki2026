// Sing ad-libs (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): the song's Ad-libs lane sung by the
// vocals service's adlibs stage with the singer chosen for them, stored under the lead and put on the Ad-libs lane.

import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { sungSections, writeAdlibs } from '@casperaki/arrangement';
import { ADLIBS_TRACK, isTakeFresh, laneSungNotes, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { integratedLoudnessOf } from '../src/audio/loudness.js';
import { LEAD_TAKE_LUFS } from '../src/sing/singTask.js';
import { adlibPhraseStarts } from '../src/sing/adlibsTask.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore } from '../src/store.js';
import type { BackgroundTasks } from '../src/tasks/tasks.js';
import { fakeLyricModel } from './fakeLyricModel.js';
import { startFakeVocalsService, type FakeVocalsService } from './fakeVocalsService.js';

const SINGER = 'yue2_female_dry2';
const FFMPEG = process.env.FFMPEG_BIN ?? 'ffmpeg';
let dir: string;
let svc: FakeVocalsService;
let stopBrain: (() => Promise<void>) | undefined;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'adlibs-task-'));
  svc = await startFakeVocalsService();
});
afterEach(async () => {
  await stopBrain?.();
  stopBrain = undefined;
  await svc.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function boot(): Promise<{ url: string; tasks: BackgroundTasks }> {
  const env = { VOCALS_SERVICE_URL: svc.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') } as NodeJS.ProcessEnv;
  const app = createApp(loadConfig(env), { store: openSongsStore({ path: ':memory:' }), lyricModel: fakeLyricModel(), singPollMs: 5 });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  stopBrain = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, tasks: (app.locals as { tasks: BackgroundTasks }).tasks };
}

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, unknown> };
};

/** A saved project whose song has a melody, written lyrics and ad-libs in its choruses (sung by `singerId`). */
async function songWithAdlibs(url: string, tasks: BackgroundTasks, singerId = SINGER): Promise<{ id: string; song: Song; choruses: string[] }> {
  const made = await send('POST', `${url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 110, seed: 'adlibs', title: 'Test Song' });
  const edited = await send('POST', `${url}/api/tracks/edit`, { song: made.body.song, op: { kind: 'writeMelody' } });
  const task = (await send('POST', `${url}/api/tasks`, { kind: 'writeLyrics', songId: made.body.id, song: edited.body.song })).body.task as { id: string };
  await tasks.idle();
  const applied = await send('POST', `${url}/api/tasks/${task.id}/apply`);
  const id = applied.body.songId as string;
  const song = (await send('GET', `${url}/api/songs/${id}`)).body.song as Song;
  const choruses = sungSections(song).map((s) => s.name).filter((n) => n.startsWith('chorus'));
  return { id, song: writeAdlibs(song, { lines: ['oh yeah', 'hey'], sections: choruses, singerId, take: 3 }, { low: 57, high: 73 }).song, choruses };
}

describe('Sing ad-libs', { timeout: 30_000 }, () => {
  it('sends the Ad-libs notes, phrase starts, the chosen singer and the take as seed', async () => {
    const { url, tasks } = await boot();
    const { id, song, choruses } = await songWithAdlibs(url, tasks);
    const r = await send('POST', `${url}/api/tasks`, { kind: 'adlibs', songId: id, song });
    expect(r.status).toBe(201);
    await tasks.idle();
    const job = svc.jobs.find((j) => j.stage === 'adlibs')!;
    expect(job.params['seed']).toBe(3);
    expect(String((job.params['voice'] as { audio: string }).audio)).toContain(SINGER);
    const sections = job.params['sections'] as { segment: string; notes: { start: number; word: string }[]; phrase_starts: number[] }[];
    expect(sections.map((s) => s.segment)).toEqual(choruses);
    for (const s of sections) {
      const lane = laneSungNotes(song, s.segment, ADLIBS_TRACK);
      expect(s.notes.map((n) => n.start)).toEqual(lane.map((n) => n.start));
      expect(s.phrase_starts[0]).toBe(lane[0]!.start);
      // a phrase is "oh yeah" (two notes) or "hey" (one): every phrase start is a note's start
      expect(s.phrase_starts.every((b) => lane.some((n) => n.start === b))).toBe(true);
      expect(s.phrase_starts.length).toBeLessThan(lane.length);
    }
  });

  // owner 2026-12-13: "probably a tad too soft" at 9 dB under
  it("stores the takes 6 dB under the lead's level and applies them fresh, the lead untouched", async () => {
    const { url, tasks } = await boot();
    const { id, song, choruses } = await songWithAdlibs(url, tasks);
    const task = (await send('POST', `${url}/api/tasks`, { kind: 'adlibs', songId: id, song })).body.task as { id: string };
    await tasks.idle();
    expect(((await send('GET', `${url}/api/tasks`)).body.tasks as { id: string; state: string; message?: string }[]).find((t) => t.id === task.id)).toMatchObject({ state: 'ready' });
    // the working song is saved first (the ad-libs written), as the editor does before it applies
    const saved = await send('PUT', `${url}/api/songs/${id}`, { song });
    expect(saved.status).toBeLessThan(300);
    const applied = await send('POST', `${url}/api/tasks/${task.id}/apply`);
    expect(applied.status).toBe(200);
    const after = (await send('GET', `${url}/api/songs/${applied.body.songId as string}`)).body.song as Song;
    const takes = after.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK);
    expect(takes.map((a) => (a.attachedTo.scope === 'segment' ? a.attachedTo.segment : '')).sort()).toEqual([...choruses].sort());
    for (const a of takes) expect(isTakeFresh(after, a)).toBe(true);
    expect(after.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal')).toEqual(song.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal'));
    const lufs = await integratedLoudnessOf(FFMPEG, takes.map((a) => join(dir, 'takes', `${a.output.sha256}.ogg`)), 'the ad-lib takes');
    expect(lufs).toBeCloseTo(LEAD_TAKE_LUFS - 6, 0);
  });

  it('refuses an unknown singer', async () => {
    const { url, tasks } = await boot();
    const { id, song } = await songWithAdlibs(url, tasks, 'nobody-sings-this');
    const r = await send('POST', `${url}/api/tasks`, { kind: 'adlibs', songId: id, song });
    expect(r.status).toBe(400);
    expect(String(r.body.message)).toMatch(/nobody-sings-this/u);
  });

  it('refuses a song without ad-libs', async () => {
    const { url, tasks } = await boot();
    const made = await send('POST', `${url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 110, seed: 'none', title: 'Test Song' });
    const r = await send('POST', `${url}/api/tasks`, { kind: 'adlibs', songId: made.body.id, song: made.body.song });
    expect(r.status).toBe(400);
    expect(String(r.body.message)).toMatch(/ad-libs/iu);
  });
});

// Metre (task 14): the ad-libs' phrase starts count the waltz's bars of three beats.
describe('adlibPhraseStarts in 3/4', () => {
  it('bar 2 beat 2 of a waltz is beat 4 of the section', () => {
    const bars = [{ notes: {} }, { notes: { '1.0': [{ type: 'vocalNote', endOfPhrase: true }] } }, { notes: { '0.0': [{ type: 'vocalNote' }] } }];
    const song = (timeSignature?: '3/4') => ({ ...(timeSignature ? { timeSignature } : {}), arrangement: { verse1: { overrides: { [ADLIBS_TRACK]: { bars } } } } }) as unknown as Song;
    expect(adlibPhraseStarts(song('3/4'), 'verse1')).toEqual([4, 6]);
    expect(adlibPhraseStarts(song(), 'verse1')).toEqual([5, 8]);
  });
});
