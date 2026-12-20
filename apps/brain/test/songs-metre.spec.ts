// Where a song's metre comes from (task 16 of docs/superpowers/plans/2026-12-19-three-four-six-eight): a new song's
// request may name its metre (checked against the genre's metres), an empty song may be in any of the three, a
// regenerated song keeps its stored metre, and GET /api/genres lists each genre's metres for the New song dialog.

import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { freshGenerateParams, orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong, SongGenreSchema } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { generateProject, hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

interface Harness { url: string; store: SongsStore; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, store, stop: () => new Promise<void>((r) => server.close(() => { store.close(); r(); })) };
}

const post = (url: string, body?: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const BRIGHTPOP = { genre: 'brightPop', key: 'C', bpm: 120, seed: 'metre-route-1' } as const;

describe('a song\'s metre at the brain', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('POST /api/songs/generate: 6/8 for Bright pop is refused (400), saying which metres the genre has', async () => {
    const res = await post(`${h.url}/api/songs/generate`, { ...BRIGHTPOP, timeSignature: '6/8' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_body', issues: [{ path: 'timeSignature', message: 'Bright pop songs can be 4/4 only.' }] });
    expect(h.store.listProjectSongIds()).toEqual([]);
  });

  it('POST /api/songs/generate: an unknown metre is refused (400)', async () => {
    const res = await post(`${h.url}/api/songs/generate`, { ...BRIGHTPOP, timeSignature: '5/4' });
    expect(res.status).toBe(400);
  });

  it('POST /api/songs/generate: 4/4 named for Bright pop is the same song, byte for byte, as naming none', async () => {
    const none = (await (await post(`${h.url}/api/songs/generate`, BRIGHTPOP)).json()) as { id: string; hash: string; song: object };
    const named = await post(`${h.url}/api/songs/generate`, { ...BRIGHTPOP, timeSignature: '4/4' });
    expect(named.status).toBe(201);
    const body = (await named.json()) as { id: string; hash: string; song: object };
    expect(body.hash).toBe(none.hash);
    expect(body.id).toBe(none.id);
    expect('timeSignature' in body.song).toBe(false);
  }, 60_000);

  it('POST /api/songs/empty: Bright pop in 6/8 is made (201) in 6/8; none named is 4/4; an unknown metre is refused', async () => {
    const res = await post(`${h.url}/api/songs/empty`, { genre: 'brightPop', key: 'C', bpm: 100, timeSignature: '6/8' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { song: { timeSignature?: string; generator: { params: { timeSignature?: string } } } };
    expect(body.song.timeSignature).toBe('6/8');
    expect(body.song.generator.params.timeSignature).toBe('6/8');
    const three = (await (await post(`${h.url}/api/songs/empty`, { genre: 'ballad', key: 'C', bpm: 100, timeSignature: '3/4' })).json()) as { song: { timeSignature?: string } };
    expect(three.song.timeSignature).toBe('3/4');
    const four = (await (await post(`${h.url}/api/songs/empty`, { genre: 'brightPop', key: 'C', bpm: 100, timeSignature: '4/4' })).json()) as { song: object };
    expect('timeSignature' in four.song).toBe(false);
    const plain = (await (await post(`${h.url}/api/songs/empty`, { genre: 'brightPop', key: 'C', bpm: 100 })).json()) as { song: object };
    expect('timeSignature' in plain.song).toBe(false);
    expect((await post(`${h.url}/api/songs/empty`, { genre: 'brightPop', key: 'C', bpm: 100, timeSignature: '2/4' })).status).toBe(400);
  });

  it('regenerating a 3/4 song keeps it in 3/4: the replay is the same song', async () => {
    // (a ballad, which lists no metres, made in 3/4 as an empty song or a test sweep would make it: any metre allowed)
    const song = orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 80, seed: 'metre-replay-34', timeSignature: '3/4', allowAnyMetre: true }));
    expect(song.timeSignature).toBe('3/4');
    const made = await generateProject({ store: h.store, clock: () => '2026-12-19T23:00:00.000Z' }, 'local-dev', { genre: 'ballad', key: 'C', bpm: 80, seed: 'metre-replay-34' }, 'Waltz', song);
    const res = await post(`${h.url}/api/songs/${made.id}/replay`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; hash: string; replayHash: string };
    expect(body).toMatchObject({ ok: true, hash: made.hash, replayHash: made.hash });
    expect(made.hash).toBe(hashCanonical(canonicalStringifySong(song, 2)));
  }, 60_000);

  it('regenerating a 4/4 song is byte-identical', async () => {
    const made = (await (await post(`${h.url}/api/songs/generate`, BRIGHTPOP)).json()) as { id: string; hash: string };
    const body = (await (await post(`${h.url}/api/songs/${made.id}/replay`)).json()) as { ok: boolean; replayHash: string };
    expect(body).toMatchObject({ ok: true, replayHash: made.hash });
  }, 60_000);

  it('GET /api/genres lists every genre with its label and metres (4/4-only genres: ["4/4"])', async () => {
    const res = await fetch(`${h.url}/api/genres`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { genres: { genre: string; label: string; metres: string[] }[] };
    expect(body.genres.map((g) => g.genre)).toEqual(SongGenreSchema.options);
    expect(body.genres.find((g) => g.genre === 'brightPop')).toEqual({ genre: 'brightPop', label: 'Bright pop', metres: ['4/4'] });
    for (const g of body.genres) expect(g.metres[0]).toBe('4/4');
  });

  it("GET /api/genres lists the children's metres (task 20): the bare genre and every kind 4/4, 3/4 and 6/8", async () => {
    const { genres } = (await (await fetch(`${h.url}/api/genres`)).json()) as { genres: { genre: string; metres: string[] }[] };
    for (const genre of ['children', 'childrenAction', 'childrenListening', 'childrenWindDown']) expect(genres.find((g) => g.genre === genre)!.metres, genre).toEqual(['4/4', '3/4', '6/8']);
  });

  it("POST /api/songs/generate: a children's song in 6/8 is made (201) in 6/8, and regenerates the same", async () => {
    const res = await post(`${h.url}/api/songs/generate`, { genre: 'children', key: 'G', bpm: 100, seed: 'metre-route-children', timeSignature: '6/8' });
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; hash: string; song: { genre: string; timeSignature?: string } };
    expect(made.song.timeSignature).toBe('6/8');
    expect(made.song.genre.startsWith('children')).toBe(true);
    const replay = (await (await post(`${h.url}/api/songs/${made.id}/replay`)).json()) as { ok: boolean; replayHash: string };
    expect(replay).toMatchObject({ ok: true, replayHash: made.hash });
  }, 60_000);

  it('GET /api/songs: a 3/4 or 6/8 song\'s project names its metre (the song card shows it); a 4/4 project has none', async () => {
    await post(`${h.url}/api/songs/empty`, { genre: 'ballad', key: 'C', bpm: 100, timeSignature: '3/4', title: 'Waltz' });
    await post(`${h.url}/api/songs/empty`, { genre: 'ballad', key: 'C', bpm: 100, timeSignature: '6/8', title: 'Jig' });
    await post(`${h.url}/api/songs/empty`, { genre: 'ballad', key: 'C', bpm: 100, title: 'Plain' });
    const { projects } = (await (await fetch(`${h.url}/api/songs`)).json()) as { projects: { title: string; timeSignature?: string }[] };
    const byTitle = new Map(projects.map((p) => [p.title, p]));
    expect(byTitle.get('Waltz')!.timeSignature).toBe('3/4');
    expect(byTitle.get('Jig')!.timeSignature).toBe('6/8');
    expect('timeSignature' in byTitle.get('Plain')!).toBe(false);
  });
});

