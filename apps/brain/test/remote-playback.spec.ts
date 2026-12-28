// Playback from another brain (src/render/remotePlayback.ts). The brain with the sample library answers other
// brains that send BRAIN_PLAYBACK_KEY on exactly POST /api/playback, samples and stubs; a brain with
// BRAIN_PLAYBACK_FROM forwards those routes (and a saved song's playback) to it. Both brains here are real ones on
// random ports, signed in by the gateway login (X-Gateway-Login); the "library" is the fake playback service.

import express, { type Express } from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { orchestrate } from '@casperaki/arrangement';
import { canonicalStringifySong, parseSong, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { fakePlayback } from './fakePlayback.js';

// The key check must compare in constant time: node:crypto's timingSafeEqual, watched.
const crypto = vi.hoisted(() => ({ timingSafeEqualCalls: 0 }));
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return {
    ...actual,
    timingSafeEqual: (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
      crypto.timingSafeEqualCalls += 1;
      return actual.timingSafeEqual(a, b);
    },
  };
});

const KEY = 'k'.repeat(40);
// A small mix config the Pro-mode mix can be applied to.
const MIX_CONFIG = JSON.stringify({
  constants: { masterVolumeDb: -1, transitionsTrimDb: -10 },
  typeToFxGroup: {},
  instrumentTargetVolume: [],
  instrumentFxSends: {},
  laneSendOverrides: { byType: [], byGroupGenre: [] },
  rackChains: [],
});
const KEY_HEADER = 'x-casperaki-playback-key';

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const s of stops.splice(0).reverse()) await s();
});

async function listen(app: Express): Promise<string> {
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  stops.push(() => new Promise<void>((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

interface Brain { url: string; store: SongsStore; mixConfig: string }

/** A brain with the (fake) sample library; `seen` gets every request that reaches it. */
async function remoteBrain(env: Record<string, string>, seen: Array<{ method: string; path: string; body: unknown; key: unknown }> = []): Promise<Brain> {
  const store = openSongsStore({ path: ':memory:' });
  stops.push(async () => store.close());
  const playback = fakePlayback({ mixConfig: MIX_CONFIG });
  const brain = createApp(loadConfig({ BRAIN_GATEWAY_LOGIN: '1', ...env } as NodeJS.ProcessEnv), { store, playback });
  const outer = express();
  outer.use(express.json({ limit: '16mb' }));
  outer.use((req, _res, next) => { seen.push({ method: req.method, path: req.path, body: req.body, key: req.headers[KEY_HEADER] }); next(); });
  outer.use(brain);
  return { url: await listen(outer), store, mixConfig: playback.mixConfig };
}

/** A brain without a library that forwards playback to `from`. */
async function localBrain(from: string, key = KEY): Promise<Brain> {
  const store = openSongsStore({ path: ':memory:' });
  stops.push(async () => store.close());
  const app = createApp(loadConfig({ BRAIN_GATEWAY_LOGIN: '1', BRAIN_PLAYBACK_FROM: from, BRAIN_PLAYBACK_KEY: key } as NodeJS.ProcessEnv), { store });
  return { url: await listen(app), store, mixConfig: '' };
}

const song = (seed = 'remote-playback') => orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed }) as unknown as Song;
const post = (body: unknown, headers: Record<string, string> = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const withKey = (key = KEY) => ({ [KEY_HEADER]: key });
const as = (login: string) => ({ 'x-gateway-login': login });

interface Payload { songId: string; samples: Array<{ url: string }>; stubs: string[]; mixConfig: string; dryVocals: boolean }

describe('playback for other brains (BRAIN_PLAYBACK_KEY)', () => {
  it('lets the key through the sign-in check on exactly POST /api/playback, samples and stubs', async () => {
    const remote = await remoteBrain({ BRAIN_PLAYBACK_KEY: KEY });
    const before = crypto.timingSafeEqualCalls;
    const res = await fetch(`${remote.url}/api/playback`, post({ song: song() }, withKey()));
    expect(res.status).toBe(200);
    expect(crypto.timingSafeEqualCalls).toBeGreaterThan(before);
    const pb = (await res.json()) as Payload;
    expect(pb.samples.length).toBeGreaterThan(0);
    const sample = await fetch(remote.url + pb.samples[0]!.url, { headers: withKey() });
    expect(sample.status).toBe(200);
    expect(sample.headers.get('content-type')).toBe('audio/ogg');
    const stub = await fetch(remote.url + pb.stubs[0]!, { headers: withKey() });
    expect(stub.status).toBe(200);

    // Nothing else opens with the key: the songs, a saved song's playback, other routes.
    for (const path of ['/api/songs', `/api/songs/${pb.songId}/playback`, '/api/auth/me', '/api/playback/', '/API/PLAYBACK']) {
      expect((await fetch(remote.url + path, { headers: withKey() })).status, path).toBe(401);
    }
    expect((await fetch(`${remote.url}/api/songs/generate`, post({ genre: 'edm', key: 'A', bpm: 124, seed: 'x' }, withKey()))).status).toBe(401);
  });

  it('answers 401 for a wrong or missing key, as for anyone not signed in', async () => {
    const remote = await remoteBrain({ BRAIN_PLAYBACK_KEY: KEY });
    const pb = (await (await fetch(`${remote.url}/api/playback`, post({ song: song() }, withKey()))).json()) as Payload;
    for (const headers of [{}, withKey('w'.repeat(40)), withKey(`${KEY}x`), withKey('')]) {
      expect((await fetch(`${remote.url}/api/playback`, post({ song: song() }, headers))).status).toBe(401);
      expect((await fetch(remote.url + pb.samples[0]!.url, { headers })).status).toBe(401);
      expect((await fetch(remote.url + pb.stubs[0]!, { headers })).status).toBe(401);
    }
    // A signed-in user still plays as before.
    expect((await fetch(`${remote.url}/api/playback`, post({ song: song() }, as('local')))).status).toBe(200);
  });

  it('opens nothing when BRAIN_PLAYBACK_KEY is not set', async () => {
    const remote = await remoteBrain({});
    expect((await fetch(`${remote.url}/api/playback`, post({ song: song() }, withKey()))).status).toBe(401);
  });

  it('refuses a short key, and a key without a sample library to serve', () => {
    expect(() => loadConfig({ BRAIN_PLAYBACK_KEY: 'short' } as NodeJS.ProcessEnv)).toThrow(/at least 32 characters/u);
    const store = openSongsStore({ path: ':memory:' });
    try {
      expect(() => createApp(loadConfig({ BRAIN_PLAYBACK_KEY: KEY } as NodeJS.ProcessEnv), { store })).toThrow(/CASPERAKI_SAMPLE_LIBRARY_ROOT/u);
    } finally {
      store.close();
    }
  });
});

describe('playback forwarded to another brain (BRAIN_PLAYBACK_FROM)', () => {
  it('forwards POST /api/playback with the key and returns the remote\'s answer', async () => {
    const seen: Array<{ method: string; path: string; body: unknown; key: unknown }> = [];
    const remote = await remoteBrain({ BRAIN_PLAYBACK_KEY: KEY }, seen);
    const local = await localBrain(remote.url);
    const body = { song: song(), dry: true };
    const res = await fetch(`${local.url}/api/playback`, post(body, as('local')));
    expect(res.status).toBe(200);
    const pb = (await res.json()) as Payload;
    const direct = (await (await fetch(`${remote.url}/api/playback`, post(body, withKey()))).json()) as Payload;
    expect(pb).toEqual(direct);
    expect(pb.dryVocals).toBe(true);
    // The URLs stay relative: the browser asks this brain for the sounds.
    expect(pb.samples[0]!.url).toMatch(/^\/api\/playback\/samples\/[0-9a-f]{24}\.ogg$/u);
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/api/playback', key: KEY });
    expect(JSON.parse(JSON.stringify(seen[0]!.body))).toEqual(JSON.parse(JSON.stringify(body)));

    // Still behind this brain's sign-in.
    expect((await fetch(`${local.url}/api/playback`, post(body))).status).toBe(401);
    // The remote's answer about the request itself comes back as it is.
    const bad = await fetch(`${local.url}/api/playback`, post({ song: { not: 'a song' } }, as('local')));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('invalid_song');
  });

  it('forwards a saved song\'s playback with the owner check and the project\'s Pro-mode mix', async () => {
    const seen: Array<{ method: string; path: string; body: unknown; key: unknown }> = [];
    const remote = await remoteBrain({ BRAIN_PLAYBACK_KEY: KEY }, seen);
    const local = await localBrain(remote.url);
    const s = parseSong(song('remote-saved'));
    const canonical = canonicalStringifySong(s, 2);
    const { createHash } = await vi.importActual<typeof import('node:crypto')>('node:crypto');
    const hash = createHash('sha256').update(canonical, 'utf8').digest('hex');
    const id = hash.slice(0, 16);
    const now = new Date().toISOString();
    local.store.put({ id, song: s, canonical, hash, createdAt: now });
    local.store.upsertProject({ ownerId: 'gateway:local', songId: id, title: 'Saved', createdAt: now, updatedAt: now });
    const lane = s.instrumentDefinitions[0]!.name;
    const mixOverrides = { lanes: { [lane]: { volumeDb: -4 } } };
    expect(local.store.setProjectMix({ ownerId: 'gateway:local', songId: id, mixOverrides, updatedAt: now })).toBe(true);

    const res = await fetch(`${local.url}/api/songs/${id}/playback?dry=1`, { headers: as('local') });
    expect(res.status).toBe(200);
    const pb = (await res.json()) as Payload;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/api/playback', key: KEY, body: { mixOverrides, dry: true } });
    expect(canonicalStringifySong(parseSong((seen[0]!.body as { song: unknown }).song), 2)).toBe(canonical);
    expect(pb.dryVocals).toBe(true);
    // The mix the brain with the library makes of the project's changes (not its standard one).
    const direct = (await (await fetch(`${remote.url}/api/playback`, post({ song: JSON.parse(canonical), mixOverrides, dry: true }, withKey()))).json()) as Payload;
    expect(pb).toEqual(direct);
    expect(pb.mixConfig).not.toBe(remote.mixConfig);

    // Without the Dry switch: the saved song's own id, as the brain with the library answers it.
    const plain = (await (await fetch(`${local.url}/api/songs/${id}/playback`, { headers: as('local') })).json()) as Payload;
    expect(plain.songId).toBe(id);
    expect((seen[2]!.body as { dry?: unknown }).dry).toBeUndefined();

    // Another user's song: 404 here, and the remote is not asked.
    expect((await fetch(`${local.url}/api/songs/${id}/playback`, { headers: as('someone-else') })).status).toBe(404);
    expect(seen).toHaveLength(3);
  });

  it('forwards samples and stubs, with their content type and cache headers', async () => {
    const remote = await remoteBrain({ BRAIN_PLAYBACK_KEY: KEY });
    const local = await localBrain(remote.url);
    const pb = (await (await fetch(`${local.url}/api/playback`, post({ song: song() }, as('local')))).json()) as Payload;
    for (const path of [pb.samples[0]!.url, pb.stubs[0]!]) {
      const here = await fetch(local.url + path, { headers: as('local') });
      const there = await fetch(remote.url + path, { headers: withKey() });
      expect(here.status, path).toBe(200);
      expect(here.headers.get('content-type')).toBe('audio/ogg');
      expect(here.headers.get('cache-control')).toBe(there.headers.get('cache-control'));
      expect(Buffer.from(await here.arrayBuffer())).toEqual(Buffer.from(await there.arrayBuffer()));
    }
    expect((await fetch(local.url + pb.stubs[0]!)).status).toBe(401);
    // Unknown sounds: 404 (the remote's, or this brain's for a name that is not one).
    expect((await fetch(`${local.url}/api/playback/samples/${'0'.repeat(24)}.ogg`, { headers: as('local') })).status).toBe(404);
    expect((await fetch(`${local.url}/api/playback/stubs/nope.ogg`, { headers: as('local') })).status).toBe(404);
  });

  it('answers 502 naming the remote and its status when the remote fails or refuses the key', async () => {
    const failing = express();
    failing.post('/api/playback', (_req, res) => res.status(500).json({ error: 'playback_failed', message: 'the lowering broke' }));
    failing.get('/api/playback/stubs/:name', (_req, res) => res.status(503).json({ error: 'playback_not_configured' }));
    const failingUrl = await listen(failing);
    const local = await localBrain(failingUrl);
    const res = await fetch(`${local.url}/api/playback`, post({ song: song() }, as('local')));
    expect(res.status).toBe(502);
    const err = (await res.json()) as { error: string; message: string; remoteStatus: number };
    expect(err.error).toBe('remote_playback_failed');
    expect(err.remoteStatus).toBe(500);
    expect(err.message).toContain(failingUrl);
    expect(err.message).toContain('answered 500');
    expect(err.message).toContain('the lowering broke');
    const stub = await fetch(`${local.url}/api/playback/stubs/kick.ogg`, { headers: as('local') });
    expect(stub.status).toBe(502);
    expect(((await stub.json()) as { message: string }).message).toContain('answered 503');

    // A wrong key: the remote's 401 is this brain's configuration problem, not the user's sign-in.
    const remote = await remoteBrain({ BRAIN_PLAYBACK_KEY: KEY });
    const wrongKey = await localBrain(remote.url, 'w'.repeat(40));
    const refused = await fetch(`${wrongKey.url}/api/playback`, post({ song: song() }, as('local')));
    expect(refused.status).toBe(502);
    expect(((await refused.json()) as { remoteStatus: number }).remoteStatus).toBe(401);
  });

  it('answers 502 when the remote cannot be reached', async () => {
    const gone = express();
    const goneUrl = await listen(gone);
    await stops.pop()!(); // closed again: nothing listens there now
    const local = await localBrain(goneUrl);
    const res = await fetch(`${local.url}/api/playback`, post({ song: song() }, as('local')));
    expect(res.status).toBe(502);
    const { message } = (await res.json()) as { message: string };
    expect(message).toContain(goneUrl);
    expect(message).toContain('could not be reached');
    expect(message).not.toContain(KEY);
    expect((await fetch(`${local.url}/api/playback/samples/${'0'.repeat(24)}.ogg`, { headers: as('local') })).status).toBe(502);
  });

  it('refuses settings that do not go together', () => {
    const store = openSongsStore({ path: ':memory:' });
    try {
      const boot = (env: Record<string, string>) => () => createApp(loadConfig(env as NodeJS.ProcessEnv), { store });
      expect(boot({ BRAIN_PLAYBACK_FROM: 'http://datigator:16500' })).toThrow(/BRAIN_PLAYBACK_FROM needs BRAIN_PLAYBACK_KEY/u);
      expect(boot({ BRAIN_PLAYBACK_FROM: 'http://datigator:16500', BRAIN_PLAYBACK_KEY: KEY, CASPERAKI_SAMPLE_LIBRARY_ROOT: '/library' })).toThrow(/both set/u);
      expect(() => loadConfig({ BRAIN_PLAYBACK_FROM: 'not a url', BRAIN_PLAYBACK_KEY: KEY } as NodeJS.ProcessEnv)).toThrow();
      expect(() => createApp(loadConfig({ BRAIN_PLAYBACK_FROM: 'http://datigator:16500', BRAIN_PLAYBACK_KEY: KEY } as NodeJS.ProcessEnv), { store, playback: fakePlayback() })).toThrow(/both set/u);
    } finally {
      store.close();
    }
  });
});
