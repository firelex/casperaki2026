// One address per song, the last 20 versions, going back (docs/superpowers/specs/2026-12-11-stable-song-address-design.md;
// owner 2026-12-11: "Can we not stay on a song?", "Maybe we only keep the last 20").

import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { KEPT_VERSIONS, openSongsStore, type SongsStore } from '../src/store.js';

let url = '';
let store: SongsStore;
let stop: () => Promise<void>;

beforeEach(async () => {
  store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); }));
});
afterEach(async () => stop());

const json = async (path: string, init?: { method: string; body: unknown }) => {
  const res = await fetch(`${url}${path}`, init ? { method: init.method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) } : undefined);
  return { status: res.status, body: (await res.json()) as any };
};

/** A new empty song, then `saves` edits of it (each its own version: another tempo). */
async function songWithSaves(saves: number) {
  const made = await json('/api/songs/empty', { method: 'POST', body: { genre: 'brightPop', key: 'C', bpm: 100 } });
  expect(made.status).toBe(201);
  const ids: string[] = [made.body.id];
  let song = made.body.song;
  for (let i = 1; i <= saves; i++) {
    song = { ...song, bpm: 100 + i };
    const saved = await json(`/api/songs/${ids.at(-1)}`, { method: 'PUT', body: { song } });
    expect(saved.status).toBe(200);
    ids.push(saved.body.id);
  }
  return { projectId: made.body.project.projectId as string, ids };
}

describe('a song keeps one address', () => {
  it('through every save; an old version\'s address finds the song as it is now', async () => {
    const { projectId, ids } = await songWithSaves(3);
    expect(projectId).toMatch(/^[0-9a-f]{16}$/u);
    const now = await json(`/api/projects/${projectId}`);
    expect(now.body.id).toBe(ids.at(-1));
    expect(now.body.project.projectId).toBe(projectId);
    const old = await json(`/api/projects/${ids[0]}`);
    expect(old.body.id).toBe(ids.at(-1));
    expect(old.body.project.projectId).toBe(projectId);
    expect((await json('/api/projects/0000000000000000')).status).toBe(404);
    // a save over a version the song has moved on from is refused, saying why
    const stale = await json(`/api/songs/${ids[0]}`, { method: 'PUT', body: { song: now.body.song } });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toMatch(/changed elsewhere/u);
  });
});

describe('the kept versions', () => {
  it(`are the last ${KEPT_VERSIONS}, newest first; older ones are deleted`, async () => {
    const { projectId, ids } = await songWithSaves(KEPT_VERSIONS + 2);
    const list = await json(`/api/projects/${projectId}/versions`);
    expect(list.body.current).toBe(ids.at(-1));
    expect(list.body.versions.map((v: { songId: string }) => v.songId)).toEqual(ids.slice(-KEPT_VERSIONS).reverse());
    expect(list.body.versions[0].label).toBe('edit');
    // created + 22 saves: the first three go
    expect(store.get(ids[2]!)).toBeUndefined();
    expect(store.get(ids[3]!)).toBeDefined();
    // an address of a deleted version no longer finds the song
    expect((await json(`/api/projects/${ids[0]}`)).status).toBe(404);
  });

  it('are not deleted while a task names them', async () => {
    const { ids } = await songWithSaves(1);
    store.insertTask({ id: 'task-1', ownerId: 'anonymous', songId: null, kind: 'castingSoundtrack', input: JSON.stringify({ songId: ids[0] }), startedAt: new Date().toISOString() });
    let song = (await json(`/api/projects/${ids[1]}`)).body.song;
    let at = ids[1]!;
    for (let i = 0; i < KEPT_VERSIONS + 1; i++) {
      song = { ...song, bpm: 130 + i };
      at = (await json(`/api/songs/${at}`, { method: 'PUT', body: { song } })).body.id;
    }
    expect(store.get(ids[0]!)).toBeDefined();
    expect(store.get(ids[1]!)).toBeUndefined();
  });

  it('go back: the version becomes the newest, and going back is in the history', async () => {
    const { projectId, ids } = await songWithSaves(2);
    const back = await json(`/api/projects/${projectId}/back`, { method: 'POST', body: { songId: ids[0] } });
    expect(back.status).toBe(200);
    expect(back.body.id).toBe(ids[0]);
    expect((await json(`/api/projects/${projectId}`)).body.id).toBe(ids[0]);
    const list = await json(`/api/projects/${projectId}/versions`);
    expect(list.body.versions[0]).toMatchObject({ songId: ids[0], label: expect.stringMatching(/^back:/u) });
    expect(list.body.versions).toHaveLength(4);
    expect((await json(`/api/projects/${projectId}/back`, { method: 'POST', body: { songId: ids[0] } })).status).toBe(409);
    expect((await json(`/api/projects/${projectId}/back`, { method: 'POST', body: { songId: '0000000000000000' } })).status).toBe(404);
  });

  it('go with the song when it is deleted', async () => {
    const { projectId, ids } = await songWithSaves(2);
    expect((await fetch(`${url}/api/songs/${ids.at(-1)}`, { method: 'DELETE' })).status).toBe(204);
    for (const id of ids) expect(store.get(id)).toBeUndefined();
    expect(store.listVersions(projectId)).toEqual([]);
  });
});
