// A hummed chorus is a common-time melody (8 bars of four beats, a chord each half bar: the hum service's beat tracker
// counts four-beat bars and the chord fitter is trained on them). A hum song whose genre draws 3/4 or 6/8 is refused up
// front, plainly, before anything is stored (task 14 of docs/superpowers/plans/2026-12-19-three-four-six-eight).
//
// No genre draws another metre yet, so the arrangement's freshGenerateParams is wrapped here to give the ballad 3/4 for
// hum songs, as a genre listing metres in its recipe would.
import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Transcription } from '../src/hum/fit.js';
import { createHumRouter } from '../src/routes/hum.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

vi.mock('@casperaki/arrangement', async (importOriginal) => {
  const real = await importOriginal<typeof import('@casperaki/arrangement')>();
  return {
    ...real,
    freshGenerateParams: (p: Parameters<typeof real.freshGenerateParams>[0]) => {
      const fresh = real.freshGenerateParams(p);
      return p.genre === 'ballad' && String(p.seed).startsWith('hum-') ? { ...fresh, timeSignature: '3/4' as const } : fresh;
    },
  };
});

const HERE = dirname(fileURLToPath(import.meta.url));
const TRANSCRIPTION = JSON.parse(readFileSync(join(HERE, 'fixtures', 'hum-transcription.json'), 'utf8')) as Transcription;

describe('POST /api/hum/song in a genre that draws 3/4', () => {
  let url = '';
  let store: SongsStore;
  let stop: () => Promise<void>;

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = String(input);
    if (u.endsWith('/transcribe')) return new Response(JSON.stringify(TRANSCRIPTION), { status: 200 });
    if (u.endsWith('/complete')) {
      const body = JSON.parse(String(init!.body)) as { keepBars: number[]; totalBars: number };
      const notes = [];
      for (let beat = body.keepBars.length * 4; beat < body.totalBars * 4; beat += 2) notes.push({ beat, midi: 64 + (beat % 5), duration: 2 });
      return new Response(JSON.stringify({ completions: [{ notes, score: {} }], tookMs: 5 }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${u}`);
  }) as typeof fetch;

  beforeEach(async () => {
    store = openSongsStore({ path: ':memory:' });
    const app = express();
    app.use(express.json());
    app.use(createHumRouter({ humServiceUrl: 'http://hum.test', amtServiceUrl: 'http://amt.test', humLabDir: mkdtempSync(join(tmpdir(), 'hum-metre-')), store, fetchImpl: fakeFetch, now: () => '2026-12-19T22:00:00.000Z' }));
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => {
      const s = app.listen(0, '127.0.0.1', () => r(s));
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    stop = () => new Promise<void>((r) => server.close(() => (store.close(), r())));
  });
  afterEach(() => stop());

  it('is refused (400) saying why, and nothing is stored', async () => {
    const a = (await (await fetch(`${url}/api/hum/analyse?mode=free`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: new Uint8Array([1, 2, 3]) })).json()) as { id: string };
    expect((await fetch(`${url}/api/hum/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysisId: a.id, alternative: 0 }) })).status).toBe(200);
    const r = await fetch(`${url}/api/hum/song`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysisId: a.id, alternative: 0, genre: 'ballad' }) });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({
      error: 'hum_metre',
      step: 'building the song',
      message: 'A hummed melody is in 4/4 (8 bars of four beats), but this Ballad song would be in 3/4. Pick another style.',
    });
    expect(store.listProjectSongIds()).toEqual([]);
  });

  it('a hum start names no other metre than 4/4: 3/4 or 6/8 is refused (400 hum_metre), 4/4 is fine', async () => {
    const a = (await (await fetch(`${url}/api/hum/analyse?mode=free`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: new Uint8Array([1, 2, 3]) })).json()) as { id: string };
    expect((await fetch(`${url}/api/hum/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysisId: a.id, alternative: 0 }) })).status).toBe(200);
    const song = (timeSignature: string) => fetch(`${url}/api/hum/song`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysisId: a.id, alternative: 0, genre: 'urban', timeSignature }) });
    const r = await song('6/8');
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({
      error: 'hum_metre',
      step: 'building the song',
      message: 'A hummed melody is in 4/4 (8 bars of four beats): a hummed song cannot be in 6/8.',
    });
    expect((await song('3/4')).status).toBe(400);
    expect((await song('5/4')).status).toBe(400);
    expect(store.listProjectSongIds()).toEqual([]);
    expect((await song('4/4')).status).toBe(201);
  }, 60_000);
});
