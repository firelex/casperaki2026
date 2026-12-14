// The AI producer's brain routes: tool dry run, listening to part of the song, Deejay One's voice.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { canonicalStringifySong, type Song } from '@casperaki/song-schema';
import { sectionStartSec } from '@casperaki/song-schema/vocal-fx';

import type { MusicListener } from '../src/casting/listening.js';
import type { LineRequest } from '../src/casting/voices.js';
import { createProducerRouter, DEEJAY_ONE_SINGER_ID, type ProducerRouterDeps } from '../src/producer/routes.js';
import { hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

const OWNER = 'local-dev';
const ffmpeg = 'ffmpeg';

let dir: string;
let store: SongsStore;
let song: Song;
let server: ReturnType<ReturnType<typeof express>['listen']> | undefined;
let url: string;

async function boot(extra: Partial<ProducerRouterDeps>): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(createProducerRouter({ store, ownerOf: () => OWNER, songsDbPath: '/data/test/songs.sqlite', ...extra }));
  // loud: an error that reaches express's handler answers 500 with its message
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(500).json({ error: err.message }));
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

const post = (path: string, body: unknown) => fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const snapshot = (s: Song) => ({ songId: 's1', song: s, title: 'T', pro: false, problems: {}, playing: false, settling: false, jobs: [], mixer: { muted: [], soloed: [] }, unsaved: false });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'producer-routes-'));
  store = openSongsStore({ path: ':memory:' });
  const { orchestrate } = await import('@casperaki/arrangement');
  song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'producer-routes' });
  const canonical = canonicalStringifySong(song, 2);
  const now = new Date().toISOString();
  store.put({ id: 's1', song, canonical, hash: hashCanonical(canonical), createdAt: now });
  store.upsertProject({ ownerId: OWNER, songId: 's1', title: 'T', createdAt: now, updatedAt: now });
});
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('GET /api/producer/songs-db', () => {
  // The producer's dress rehearsal deletes projects: it runs only on a brain whose songs database is the test brain's
  // copy, as the brain itself says (review round 3 of Plan 2 Task 6).
  it('says which songs database the brain writes (its full path)', async () => {
    await boot({});
    const res = await fetch(`${url}/api/producer/songs-db`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: '/data/test/songs.sqlite' });
  });
});

describe('POST /api/producer/tool', () => {
  it("returns the assistant's summary and does not save", async () => {
    await boot({});
    const before = store.get('s1')!.hash;
    const res = await post('/api/producer/tool', { name: 'play', args: { fromSection: 'chorus1' }, snapshot: snapshot(song) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { summary: string; action?: { kind: string } };
    expect(body.summary.length).toBeGreaterThan(0);
    expect(body.action).toMatchObject({ kind: 'play', fromSection: 'chorus1' });
    expect(store.get('s1')!.hash).toBe(before);
  });

  it('answers 422 with the refusal for an unknown section', async () => {
    await boot({});
    const res = await post('/api/producer/tool', { name: 'delete_section', args: { name: 'nosuchsection' }, snapshot: snapshot(song) });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toContain('no section "nosuchsection"');
  });

  it('answers 404 for an unknown project and 400 for a bad body', async () => {
    await boot({});
    const res = await post('/api/producer/tool', { name: 'play', args: {}, snapshot: { ...snapshot(song), songId: 'nope' } });
    expect(res.status).toBe(404);
    expect((await post('/api/producer/tool', { name: 'play' })).status).toBe(400);
  });

  it('lists the tools for pro and plain', async () => {
    await boot({});
    const plain = (await (await fetch(`${url}/api/producer/tools?pro=0`)).json()) as { tools: unknown[] };
    const pro = (await (await fetch(`${url}/api/producer/tools?pro=1`)).json()) as { tools: unknown[] };
    expect(pro.tools.length).toBeGreaterThan(plain.tools.length);
  });
});

describe('POST /api/producer/listen', () => {
  /** A fake listener that records the clip's length (read with ffprobe) and the question. */
  function fakeListening(SONG_SECONDS = 100) {
    const heard: { seconds: number; question: string }[] = [];
    const listener: MusicListener = {
      async describe(path, question) {
        const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path]).toString();
        heard.push({ seconds: Number(out), question });
        return 'a bright pop sound';
      },
    };
    const wav = join(dir, 'song.wav');
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${SONG_SECONDS}`, wav]);
    return { heard, listening: { listener, exportSong: async () => ({ path: wav, seconds: SONG_SECONDS }), ffmpegBin: ffmpeg, clipsDir: join(dir, 'clips') } };
  }

  it('cuts from the section start', async () => {
    const f = fakeListening();
    await boot({ listening: f.listening });
    const from = sectionStartSec(song, 'chorus1');
    const res = await post('/api/producer/listen', { songId: 's1', question: 'How is the chorus?', fromSection: 'chorus1', seconds: 10 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'a bright pop sound', clip: { fromS: from, toS: from + 10 } });
    expect(f.heard[0]!.question).toBe('How is the chorus?');
    expect(f.heard[0]!.seconds).toBeCloseTo(10, 1);
  });

  it('clip stops at the song end', async () => {
    const last = song.songStructure.at(-1)!.name;
    const from = sectionStartSec(song, last);
    const songSeconds = from + 20;
    const f = fakeListening(songSeconds);
    await boot({ listening: f.listening });
    const res = await post('/api/producer/listen', { songId: 's1', question: 'q', fromSection: last, seconds: 60 });
    expect(((await res.json()) as { clip: unknown }).clip).toEqual({ fromS: from, toS: songSeconds });
    expect(f.heard[0]!.seconds).toBeCloseTo(20, 1);
  });

  it('removes the clip after the request, also when the listener throws', async () => {
    const f = fakeListening();
    await boot({ listening: f.listening });
    expect((await post('/api/producer/listen', { songId: 's1', question: 'q', seconds: 10 })).status).toBe(200);
    expect(readdirSync(join(dir, 'clips'))).toEqual([]);
    const failing = { ...f.listening, listener: { describe: async () => { throw new Error('listener down'); } } };
    await server!.close();
    await boot({ listening: failing });
    const res = await post('/api/producer/listen', { songId: 's1', question: 'q', seconds: 10 });
    expect(res.status).toBe(500);
    expect(readdirSync(join(dir, 'clips'))).toEqual([]);
  });

  it('answers 400 for seconds out of range', async () => {
    const f = fakeListening();
    await boot({ listening: f.listening });
    expect((await post('/api/producer/listen', { songId: 's1', question: 'q', seconds: 3 })).status).toBe(400);
  });

  it('answers 503 without MUSIC_LISTENING_URL', async () => {
    await boot({});
    const res = await post('/api/producer/listen', { songId: 's1', question: 'q', seconds: 10 });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain('MUSIC_LISTENING_URL');
  });
});

describe('POST /api/producer/voice', () => {
  const voice = { description: 'a warm radio voice', seed: 7, line: 'Hello, I am Deejay One.' };

  it("speaks every line in Deejay One's speaking voice", async () => {
    const requests: LineRequest[] = [];
    await boot({
      voice: {
        root: join(dir, 'producer'),
        voiceOf: () => ({ name: 'Deejay One', voice }),
        speak: async (filesDir, reqs) => {
          requests.push(...reqs);
          mkdirSync(join(filesDir, 'voices'), { recursive: true });
          writeFileSync(join(filesDir, 'voices', 'a.wav'), 'RIFF');
          return new Map(reqs.map((r) => [r.id, { file: join(filesDir, 'voices', 'a.wav'), seconds: 1.5 }]));
        },
      },
    });
    const res = await post('/api/producer/voice', { lines: [{ id: 'l1', text: 'Welcome.', direction: 'warm' }, { id: 'l2', text: 'Let us begin.' }] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lines: { id: string; file: string; seconds: number; url: string }[] };
    expect(body.lines.map((l) => [l.id, l.file, l.seconds])).toEqual([['l1', 'a.wav', 1.5], ['l2', 'a.wav', 1.5]]);
    expect(requests).toEqual([
      { id: 'l1', text: 'Welcome.', instruction: voice.description, seed: 7, reference_text: voice.line, direction: 'warm' },
      { id: 'l2', text: 'Let us begin.', instruction: voice.description, seed: 7, reference_text: voice.line },
    ]);
    const file = await fetch(`${url}${body.lines[0]!.url}`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe('RIFF');
  });

  it('answers 409 when the singer has no speaking voice', async () => {
    await boot({ voice: { root: join(dir, 'producer'), voiceOf: () => ({ name: 'Deejay One', voice: undefined }), speak: async () => { throw new Error('must not speak'); } } });
    const res = await post('/api/producer/voice', { lines: [{ id: 'l1', text: 'Hi.' }] });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toContain(DEEJAY_ONE_SINGER_ID);
  });

  it('answers 503 when the speech service is unset', async () => {
    await boot({});
    const res = await post('/api/producer/voice', { lines: [{ id: 'l1', text: 'Hi.' }] });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain('SPEECH_SERVICE_URL');
  });

  it('answers 400 for a bad body and for a duplicate line id', async () => {
    await boot({ voice: { root: join(dir, 'producer'), voiceOf: () => ({ name: 'Deejay One', voice }), speak: async () => { throw new Error('must not speak'); } } });
    expect((await post('/api/producer/voice', { lines: [] })).status).toBe(400);
    expect((await post('/api/producer/voice', { lines: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] })).status).toBe(400);
  });

  it('refuses a bad uuid and a dotfile name when serving voice files, and 404s a missing file', async () => {
    mkdirSync(join(dir, 'producer'), { recursive: true });
    writeFileSync(join(dir, 'producer', 'secret.wav'), 'x');
    await boot({ voice: { root: join(dir, 'producer'), voiceOf: () => ({ name: 'Deejay One', voice }), speak: async () => new Map() } });
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect((await fetch(`${url}/api/producer/voice-files/not-a-uuid/a.wav`)).status).toBe(400);
    expect((await fetch(`${url}/api/producer/voice-files/${uuid}/..%2Fsecret.wav`)).status).toBe(400);
    expect((await fetch(`${url}/api/producer/voice-files/${uuid}/.hidden`)).status).toBe(400);
    expect((await fetch(`${url}/api/producer/voice-files/${uuid}/a.wav`)).status).toBe(404);
    expect(existsSync(join(dir, 'producer', 'secret.wav'))).toBe(true);
  });
});

describe('a song saved under a new version keeps its address', () => {
  // The Studio's snapshot names the song by its address (the project id), which stays the same when an edit is saved
  // under a new version (store.moveProject); the routes must find the project by it and use the version it is on now.
  function moveToNewVersion(): string {
    const now = new Date().toISOString();
    const canonical = canonicalStringifySong({ ...song, title: 'Saved again' }, 2);
    store.put({ id: 's2', song: { ...song, title: 'Saved again' }, canonical, hash: hashCanonical(canonical), createdAt: now });
    expect(store.moveProject({ ownerId: OWNER, fromSongId: 's1', toSongId: 's2', updatedAt: now })).toBe(true);
    const address = store.findProject(OWNER, 's2')!.id;
    expect(address).not.toBe('s2');
    return address;
  }

  it('dry-runs a tool on the song named by its address', async () => {
    const address = moveToNewVersion();
    await boot({});
    const res = await post('/api/producer/tool', { name: 'play', args: {}, snapshot: { ...snapshot(song), songId: address } });
    expect(res.status).toBe(200);
  });

  it('listens to the version the song is on now', async () => {
    const address = moveToNewVersion();
    const exported: string[] = [];
    const wav = join(dir, 'song.wav');
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', wav]);
    const listener: MusicListener = { describe: async () => 'fine' };
    await boot({ listening: { listener, exportSong: async (_owner, id) => (exported.push(id), { path: wav, seconds: 30 }), ffmpegBin: ffmpeg, clipsDir: join(dir, 'clips') } });
    const res = await post('/api/producer/listen', { songId: address, question: 'q', seconds: 10 });
    expect(res.status).toBe(200);
    expect(exported).toEqual(['s2']);
  });
});
