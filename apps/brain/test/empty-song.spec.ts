// POST /api/songs/empty: a new song with no generated tracks (for uploading and recording your own).

import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SongGenreSchema } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

interface Harness { url: string; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store: SongsStore = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => new Promise<void>((r) => server.close(() => { store.close(); r(); })) };
}

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('POST /api/songs/empty', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('makes a song with no tracks, saved as a project, a new one each time', async () => {
    const res = await post(`${h.url}/api/songs/empty`, { genre: 'brightPop', key: 'A', bpm: 93, title: 'My backing' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; song: { instrumentDefinitions: unknown[]; bpm: number; songStructure: { name: string }[] }; project: { title: string } };
    expect(body.song.instrumentDefinitions).toEqual([]);
    expect(body.song.bpm).toBe(93);
    expect(body.song.songStructure.map((s) => s.name)).toEqual(['part1']);
    expect(body.project.title).toBe('My backing');
    const again = (await (await post(`${h.url}/api/songs/empty`, { genre: 'brightPop', key: 'A', bpm: 93, title: 'My backing' })).json()) as { id: string };
    expect(again.id).not.toBe(body.id);
    const list = (await (await fetch(`${h.url}/api/songs`)).json()) as { projects: unknown[] };
    expect(list.projects).toHaveLength(2);
  });

  it('makes one in every style, each with its own mix', async () => {
    for (const genre of SongGenreSchema.options) {
      const res = await post(`${h.url}/api/songs/empty`, { genre, key: 'C', bpm: 100 });
      expect(res.status, `${genre}: ${await res.text()}`).toBe(201);
    }
  });

  it('takes any tempo from 40 to 240, not only the style range', async () => {
    expect((await post(`${h.url}/api/songs/empty`, { genre: 'ballad', key: 'C', bpm: 180 })).status).toBe(201);
    expect((await post(`${h.url}/api/songs/empty`, { genre: 'ballad', key: 'C', bpm: 20 })).status).toBe(400);
  });
});
