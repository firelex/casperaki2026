// POST /api/schools/piano-exercise: an exercise's notes as a one-track song on the concert grand.

import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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

describe('POST /api/schools/piano-exercise', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('returns a one-track song with the notes at their dynamics, and the piano name', async () => {
    const res = await post(`${h.url}/api/schools/piano-exercise`, {
      bpm: 80,
      meter: 3,
      notes: [{ pitch: 60, start: 0, length: 1, dynamic: 'p' }, { pitch: 64, start: 3, length: 1, dynamic: 'f' }],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { song: { bpm: number; timeSignature?: string; instrumentDefinitions: unknown[]; arrangement: Record<string, { overrides: Record<string, { bars: { notes: Record<string, { velocity: number }[]> }[] }> }> }; pianoName: string };
    expect(body.song.bpm).toBe(80);
    expect(body.song.instrumentDefinitions).toHaveLength(1);
    expect(body.pianoName.length).toBeGreaterThan(0);
    const bars = body.song.arrangement['exercise']!.overrides['Keys']!.bars;
    // a meter of 3 is a 3/4 song: beat 3 is the next bar's first beat
    expect(body.song.timeSignature).toBe('3/4');
    expect(bars[0]!.notes['0.0']![0]!.velocity).toBe(50);
    expect(bars[1]!.notes['0.0']![0]!.velocity).toBe(100);
  });

  it('refuses a missing bpm, naming it', async () => {
    const res = await post(`${h.url}/api/schools/piano-exercise`, { meter: 4, notes: [{ pitch: 60, start: 0, length: 1 }] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/bpm/);
  });

  it('refuses a pitch outside the piano, naming it', async () => {
    const res = await post(`${h.url}/api/schools/piano-exercise`, { bpm: 80, meter: 4, notes: [{ pitch: 10, start: 0, length: 1 }] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/pitch 10/);
  });

  it('refuses an exercise past 64 bars', async () => {
    const res = await post(`${h.url}/api/schools/piano-exercise`, { bpm: 80, meter: 4, notes: [{ pitch: 60, start: 300, length: 1 }] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toMatch(/notes\.0\.start/);
  });
});

describe('POST /api/schools/drum-exercise', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('returns a song with only a Drums track', async () => {
    const res = await post(`${h.url}/api/schools/drum-exercise`, { bpm: 80, bars: 1, hits: [{ pitch: 36, start: 0 }, { pitch: 38, start: 1 }] });
    expect(res.status).toBe(200);
    const { song } = (await res.json()) as { song: { instrumentDefinitions: { name: string }[] } };
    expect(song.instrumentDefinitions.map((d) => d.name)).toEqual(['Drums']);
  });

  it('refuses an unknown drum and a hit after the last bar, naming them', async () => {
    const message = async (body: unknown) => {
      const res = await post(`${h.url}/api/schools/drum-exercise`, body);
      expect(res.status).toBe(400);
      return ((await res.json()) as { message: string }).message;
    };
    expect(await message({ bpm: 80, bars: 1, hits: [{ pitch: 99, start: 0 }] })).toMatch(/hits\[0\]\.pitch 99/);
    expect(await message({ bpm: 80, bars: 1, hits: [{ pitch: 36, start: 4 }] })).toMatch(/hits\[0\]\.start/);
  });
});
