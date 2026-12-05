// The Music Production school's lesson songs: reading them, installing their takes, the route, the export script.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalStringifySong, parseSong, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { installSchoolTakes, lessonSong, lessonSongIds } from '../src/schools/lessonSongs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { exportSchoolSong } from '../scripts/export-school-song.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const AUDIO = Buffer.from('pretend ogg audio');
const AUDIO_SHA = sha(AUDIO);

let root: string;
let dataDir: string;
let takesDir: string;
let base: Song;

/** The empty song the brain makes, optionally with one sung take on it. */
async function emptySong(): Promise<Song> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/songs/empty`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ genre: 'brightPop', key: 'A', bpm: 93, title: 'x' }),
  });
  const song = ((await res.json()) as { song: Song }).song;
  await new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  return song;
}
const withTake = (song: Song, s: string): Song =>
  parseSong({
    ...song,
    aiArtifacts: [{
      id: `soulx-vocal:part1:Vocal:${s.slice(0, 8)}`, kind: 'soulx-vocal', modelId: 'm', modelVersion: 'v', seed: 1, prompt: 'p',
      conditioning: { hashes: ['a'.repeat(64)] }, output: { uri: `vocal-take:${s}.ogg`, sha256: s, durationSeconds: 2 },
      attachedTo: { scope: 'segment', segment: 'part1', instrument: 'Vocal' },
    }],
  });
const writeSong = (id: string, song: Song) => writeFileSync(join(dataDir, 'school-songs', `${id}.json`), canonicalStringifySong(song, 2));

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'school-songs-'));
  dataDir = join(root, 'data');
  takesDir = join(root, 'takes');
  mkdirSync(join(dataDir, 'school-songs'), { recursive: true });
  mkdirSync(join(dataDir, 'school-takes'), { recursive: true });
  base = await emptySong();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('lessonSong', () => {
  it('reads a lesson song and lists the ids', () => {
    writeSong('verse-1', base);
    expect(lessonSong(dataDir, 'verse-1').bpm).toBe(93);
    expect(lessonSongIds(dataDir)).toEqual(['verse-1']);
  });
  it('throws naming the id when absent', () => {
    expect(() => lessonSong(dataDir, 'nope')).toThrow(/nope/);
  });
  it('throws naming the id when invalid', () => {
    writeFileSync(join(dataDir, 'school-songs', 'bad.json'), '{"x":1}');
    expect(() => lessonSong(dataDir, 'bad')).toThrow(/"bad".*invalid/);
  });
});

describe('installSchoolTakes', () => {
  it('works with no songs and no takes dir', () => {
    expect(installSchoolTakes(dataDir, undefined)).toEqual({ copied: 0 });
  });
  it('copies a missing take and leaves an existing one', () => {
    writeSong('a', withTake(base, AUDIO_SHA));
    writeFileSync(join(dataDir, 'school-takes', `${AUDIO_SHA}.ogg`), AUDIO);
    expect(installSchoolTakes(dataDir, takesDir)).toEqual({ copied: 1 });
    expect(readFileSync(join(takesDir, `${AUDIO_SHA}.ogg`))).toEqual(AUDIO);
    expect(installSchoolTakes(dataDir, takesDir)).toEqual({ copied: 0 });
  });
  it('leaves an existing take alone even when the data copy is absent', () => {
    writeSong('a', withTake(base, AUDIO_SHA));
    mkdirSync(takesDir);
    writeFileSync(join(takesDir, `${AUDIO_SHA}.ogg`), AUDIO);
    expect(installSchoolTakes(dataDir, takesDir)).toEqual({ copied: 0 });
  });
  it('throws on a sha mismatch', () => {
    writeSong('a', withTake(base, AUDIO_SHA));
    writeFileSync(join(dataDir, 'school-takes', `${AUDIO_SHA}.ogg`), 'other bytes');
    expect(() => installSchoolTakes(dataDir, takesDir)).toThrow(/not the take its name says/);
    expect(existsSync(join(takesDir, `${AUDIO_SHA}.ogg`))).toBe(false);
  });
  it('throws naming the take when it is found nowhere', () => {
    writeSong('a', withTake(base, AUDIO_SHA));
    expect(() => installSchoolTakes(dataDir, takesDir)).toThrow(new RegExp(`${AUDIO_SHA}.*neither`));
  });
  it('throws when takesDir is undefined and a song has takes', () => {
    writeSong('a', withTake(base, AUDIO_SHA));
    expect(() => installSchoolTakes(dataDir, undefined)).toThrow(/BRAIN_VOCAL_TAKES_DIR/);
  });
});

describe('GET /api/schools/production/songs/:id', () => {
  async function get(path: string) {
    const store = openSongsStore({ path: ':memory:' });
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store, schoolsDataDir: dataDir });
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      return await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`);
    } finally {
      await new Promise<void>((r) => server.close(() => { store.close(); r(); }));
    }
  }
  it('answers the song', async () => {
    writeSong('verse-1', base);
    const res = await get('/api/schools/production/songs/verse-1');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { song: Song }).song.bpm).toBe(93);
  });
  it('answers 404 unknown_song naming the id', async () => {
    const res = await get('/api/schools/production/songs/nope');
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe('unknown_song');
    expect(body.message).toMatch(/nope/);
  });
});

describe('exportSchoolSong', () => {
  let store: SongsStore;
  beforeEach(() => { store = openSongsStore({ path: ':memory:' }); });
  afterEach(() => store.close());
  const put = (id: string, song: Song) => store.put({ id, song, canonical: canonicalStringifySong(song, 2), hash: 'h', createdAt: '2026-12-05T00:00:00Z' });

  it('writes the song and copies its takes', () => {
    mkdirSync(takesDir);
    writeFileSync(join(takesDir, `${AUDIO_SHA}.ogg`), AUDIO);
    put('p1', withTake(base, AUDIO_SHA));
    expect(exportSchoolSong(store, takesDir, dataDir, 'p1', 'lesson-a')).toEqual({ takes: 1 });
    expect(lessonSong(dataDir, 'lesson-a').aiArtifacts).toHaveLength(1);
    expect(readFileSync(join(dataDir, 'school-takes', `${AUDIO_SHA}.ogg`))).toEqual(AUDIO);
  });
  it('keeps the render seeds', () => {
    const seeded = parseSong({ ...base, renderSeeds: { main: 11, velocity: 22, timing: 33 } });
    put('p2', seeded);
    exportSchoolSong(store, undefined, dataDir, 'p2', 'seeded');
    expect(lessonSong(dataDir, 'seeded').renderSeeds).toEqual({ main: 11, velocity: 22, timing: 33 });
  });
  it('throws for an unknown song id', () => {
    expect(() => exportSchoolSong(store, takesDir, dataDir, 'missing', 'x')).toThrow(/unknown song id "missing"/);
  });
  it('throws naming a take missing from the takes folder', () => {
    mkdirSync(takesDir);
    put('p1', withTake(base, AUDIO_SHA));
    expect(() => exportSchoolSong(store, takesDir, dataDir, 'p1', 'x')).toThrow(new RegExp(`${AUDIO_SHA}.*missing`));
  });
});

describe('the sign-in gate', () => {
  it('answers 401 to a signed-out request when sign-in is on', async () => {
    writeSong('verse-1', base);
    const store = openSongsStore({ path: ':memory:' });
    const config = loadConfig({ BRAIN_SONGS_DB_PATH: ':memory:', SESSION_SECRET: 'test-secret', BRAIN_DEMO_LOGIN: '1', WEB_ORIGIN: 'http://localhost:5173' } as NodeJS.ProcessEnv);
    const app = createApp(config, { store, schoolsDataDir: dataDir });
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/schools/production/songs/verse-1`);
      expect(res.status).toBe(401);
    } finally {
      await new Promise<void>((r) => server.close(() => { store.close(); r(); }));
    }
  });
});
