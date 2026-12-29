// From school to home: what Casperaki 64's accounts server asks MAKE about a pupil's work (make/schoolWork/internal.ts)
// and make·words's pieces kept in the brain for app logins (make/pieces/). The key and where a request comes from, that
// each id is the named login's or class's, the copy (songs and pieces, never class plays) and that it is made once per
// (key, item), the showcase's read-only view with a song's recording or the plain words why there is none, and the
// browser's shelf brought to the brain once.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import type { Accounts } from '../src/make/classPlays/accounts.js';
import { ClassPlayStore, keptLine, openClassPlaysDb } from '../src/make/classPlays/store.js';
import { createPiecesRouter } from '../src/make/pieces/route.js';
import { PieceStore } from '../src/make/pieces/store.js';
import { RenderService } from '../src/render/renderService.js';
import { openSongsStore } from '../src/store.js';

const KEY = 'k'.repeat(40);
const BRIDGE = { BRAIN_C64_ACCOUNTS_URL: 'http://127.0.0.1:9', BRAIN_C64_BRIDGE_KEY: KEY, BRAIN_C64_CLIENT_IP: 'socket', BRAIN_C64_URL: 'http://localhost:6464/c64' };
const AMY = 'p.amy-fox-01';
const BEN = 'p.ben-owl-02';
const MIA = 'c.mia-jay-07';
const NO_SCHOOLS: Accounts = { personOf: async () => null, classOf: async () => null };

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (stops.length) await stops.pop()!();
});

async function boot(opts: { renders?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'school-work-'));
  const playsFile = join(dir, 'plays.sqlite');
  const store = openSongsStore({ path: ':memory:' });
  const rendersDir = join(dir, 'renders');
  mkdirSync(rendersDir);
  const renders = opts.renders === false ? undefined : new RenderService({ rendersDir, emitScript: dir, renderBin: dir, stubSamplesDir: dir, sampleLibraryRoot: dir, mix: false, ffmpegBin: dir, nodeBin: dir, masteringBin: dir, masteringReferencesDir: dir });
  const app = createApp(loadConfig({ BRAIN_GATEWAY_LOGIN: '1', ...BRIDGE, BRAIN_CLASS_PLAYS_DB: playsFile } as NodeJS.ProcessEnv), { store, c64Accounts: NO_SCHOOLS, ...(renders ? { renders } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  // (Nothing is rendered here: the tools' paths only need to exist.)
  // A second connection to MAKE's database, as the brain's own pages would have written to it.
  const db = openClassPlaysDb(playsFile);
  stops.push(() => new Promise<void>((r) => server.close(() => { db.close(); store.close(); r(); })));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** A pupil's song, made as the pupil would (the gateway naming the login, as the bridge's user is the same). */
  const song = async (login: string, title: string) => {
    const r = await fetch(`${url}/api/songs/generate`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gateway-login': login }, body: JSON.stringify({ genre: 'brightPop', key: 'C', bpm: 120, seed: title.length, title }) });
    expect(r.status).toBe(201);
    const b = (await r.json()) as { id: string; project: { projectId: string } };
    return { songId: b.id, projectId: b.project.projectId };
  };
  /** Marks a song as rendered (its recording on disk), as the render service leaves it. */
  const rendered = (songId: string) => {
    mkdirSync(join(rendersDir, songId), { recursive: true });
    writeFileSync(join(rendersDir, songId, 'status.json'), JSON.stringify({ songId, state: 'done', queuedAt: 't' }));
    writeFileSync(join(rendersDir, songId, 'out.mp3'), Buffer.from('ID3-fake-mp3'));
  };
  const internal = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-c64-bridge-key': KEY }) => {
    const r = await fetch(url + path, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, type, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()).toString() };
  };
  const songsOf = async (login: string) => ((await (await fetch(`${url}/api/songs`, { headers: { 'x-gateway-login': login } })).json()) as { projects: { projectId: string; title: string }[] }).projects;
  return { url, song, rendered, internal, songsOf, pieces: new PieceStore(db), plays: new ClassPlayStore(db) };
}

const piece = (id: string, kind: 'stories' | 'books' | 'poems' | 'scripts', title: string, text: string, updatedAt = '2026-12-20T10:00:00.000Z') => ({ id, kind, title, text, updatedAt });

describe("the brain's internal calls for Casperaki 64's accounts server", { timeout: 30_000 }, () => {
  it('answer only on this computer with the bridge key', async () => {
    const b = await boot();
    expect((await b.internal('GET', `/internal/work-of?login=${AMY}`, undefined, {})).status).toBe(401);
    expect((await b.internal('GET', `/internal/work-of?login=${AMY}`, undefined, { 'x-c64-bridge-key': 'x'.repeat(40) })).status).toBe(401);
    // Through the gateway (which sets X-Forwarded-For on every visitor's request), even with the key: nothing here.
    expect((await b.internal('GET', `/internal/work-of?login=${AMY}`, undefined, { 'x-c64-bridge-key': KEY, 'x-forwarded-for': '198.51.100.7' })).status).toBe(404);
    expect((await b.internal('GET', `/internal/work-of?login=${AMY}`)).status).toBe(200);
    expect((await b.internal('GET', '/internal/work-of?login=c.mia-jay-07')).status).toBe(400);
    expect((await b.internal('GET', '/internal/nothing')).status).toBe(404);
  });

  it("list a pupil's own songs and pieces, never another pupil's or the class play", async () => {
    const b = await boot();
    const s = await b.song(AMY, 'Moon Rock');
    await b.song(BEN, 'Ben Song');
    b.pieces.put(AMY, piece('a1', 'poems', 'The Sea', 'waves'));
    b.pieces.put(AMY, piece('a2', 'scripts', '', 'INT. KITCHEN'));
    b.pieces.put(BEN, piece('b1', 'stories', 'Ben story', 'once'));
    b.plays.createPlay({ schoolId: 'hillside', classId: 'robins', title: 'Our Play', by: { login: 't.ann', name: 'Ann' }, scenes: [{ title: 'One', writers: [AMY] }] });
    const r = await b.internal('GET', `/internal/work-of?login=${AMY}`);
    expect(r.body.login).toBe(AMY);
    expect(r.body.items.map((i: { id: string; kind: string; title: string }) => [i.id, i.kind, i.title]).sort()).toEqual([
      ['piece:a1', 'poem', 'The Sea'],
      ['piece:a2', 'script', 'Untitled script'],
      [`song:${s.projectId}`, 'song', 'Moon Rock'],
    ]);
    expect(typeof r.body.items[0].updated).toBe('number');
    expect((await b.internal('GET', `/internal/work-of?login=p.nobody-00`)).body.items).toEqual([]);
  });

  it("copy a pupil's song and pieces into a child once per (key, item), leaving the school's as they are", async () => {
    const b = await boot();
    const s = await b.song(AMY, 'Moon Rock');
    b.pieces.put(AMY, piece('a1', 'poems', 'The Sea', 'waves'));
    const ids = [`song:${s.projectId}`, 'piece:a1'];
    const first = await b.internal('POST', '/internal/copy-work', { from: AMY, to: MIA, ids, key: 'letter:L1' });
    expect(first.status).toBe(200);
    const copied = first.body.copied as { id: string; newId: string }[];
    expect(copied.map((c) => c.id)).toEqual(ids);
    expect(copied[0]!.newId).toMatch(/^song:/u);
    expect(copied[0]!.newId).not.toBe(ids[0]);
    expect(copied[1]!.newId).toMatch(/^piece:[0-9a-f-]{36}$/u);
    // The child has them; the pupil still has hers.
    expect((await b.songsOf(MIA)).map((p) => [p.projectId, p.title])).toEqual([[copied[0]!.newId.slice(5), 'Moon Rock']]);
    expect((await b.songsOf(AMY)).map((p) => p.projectId)).toEqual([s.projectId]);
    expect(b.pieces.list(MIA).map((p) => [p.id, p.kind, p.title, p.text])).toEqual([[copied[1]!.newId.slice(6), 'poems', 'The Sea', 'waves']]);
    expect(b.pieces.list(AMY).map((p) => p.id)).toEqual(['a1']);
    // The same key again: the same new ids, nothing copied again.
    const again = await b.internal('POST', '/internal/copy-work', { from: AMY, to: MIA, ids: ['piece:a1'], key: 'letter:L1' });
    expect(again.body.copied).toEqual([copied[1]]);
    expect(b.pieces.list(MIA)).toHaveLength(1);
    // The copies change on their own: the child's poem changed leaves the pupil's alone.
    b.pieces.put(MIA, { ...b.pieces.list(MIA)[0]!, text: 'bigger waves' });
    expect(b.pieces.get(AMY, 'a1')!.text).toBe('waves');
    // The same key for another family is refused.
    expect((await b.internal('POST', '/internal/copy-work', { from: AMY, to: 'c.zed-cat-09', ids: ['piece:a1'], key: 'letter:L1' })).status).toBe(409);
  });

  it("refuse an id that is not the pupil's own, copying nothing, and anything that is not a copy to a child", async () => {
    const b = await boot();
    const s = await b.song(BEN, 'Ben Song');
    b.pieces.put(AMY, piece('a1', 'poems', 'The Sea', 'waves'));
    const id = b.plays.createPlay({ schoolId: 'hillside', classId: 'robins', title: 'Our Play', by: { login: 't.ann', name: 'Ann' }, scenes: [] });
    for (const bad of [`song:${s.projectId}`, 'piece:b1', `play:${id}`]) {
      const r = await b.internal('POST', '/internal/copy-work', { from: AMY, to: MIA, ids: ['piece:a1', bad], key: 'letter:L2' });
      expect(r.status).toBe(404);
    }
    expect(b.pieces.list(MIA)).toEqual([]);
    expect(await b.songsOf(MIA)).toEqual([]);
    for (const body of [
      { from: AMY, to: 'f.12', ids: ['piece:a1'], key: 'letter:L2' },
      { from: AMY, to: MIA, ids: [], key: 'letter:L2' },
      { from: AMY, to: MIA, ids: Array.from({ length: 201 }, () => 'piece:a1'), key: 'letter:L2' },
      { from: AMY, to: MIA, ids: ['piece:a1'] },
    ]) expect((await b.internal('POST', '/internal/copy-work', body)).status).toBe(400);
  });

  it('show a chosen item read-only: a piece, a class play without the lines that name pupils, a song with its recording or why not', async () => {
    const b = await boot();
    const s = await b.song(AMY, 'Moon Rock');
    b.pieces.put(AMY, piece('a1', 'poems', 'The Sea', 'waves'));
    const playId = b.plays.createPlay({ schoolId: 'hillside', classId: 'robins', title: 'Our Play', by: { login: 't.ann', name: 'Ann' }, scenes: [{ title: 'One', writers: [AMY] }, { title: 'Two', writers: [BEN] }] });
    const [one, two] = b.plays.scenes(playId);
    b.plays.saveText(playId, one!.id, `INT. KITCHEN\n\n${keptLine('Amy', 'Ben')}\n\nGRAN\nTea?`, 0, { login: AMY, name: 'Amy' });
    b.plays.saveText(playId, two!.id, 'EXT. GARDEN', 0, { login: BEN, name: 'Ben' });

    expect((await b.internal('GET', `/internal/showcase-item?id=piece:a1&owner=${AMY}`)).body).toEqual({ id: 'piece:a1', kind: 'poem', title: 'The Sea', text: 'waves', audio: null, audioWords: null });
    expect((await b.internal('GET', `/internal/showcase-item?id=piece:a1&owner=${BEN}`)).status).toBe(404);
    const play = await b.internal('GET', `/internal/showcase-item?id=play:${playId}&class=robins`);
    expect(play.body).toEqual({ id: `play:${playId}`, kind: 'play', title: 'Our Play', text: 'INT. KITCHEN\n\nGRAN\nTea?\n\nEXT. GARDEN', audio: null, audioWords: null });
    expect(JSON.stringify(play.body)).not.toMatch(/Amy|Ben/u);
    expect((await b.internal('GET', `/internal/showcase-item?id=play:${playId}&class=owls`)).status).toBe(404);
    expect((await b.internal('GET', `/internal/showcase-item?id=play:${playId}&owner=${AMY}`)).status).toBe(404);
    expect((await b.internal('GET', `/internal/class-work?class=robins`)).body).toEqual({ items: [{ id: `play:${playId}`, title: 'Our Play', kind: 'play', updated: expect.any(Number) }] });
    expect((await b.internal('GET', `/internal/class-work?class=owls`)).body).toEqual({ items: [] });

    const songAt = `/internal/showcase-item?id=song:${s.projectId}&owner=${AMY}`;
    expect((await b.internal('GET', songAt)).body).toEqual({ id: `song:${s.projectId}`, kind: 'song', title: 'Moon Rock', text: null, audio: 'not-rendered', audioWords: 'This song has not been made into a recording yet, so it cannot be played here.' });
    const audioAt = `/internal/showcase-audio?id=song:${s.projectId}&owner=${AMY}`;
    expect((await b.internal('GET', audioAt)).status).toBe(409);
    b.rendered(s.songId);
    expect((await b.internal('GET', songAt)).body).toMatchObject({ audio: 'ready', audioWords: null });
    const audio = await b.internal('GET', audioAt);
    expect([audio.status, audio.type, audio.body]).toEqual([200, 'audio/mpeg', 'ID3-fake-mp3']);
    expect((await b.internal('GET', `/internal/showcase-audio?id=song:${s.projectId}&owner=${BEN}`)).status).toBe(404);
  });

  it('say plainly that a song cannot be played where this brain makes no recordings', async () => {
    const b = await boot({ renders: false });
    const s = await b.song(AMY, 'Moon Rock');
    expect((await b.internal('GET', `/internal/showcase-item?id=song:${s.projectId}&owner=${AMY}`)).body).toMatchObject({ audio: 'not-rendered', audioWords: expect.stringMatching(/cannot make them/u) });
    expect((await b.internal('GET', `/internal/showcase-audio?id=song:${s.projectId}&owner=${AMY}`)).status).toBe(409);
  });
});

describe("make·words's pieces of an app login", () => {
  async function pieces(login: string | null) {
    const dir = mkdtempSync(join(tmpdir(), 'pieces-'));
    const store = new PieceStore(openClassPlaysDb(join(dir, 'plays.sqlite')));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (login) req.c64 = { login, schoolId: null, name: 'Amy', entitlements: { c64: true, casperaki: false, make: true } };
      next();
    });
    let t = 0;
    app.use(createPiecesRouter({ pieces: store, now: () => new Date(Date.UTC(2026, 11, 29, 12, 0, t++)) }));
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    stops.push(() => new Promise<void>((r) => server.close(() => r())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/make/pieces`;
    return async (method: string, path = '', body?: unknown) => {
      const r = await fetch(base + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: r.status === 204 ? null : await r.json() };
    };
  }

  it('are kept, changed and deleted for the login, and its kind stays', async () => {
    const call = await pieces(AMY);
    expect((await call('GET')).body).toEqual({ pieces: [] });
    expect((await call('PUT', '/a1', { kind: 'poems', title: 'The Sea', text: 'waves' })).body.piece).toMatchObject({ id: 'a1', kind: 'poems', updatedAt: '2026-12-29T12:00:00.000Z' });
    expect((await call('PUT', '/a1', { kind: 'poems', title: 'The Sea', text: 'waves and foam' })).status).toBe(200);
    expect((await call('PUT', '/a1', { kind: 'stories', title: 'The Sea', text: 'x' })).status).toBe(409);
    expect((await call('PUT', '/a 1', { kind: 'poems', title: '', text: '' })).status).toBe(400);
    expect((await call('GET')).body.pieces.map((p: { text: string }) => p.text)).toEqual(['waves and foam']);
    expect((await call('DELETE', '/a1')).status).toBe(204);
    expect((await call('DELETE', '/a1')).status).toBe(404);
  });

  it("bring the browser's shelf here once: importing again, after a reload partway, adds nothing twice", async () => {
    const call = await pieces(AMY);
    const shelf = [piece('a1', 'poems', 'The Sea', 'waves'), piece('a2', 'scripts', 'Play', 'INT.', '2026-12-21T10:00:00.000Z')];
    // A reload after the first piece only had gone.
    expect((await call('POST', '/import', { pieces: shelf.slice(0, 1) })).body.added).toBe(1);
    const all = await call('POST', '/import', { pieces: shelf });
    expect(all.body.added).toBe(1);
    expect(all.body.pieces).toEqual([shelf[1], shelf[0]]);
    // Once more (the browser's copy was not cleared yet), and a piece changed here since: kept as it is here.
    await call('PUT', '/a1', { kind: 'poems', title: 'The Sea', text: 'changed here' });
    const third = await call('POST', '/import', { pieces: shelf });
    expect(third.body.added).toBe(0);
    expect(third.body.pieces.map((p: { id: string; text: string }) => [p.id, p.text])).toEqual([['a1', 'changed here'], ['a2', 'INT.']]);
  });

  it("are not for other sign-ins, which keep their writing in the browser", async () => {
    const call = await pieces(null);
    expect((await call('GET')).status).toBe(403);
    expect((await call('POST', '/import', { pieces: [] })).status).toBe(403);
  });
});
