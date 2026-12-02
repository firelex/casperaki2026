import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
// Pro-mode mix: saving a song's mix changes, playback with them, edits that
// remove a track, and the suggestions page's per-genre summary.

import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { fakePlayback } from './fakePlayback.js';
import { settled } from './settled.js';
import type { Express } from 'express';

// Every sound type routes to a bus (as in the real config); the rest is small.
const REAL_ROUTES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../../../casperaki_engine/config/mix-config.json', import.meta.url)), 'utf8')) as { typeToFxGroup: Record<string, string> }).typeToFxGroup;
const MIX_CONFIG = JSON.stringify({
  constants: { masterVolumeDb: -1, transitionsTrimDb: -10 },
  typeToFxGroup: REAL_ROUTES,
  instrumentTargetVolume: [],
  instrumentFxSends: { drums: { reverb: -25, delay: -100, chorus: -100 } },
  laneSendOverrides: { byType: [], byGroupGenre: [] },
  rackChains: [{ bus: 'bass', plugins: [{ factory: 'makeConsole8SubIn', params: [] }, { factory: 'makeLogical4', params: [0.1, 0.2, 0.3, 0.4, 1] }] }],
});

interface Harness { url: string; app: Express; store: SongsStore; mixPath: string; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store = openSongsStore({ path: ':memory:' });
  const playback = fakePlayback({ mixConfig: MIX_CONFIG });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store, playback });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    app,
    store,
    mixPath: (playback as unknown as { config: { mixConfigPath: string } }).config.mixConfigPath,
    stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })),
  };
}

const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function generate(h: Harness, opts: { genre: string; seed: string } = { genre: 'edm', seed: 'mix-spec' }) {
  const res = await fetch(`${h.url}/api/songs/generate`, json('POST', { genre: opts.genre, key: 'A', bpm: 124, seed: opts.seed }));
  expect(res.status).toBe(201);
  return settled<{ id: string; song: { instrumentDefinitions: { name: string; lowLevelType?: string; type?: string }[] } }>(h.url, h.app);
}

/** A song with two lead synth tracks of the same sound type. */
// A song with two tracks of one type: Bright Pop's own picker (2026-12-02) never doubles a type, Schlager's legacy roster does.
const TWO_OF_A_TYPE = { genre: 'schlager', seed: 'dup-0' };

describe('Pro-mode mix', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('saves a song\'s mix, plays it back with it, and resets it', async () => {
    const { id, song } = await generate(h);
    const lane = song.instrumentDefinitions[0]!.name;
    const mix = { lanes: { [lane]: { volumeDb: -4, reverb: -18 } }, buses: { bass: { '1': [0.5, 0.2, 0.3, 0.4, 1] } } };
    const saved = await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: mix }));
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { project: { mixOverrides: unknown } }).project.mixOverrides).toEqual(mix);

    const play = (await (await fetch(`${h.url}/api/songs/${id}/playback`)).json()) as { mixConfig: string };
    const cfg = JSON.parse(play.mixConfig);
    expect(cfg.laneOverrides).toEqual(mix.lanes);
    expect(cfg.rackChains[0].plugins[1].params).toEqual([0.5, 0.2, 0.3, 0.4, 1]);

    const reset = await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: null }));
    expect(((await reset.json()) as { project: { mixOverrides: unknown } }).project.mixOverrides).toBeNull();
    expect((await (await fetch(`${h.url}/api/songs/${id}/playback`)).json() as { mixConfig: string }).mixConfig).toBe(MIX_CONFIG);
  });

  it('refuses a mix for tracks or plugins the song does not have', async () => {
    const { id } = await generate(h);
    const put = (mixOverrides: unknown) => fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides }));
    expect((await put({ lanes: { 'No Such Track': { volumeDb: -3 } } })).status).toBe(400);
    expect((await put({ buses: { keys: { '1': [0.5] } } })).status).toBe(400);
    expect((await put({ buses: { bass: { '1': [0.5] } } })).status).toBe(400);
    expect((await put({ lanes: { Bass: { pan: 1 } } })).status).toBe(400);
  });

  it("keeps an uploaded track's mix (its lane is the track's name)", async () => {
    const { id, song } = await generate(h);
    const sha = 'd'.repeat(64);
    const upload = {
      id: `user-audio:Guitar take:${sha.slice(0, 8)}`,
      kind: 'user-audio',
      modelId: 'user',
      modelVersion: 'upload',
      output: { uri: `vocal-take:${sha}.ogg`, sha256: sha, durationSeconds: 8, lufs: -24 },
      attachedTo: { scope: 'track', instrument: 'Guitar take', group: 'electricGuitars', startSec: 0, bpm: 124 },
    };
    const withUpload = { ...song, aiArtifacts: [...((song as { aiArtifacts?: unknown[] }).aiArtifacts ?? []), upload] };
    const saved = await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song: withUpload }));
    expect(saved.status).toBe(200);
    const newId = ((await saved.json()) as { id: string }).id;
    const put = await fetch(`${h.url}/api/songs/${newId}/mix`, json('PUT', { mixOverrides: { lanes: { 'Guitar take': { volumeDb: -4 } } } }));
    expect(put.status).toBe(200);
    const again = await fetch(`${h.url}/api/songs/${newId}`, json('PUT', { song: { ...withUpload, title: 'x' } }));
    expect(((await again.json()) as { project: { mixOverrides: { lanes: Record<string, unknown> } } }).project.mixOverrides.lanes).toEqual({ 'Guitar take': { volumeDb: -4 } });
  });

  it("keeps a sung vocal's mix on all its lanes (the wetter chorus is off: a chorus take plays on the plain wet lane)", async () => {
    const { id, song } = await generate(h);
    const chorus = (song as unknown as { songStructure: { name: string }[] }).songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    const sha = 'e'.repeat(64);
    const take = {
      id: `vocal-${chorus}`, kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
      conditioning: { hashes: [sha] }, output: { uri: `vocal-take:${sha}.ogg`, sha256: sha, lufs: -24, durationSeconds: 8 },
      attachedTo: { scope: 'segment', segment: chorus, instrument: 'Vocal' },
    };
    const saved = await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song: { ...song, aiArtifacts: [take] } }));
    expect(saved.status).toBe(200);
    const newId = ((await saved.json()) as { id: string }).id;
    const lanes = { Vocal: { volumeDb: -2 }, 'Vocal wet': { volumeDb: -2 } };
    const put = await fetch(`${h.url}/api/songs/${newId}/mix`, json('PUT', { mixOverrides: { lanes } }));
    expect(put.status).toBe(200);
    const bad = await fetch(`${h.url}/api/songs/${newId}/mix`, json('PUT', { mixOverrides: { lanes: { 'Vocal wet+verse': { volumeDb: -2 } } } }));
    expect(bad.status).toBe(400);
    const lifted = await fetch(`${h.url}/api/songs/${newId}/mix`, json('PUT', { mixOverrides: { lanes: { 'Vocal wet+chorus': { volumeDb: -2 } } } }));
    expect(lifted.status).toBe(400);
  });

  // A SoulX take on section `segment` of the lead Vocal (its fingerprint does not matter for the lane names).
  const soulxTake = (segment: string, c = 'e') => ({
    id: `vocal-${segment}`, kind: 'soulx-vocal', modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1, prompt: 'en_prompt',
    conditioning: { hashes: [c.repeat(64)] }, output: { uri: `vocal-take:${c.repeat(64)}.ogg`, sha256: c.repeat(64), lufs: -24, durationSeconds: 8 },
    attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
  });
  type Sectioned = { songStructure: { name: string }[]; arrangement: Record<string, unknown> };
  const renameSection = <T extends Sectioned>(song: T, from: string, to: string): T => ({
    ...song,
    songStructure: song.songStructure.map((s) => (s.name === from ? { ...s, name: to } : s)),
    arrangement: Object.fromEntries(Object.entries(song.arrangement).map(([k, v]) => [k === from ? to : k, v])),
  });

  it('a renamed sung section ("Hook", "part1") saves and takes a mix on its wet lane (no lift, no error)', async () => {
    const { id, song } = await generate(h);
    const structure = (song as unknown as Sectioned).songStructure;
    const [c1, c2] = structure.filter((s) => s.name.startsWith('chorus')).map((s) => s.name);
    const renamed = renameSection(renameSection(song as unknown as Sectioned, c1!, 'Hook'), c2!, 'part1');
    const saved = await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song: { ...renamed, aiArtifacts: [soulxTake('Hook'), soulxTake('part1', 'f')] } }));
    expect(saved.status).toBe(200);
    const newId = ((await saved.json()) as { id: string }).id;
    const put = await fetch(`${h.url}/api/songs/${newId}/mix`, json('PUT', { mixOverrides: { lanes: { 'Vocal wet': { volumeDb: -2 } } } }));
    expect(put.status).toBe(200);
    const lifted = await fetch(`${h.url}/api/songs/${newId}/mix`, json('PUT', { mixOverrides: { lanes: { 'Vocal wet+chorus': { volumeDb: -2 } } } }));
    expect(lifted.status).toBe(400);
  });

  it('a song of an unknown genre with sung takes is refused before anything is stored', async () => {
    const { id, song } = await generate(h);
    const chorus = (song as unknown as Sectioned).songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    const res = await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song: { ...song, genre: 'polka', aiArtifacts: [soulxTake(chorus)] } }));
    expect(res.status).toBe(400);
    // The project did not move: the song can still be saved under its old id.
    expect((await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song }))).status).toBe(200);
  });

  it('a genre change keeps a take on the plain wet lane and its Pro change there (no genre lifts a section)', async () => {
    const { id, song } = await generate(h, { genre: 'brightPop', seed: 'mix-lift' });
    const pre = (song as unknown as Sectioned).songStructure.find((s) => s.name.startsWith('preChorus'))!.name;
    type Saved = { id: string; project: { mixOverrides: { lanes: Record<string, unknown> } | null } };
    const save = async (from: string, genre: string) =>
      (await (await fetch(`${h.url}/api/songs/${from}`, json('PUT', { song: { ...song, genre, aiArtifacts: [soulxTake(pre)] } }))).json()) as Saved;
    const first = await save(id, 'brightPop');
    expect((await fetch(`${h.url}/api/songs/${first.id}/mix`, json('PUT', { mixOverrides: { lanes: { 'Vocal wet': { volumeDb: -5 } } } }))).status).toBe(200);
    expect((await fetch(`${h.url}/api/songs/${first.id}/mix`, json('PUT', { mixOverrides: { lanes: { 'Vocal wet+preChorus': { volumeDb: -5 } } } }))).status).toBe(400);
    const plain = await save(first.id, 'edm');
    expect(plain.project.mixOverrides!.lanes).toEqual({ 'Vocal wet': { volumeDb: -5 } });
  });

  it("a Vocal change made before any take was sung reaches the takes' wet lanes once Sing adds them", async () => {
    const { id, song } = await generate(h, { genre: 'brightPop', seed: 'mix-lift' });
    expect(song.instrumentDefinitions.map((d) => d.name)).toContain('Vocal');
    const chorus = (song as unknown as Sectioned).songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    expect((await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: { lanes: { Vocal: { reverb: -8 } } } }))).status).toBe(200);
    const sung = (await (await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song: { ...song, aiArtifacts: [soulxTake(chorus)] } }))).json()) as {
      project: { mixOverrides: { lanes: Record<string, unknown> } };
    };
    expect(sung.project.mixOverrides.lanes).toEqual({ Vocal: { reverb: -8 }, 'Vocal wet': { reverb: -8 } });
  });

  it("keeps the mix through an edit, a removed track's change too (it does not apply; an undo brings it back)", async () => {
    const { id, song } = await generate(h);
    const [first, second] = song.instrumentDefinitions;
    const mix = { lanes: { [first!.name]: { volumeDb: -2 }, [second!.name]: { delay: -12, reverb: -6 } } };
    await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: mix }));
    const edited = JSON.parse(JSON.stringify({ ...song, instrumentDefinitions: song.instrumentDefinitions.filter((d) => d.name !== second!.name) })) as typeof song;
    const arr = (edited as unknown as { arrangement: Record<string, { instruments: Record<string, unknown>; overrides: Record<string, unknown> }> }).arrangement;
    for (const seg of Object.values(arr)) { delete seg.instruments[second!.name]; delete seg.overrides[second!.name]; }
    const res = await fetch(`${h.url}/api/songs/${id}`, json('PUT', { song: edited }));
    expect(res.status).toBe(200);
    const moved = (await res.json()) as { id: string; project: { mixOverrides: { lanes: Record<string, unknown> } } };
    expect(moved.project.mixOverrides.lanes).toEqual(mix.lanes);
    // a new change of the mix sends the held one along unchanged: accepted; a new change for that lane is not
    // (the held one sent back with its fields in another order is the same change)
    const withHeld = { lanes: { ...mix.lanes, [first!.name]: { volumeDb: -3 }, [second!.name]: { reverb: -6, delay: -12 } } };
    expect((await fetch(`${h.url}/api/songs/${moved.id}/mix`, json('PUT', { mixOverrides: withHeld }))).status).toBe(200);
    const changed = await fetch(`${h.url}/api/songs/${moved.id}/mix`, json('PUT', { mixOverrides: { lanes: { ...withHeld.lanes, [second!.name]: { delay: -6 } } } }));
    expect(changed.status).toBe(400);
    expect(((await changed.json()) as { error: string }).error).toBe('unknown_lanes');
    // the suggestions page counts only the changes that apply (the held one plays nowhere)
    const body = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as { genres: { changes: { values: { lane?: string }[] }[] }[] };
    expect(body.genres.flatMap((g) => g.changes.flatMap((c) => c.values.map((v) => v.lane)))).not.toContain(second!.name);
    // undo (the song as it was): the track is back with its mix
    const back = (await (await fetch(`${h.url}/api/songs/${moved.id}`, json('PUT', { song }))).json()) as { project: { mixOverrides: { lanes: Record<string, unknown> } } };
    expect(back.project.mixOverrides.lanes).toEqual(withHeld.lanes);
  });

  it('counts tracks of the same type in one song as one value (their average)', async () => {
    const { id, song } = await generate(h, TWO_OF_A_TYPE);
    const typeOf = (d: { lowLevelType?: string; type?: string }) => d.lowLevelType ?? d.type;
    const a = song.instrumentDefinitions.find((d) => song.instrumentDefinitions.some((o) => o !== d && typeOf(o) === typeOf(d)))!;
    expect(a, 'the test song has two tracks of one type').toBeDefined();
    const b = song.instrumentDefinitions.find((o) => o !== a && typeOf(o) === typeOf(a))!;
    await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: { lanes: { [a.name]: { volumeDb: -2, fxGroup: 'bass' }, [b.name]: { volumeDb: -4, fxGroup: 'bass' } } } }));
    const body = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as {
      genres: { changes: { kind: string; target: string; average: number; detail?: { bus?: string }; values: { value: number; lane?: string }[] }[] }[];
    };
    const vol = body.genres[0]!.changes.find((c) => c.kind === 'volume' && c.target === typeOf(a))!;
    expect(vol.values).toEqual([expect.objectContaining({ value: -3, lane: `${a.name}, ${b.name}` })]);
    expect(vol.average).toBe(-3);
    const route = body.genres[0]!.changes.find((c) => c.kind === 'route')!;
    expect(route).toMatchObject({ target: typeOf(a), detail: { bus: 'bass' }, average: 1 });
    expect(route.values).toHaveLength(1);
  });

  it('approves a change into the standard mix; songs keep sounding the same', async () => {
    const { id, song } = await generate(h, TWO_OF_A_TYPE);
    const typeOf = (d: { lowLevelType?: string; type?: string }) => (d.lowLevelType ?? d.type)!;
    const a = song.instrumentDefinitions.find((d) => song.instrumentDefinitions.some((o) => o !== d && typeOf(o) === typeOf(d)))!;
    const b = song.instrumentDefinitions.find((o) => o !== a && typeOf(o) === typeOf(a))!;
    const type = typeOf(a);
    await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: {
      lanes: { [a.name]: { volumeDb: -2, fxGroup: 'bass', reverb: -12 }, [b.name]: { volumeDb: -4, fxGroup: 'bass', reverb: -12 }, 'Sample Transitions FX': { delay: -6 }, Drums: { volumeDb: 2, reverb: -10 } },
      buses: { bass: { '1': [0.1, 0.2, 0.3, 0.6, 1] } },
    } }));
    const approve = (key: string) => fetch(`${h.url}/api/suggestions/mix/approve`, json('POST', { genre: 'schlager', key }));
    const standardMix = async () => {
      const other = await fetch(`${h.url}/api/songs/generate`, json('POST', { genre: 'schlager', key: 'C', bpm: 120, seed: `std-${Math.random()}` }));
      expect(other.status).toBe(201);
      const { id: otherId } = await settled<{ id: string }>(h.url, h.app);
      return JSON.parse(((await (await fetch(`${h.url}/api/songs/${otherId}/playback`)).json()) as { mixConfig: string }).mixConfig) as {
        typeToFxGroup: Record<string, string>; instrumentTargetVolume: { type: string; genres?: string[]; db: number }[];
        laneSendOverrides: { byType: { types: string[]; op: string; reverb?: number; delay?: number; chorus?: number }[] }; rackChains: { bus: string; plugins: { params: number[] }[] }[];
      };
    };

    const vol = await approve(`volume|${type}`);
    expect(vol.status).toBe(200);
    let cfg = await standardMix();
    expect(cfg.instrumentTargetVolume.find((r) => r.type === type)).toEqual({ type, genres: ['schlager'], db: -3 });
    // The trims drop by the 3 dB the standard dropped: -2 -> +1, -4 -> -1.
    const lanes = ((await (await fetch(`${h.url}/api/songs/${id}`)).json()) as { project: { mixOverrides: { lanes: Record<string, { volumeDb?: number }> } } }).project.mixOverrides.lanes;
    expect([lanes[a.name]!.volumeDb, lanes[b.name]!.volumeDb]).toEqual([1, -1]);

    expect((await approve(`route|${type}|bass`)).status).toBe(200);
    expect((await approve(`send|${type}|reverb`)).status).toBe(200);
    expect((await approve('plugin|bass|1|3')).status).toBe(200);
    cfg = await standardMix();
    expect(cfg.typeToFxGroup[type]).toBe('bass');
    expect(cfg.laneSendOverrides.byType[0]).toMatchObject({ types: [type], op: 'set', reverb: -12 });
    expect(cfg.rackChains.find((c) => c.bus === 'bass')!.plugins[1]!.params).toEqual([0.1, 0.2, 0.3, 0.6, 1]);

    // The transitions track has no single standard send to change, nor has the kit.
    expect((await approve('send|fxTransitions|delay')).status).toBe(409);
    expect((await approve('send|drumKit|reverb')).status).toBe(409);
    // The kit's level moves every kit position's level in the genre.
    expect((await approve('volume|drumKit')).status).toBe(200);
    cfg = await standardMix();
    expect(cfg.instrumentTargetVolume.find((r) => r.type === 'snareDrumsElectronic' && r.genres?.includes('schlager'))?.db).toBe(2);
    // Approved rows are gone (the songs now match the standard), with a note in the comments.
    const body = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as { genres: { changes: { key: string; scope: string }[] }[] };
    expect(body.genres[0]!.changes.map((c) => c.key).sort()).toEqual([`volume|${type}`, 'send|fxTransitions|delay', 'send|drumKit|reverb'].sort());
    // Every approval is a commit in the mix config's repo, pushed to its remote.
    const log = execFileSync('git', ['log', '--format=%s', 'origin/main'], { cwd: dirname(h.mixPath), encoding: 'utf8' }).trim().split('\n');
    expect(log).toEqual([
      'mix: approve schlager volume change (local-dev)',
      'mix: approve schlager plugin change (local-dev)',
      'mix: approve schlager send change (local-dev)',
      'mix: approve schlager route change (local-dev)',
      'mix: approve schlager volume change (local-dev)',
      'init',
    ]);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: dirname(h.mixPath), encoding: 'utf8' })).toBe('');
  });

  it('approves several changes in one commit, or none when one cannot be approved', async () => {
    const { id, song } = await generate(h, TWO_OF_A_TYPE);
    const typeOf = (d: { lowLevelType?: string; type?: string }) => (d.lowLevelType ?? d.type)!;
    const a = song.instrumentDefinitions.find((d) => song.instrumentDefinitions.some((o) => o !== d && typeOf(o) === typeOf(d)))!;
    const b = song.instrumentDefinitions.find((o) => o !== a && typeOf(o) === typeOf(a))!;
    const type = typeOf(a);
    await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: {
      lanes: { [a.name]: { volumeDb: -2, fxGroup: 'bass', reverb: -12 }, [b.name]: { volumeDb: -4, fxGroup: 'bass', reverb: -12 }, 'Sample Transitions FX': { delay: -6 } },
      buses: { bass: { '1': [0.1, 0.2, 0.3, 0.6, 1] } },
    } }));
    const many = (keys: string[]) => fetch(`${h.url}/api/suggestions/mix/approve-many`, json('POST', { items: keys.map((key) => ({ genre: 'schlager', key })) }));
    const log = () => execFileSync('git', ['log', '--format=%s', 'origin/main'], { cwd: dirname(h.mixPath), encoding: 'utf8' }).trim().split('\n');
    const before = log();

    // One that cannot be approved refuses the lot: nothing is committed.
    expect((await many([`route|${type}|bass`, 'send|fxTransitions|delay'])).status).toBe(409);
    expect(log()).toEqual(before);

    const res = await many([`volume|${type}`, `route|${type}|bass`, `send|${type}|reverb`, 'plugin|bass|1|3']);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { summaries: string[] }).summaries).toHaveLength(4);
    expect(log()).toEqual(['mix: approve 4 changes (local-dev)', ...before]);
    // The trims drop by the 3 dB the standard dropped, as for a single approval.
    const lanes = ((await (await fetch(`${h.url}/api/songs/${id}`)).json()) as { project: { mixOverrides: { lanes: Record<string, { volumeDb?: number }> } } }).project.mixOverrides.lanes;
    expect([lanes[a.name]!.volumeDb, lanes[b.name]!.volumeDb]).toEqual([1, -1]);
    const left = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as { genres: { changes: { key: string }[] }[] };
    expect(left.genres[0]!.changes.map((c) => c.key).sort()).toEqual([`volume|${type}`, 'send|fxTransitions|delay'].sort());

    // Delete several at once.
    expect((await fetch(`${h.url}/api/suggestions/mix/dismiss-many`, json('POST', { items: left.genres[0]!.changes.map((c) => ({ genre: 'schlager', key: c.key })) }))).status).toBe(204);
    const gone = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as { genres: unknown[] };
    expect(gone.genres).toEqual([]);
  });

  it('summarises every song\'s changes per genre for the suggestions page', async () => {
    const { id, song } = await generate(h);
    const def = song.instrumentDefinitions[0]!;
    await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: { lanes: { [def.name]: { volumeDb: 3 } }, buses: { bass: { '1': [0.1, 0.2, 0.3, 0.6, 1] } } } }));
    const body = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as {
      genres: { genre: string; songs: number; changes: { kind: string; target: string; standard: number; average: number; detail?: { param?: number } }[] }[];
    };
    expect(body.genres).toHaveLength(1);
    expect(body.genres[0]).toMatchObject({ genre: 'edm', songs: 1 });
    const kinds = body.genres[0]!.changes.map((c) => [c.kind, c.target, c.standard, c.average]);
    expect(def.name).toBe('Drums');
    expect(kinds).toContainEqual(['volume', 'drumKit', 0, 3]); // the kit's fader trims every kit position
    expect(kinds).toContainEqual(['plugin', 'bass', 0.4, 0.6]);
    expect(body.genres[0]!.changes.filter((c) => c.kind === 'plugin')).toHaveLength(1); // unchanged params are not listed

    // Delete hides a change; the song keeps its mix; a later save shows it again.
    const plugin = (body.genres[0]!.changes as unknown as { key: string; kind: string }[]).find((c) => c.kind === 'plugin')!;
    const del = await fetch(`${h.url}/api/suggestions/mix?${new URLSearchParams({ genre: 'edm', key: plugin.key })}`, { method: 'DELETE' });
    expect(del.status).toBe(204);
    const after = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as typeof body;
    expect(after.genres[0]!.changes.map((c) => c.kind)).toEqual(['volume']);
    expect(((await (await fetch(`${h.url}/api/songs/${id}`)).json()) as { project: { mixOverrides: { buses: unknown } } }).project.mixOverrides.buses).toEqual({ bass: { '1': [0.1, 0.2, 0.3, 0.6, 1] } });
    await new Promise((r) => setTimeout(r, 5));
    await fetch(`${h.url}/api/songs/${id}/mix`, json('PUT', { mixOverrides: { lanes: {}, buses: { bass: { '1': [0.1, 0.2, 0.3, 0.7, 1] } } } }));
    const again = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as typeof body;
    expect(again.genres[0]!.changes.map((c) => [c.kind, c.average])).toEqual([['plugin', 0.7]]);
    expect((await fetch(`${h.url}/api/suggestions/mix?genre=edm`, { method: 'DELETE' })).status).toBe(400);

    // Comments: kept on the change, oldest first, without changing it.
    const c1 = await fetch(`${h.url}/api/suggestions/mix/comments`, json('POST', { genre: 'edm', key: plugin.key, body: 'Try this as the standard' }));
    expect(c1.status).toBe(201);
    await fetch(`${h.url}/api/suggestions/mix/comments`, json('POST', { genre: 'edm', key: plugin.key, body: 'Too loud on laptops' }));
    const withComments = (await (await fetch(`${h.url}/api/suggestions/mix`)).json()) as { genres: { changes: { key: string; comments: { body: string; author: string }[] }[] }[] };
    const commented = withComments.genres[0]!.changes.find((c) => c.key === plugin.key)!;
    expect(commented.comments.map((c) => c.body)).toEqual(['Try this as the standard', 'Too loud on laptops']);
    expect(commented.comments[0]!.author).toBe('local-dev');
    expect((await fetch(`${h.url}/api/suggestions/mix/comments`, json('POST', { genre: 'edm', key: plugin.key, body: '  ' }))).status).toBe(400);
  });
});
