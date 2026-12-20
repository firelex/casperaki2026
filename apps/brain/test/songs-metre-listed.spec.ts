// A new song in a genre that lists other metres (task 16 of docs/superpowers/plans/2026-12-19-three-four-six-eight).
// Only the children's genre lists 3/4 and 6/8 (task 20; songs-metre.spec.ts), so the arrangement's metresOfGenre is
// wrapped here to give the ballad 4/4 and 3/4 and urban all three, and freshGenerateParams lets those genres make the
// metres so listed, as a genre listing them in its recipe would.

import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TimeSignature } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { metresMessage } from '../src/songMetre.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

const LISTED: Readonly<Record<string, readonly TimeSignature[]>> = { ballad: ['4/4', '3/4'], urban: ['4/4', '3/4', '6/8'] };

vi.mock('@casperaki/arrangement', async (importOriginal) => {
  const real = await importOriginal<typeof import('@casperaki/arrangement')>();
  return {
    ...real,
    metresOfGenre: (genre: string) => LISTED[genre] ?? real.metresOfGenre(genre),
    freshGenerateParams: (p: Parameters<typeof real.freshGenerateParams>[0]) =>
      real.freshGenerateParams(LISTED[p.genre] && p.timeSignature !== undefined && LISTED[p.genre]!.includes(p.timeSignature) ? { ...p, allowAnyMetre: true } : p),
  };
});

interface Harness { url: string; store: SongsStore; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, store, stop: () => new Promise<void>((r) => server.close(() => { store.close(); r(); })) };
}

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const BALLAD = { genre: 'ballad', key: 'C', bpm: 75, seed: 'metre-listed-1' } as const;

describe('a new song in a genre with other metres', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('POST /api/songs/generate makes a 3/4 ballad when asked, kept in the song and its generator params, and it replays the same', async () => {
    const res = await post(`${h.url}/api/songs/generate`, { ...BALLAD, timeSignature: '3/4' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; hash: string; song: { timeSignature?: string; songStructure: { bars: { chords: string[] }[] }[]; generator: { params: { timeSignature?: string } } } };
    expect(body.song.timeSignature).toBe('3/4');
    expect(body.song.generator.params.timeSignature).toBe('3/4');
    expect(body.song.songStructure[0]!.bars[0]!.chords).toHaveLength(3);
    const replay = (await (await fetch(`${h.url}/api/songs/${body.id}/replay`, { method: 'POST' })).json()) as { ok: boolean };
    expect(replay.ok).toBe(true);
  }, 60_000);

  it('refuses a metre the genre does not list, naming the ones it does', async () => {
    const res = await post(`${h.url}/api/songs/generate`, { ...BALLAD, timeSignature: '6/8' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_body', issues: [{ path: 'timeSignature', message: 'Ballad songs can be 4/4 or 3/4.' }] });
    expect(metresMessage('urban')).toBe('Urban songs can be 4/4, 3/4 or 6/8.');
  });

  it('GET /api/genres lists the metres', async () => {
    const { genres } = (await (await fetch(`${h.url}/api/genres`)).json()) as { genres: { genre: string; metres: string[] }[] };
    expect(genres.find((g) => g.genre === 'urban')!.metres).toEqual(['4/4', '3/4', '6/8']);
    expect(genres.find((g) => g.genre === 'brightPop')!.metres).toEqual(['4/4']);
  });
});
