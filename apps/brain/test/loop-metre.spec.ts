// Loops carry a metre (task 7 of docs/superpowers/plans/2026-12-19-three-four-six-eight): adding a loop of another
// metre than the song's through Change sound, Add sound or a transition's sound is refused with
// "This loop is in 4/4; this song is in 3/4."; the sound lists say each loop's metre.
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadValidatedCatalog } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';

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
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })),
  };
}

const fixture = (name: string): Song =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../packages/song-schema/test/fixtures/metre/${name}.json`, import.meta.url)), 'utf8')) as Song;
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const rowOf = (lowLevel: string) => {
  const row = loadValidatedCatalog().entries.find((e) => e.lowLevel.startsWith(lowLevel));
  if (!row) throw new Error(`the catalogue has no ${lowLevel} row`);
  return row;
};

describe('a loop of another metre is refused', () => {
  let h: Harness;
  beforeAll(async () => { h = await boot(); });
  afterAll(async () => { await h.stop(); });
  const waltz = fixture('waltz-3-4');

  it('Change sound on the waltz with a 4/4 percussion loop: 400 with the message', async () => {
    const r = await post(`${h.url}/api/tracks/edit`, { song: waltz, op: { kind: 'changeSound', track: 'Keys', soundId: rowOf('percussionLoops').id } });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'loop_metre', message: 'This loop is in 4/4; this song is in 3/4.' });
  });

  it('a percussion fill chosen for a waltz section: 400 with the message', async () => {
    const r = await post(`${h.url}/api/transitions/set`, {
      song: waltz, segments: [waltz.songStructure[0]!.name], type: 'percussionBreaksFills', placement: 'midSegment', on: true, soundId: rowOf('percussionBreaksFills').id,
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'loop_metre', message: 'This loop is in 4/4; this song is in 3/4.' });
  });

  it('the sound lists give each loop its metre, and no metre to sounds that are no loop', async () => {
    const list = async (q: string) => ((await (await fetch(`${h.url}/api/sounds?${q}`)).json()) as { items: { timeSignature: string | null }[] }).items;
    const fills = await list('transition=percussionBreaksFills&limit=20');
    expect(fills.length).toBeGreaterThan(0);
    expect(new Set(fills.map((s) => s.timeSignature))).toEqual(new Set(['4/4']));
    const loops = await list('family=percussionLoops&limit=20');
    expect(new Set(loops.map((s) => s.timeSignature))).toEqual(new Set(['4/4']));
    const keys = await list('family=keys&limit=20');
    expect(new Set(keys.map((s) => s.timeSignature))).toEqual(new Set([null]));
  });
});
