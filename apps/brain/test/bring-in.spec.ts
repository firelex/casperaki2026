// Bringing material in from another saved song (Plan 2 Task 5): the vocals (words, rhythms, the sung melody, the sung
// takes and their effects) and uploaded tracks of the approved "Nobody knows", brought into today's rebuild of it.
//
// Fixtures: nobody-knows-final.json is the approved song (project bedec9e1c9f98954) trimmed to what bringing in reads
// (its generator block, sections, tracks, artifacts, vocals, and only the vocal lanes of its arrangement);
// nobody-knows-route.params.json is the generator block of the route song (today's New song with seed seed-ieawq1,
// Write melody, the six New melody clicks and the four track edits), which the tests regenerate.
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { newMelody, orchestrate, setSectionChords, type GenerateParams } from '@casperaki/arrangement';
import { canonicalStringifySong, isTakeFresh, parseSong, withLineParts, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { bringIn, BringInRefused } from '../src/edits/bring-in.js';
import { runTool, ToolError } from '../src/assistant/tools.js';
import { DEV_OWNER_ID, hashCanonical } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as unknown;
const final = parseSong(fixture('nobody-knows-final.json'));
const routeParams = fixture('nobody-knows-route.params.json') as GenerateParams;
const route = () => orchestrate(routeParams);

const VOCAL_LANES = ['Vocal', 'Backing vocals 1', 'Backing vocals 2'];
const inner = (s: Song) => (s.generator!.params as { params: Record<string, unknown> }).params;

describe('bringIn', () => {
  it('the vocals of Nobody knows land exactly on the route song: the vocal lanes equal, all 10 takes fresh, the effects and Loose as they were', () => {
    const out = bringIn(route(), final, { vocals: true, userAudio: [] });
    for (const name of Object.keys(final.arrangement)) {
      for (const lane of VOCAL_LANES) expect(out.arrangement[name]?.overrides?.[lane], `${name} ${lane}`).toEqual(final.arrangement[name]?.overrides?.[lane]);
    }
    const takes = final.aiArtifacts.filter((a) => a.kind === 'soulx-vocal');
    expect(takes).toHaveLength(10);
    for (const t of takes) expect(isTakeFresh(out, t), t.id).toBe(true);
    expect(out.aiArtifacts.filter((a) => a.kind === 'soulx-vocal')).toEqual(takes);
    expect(out.aiArtifacts.filter((a) => a.kind === 'vocal-fx')).toEqual(final.aiArtifacts.filter((a) => a.kind === 'vocal-fx'));
    expect(out.aiArtifacts.filter((a) => a.kind === 'vocal-fx')).toHaveLength(15);
    expect(out.vocals).toEqual({ tightening: false });
    for (const key of ['lyrics', 'lyricRhythms', 'subPhrases', 'sungMelody', 'vocalSendLifts']) expect(inner(out)[key], key).toEqual(inner(final)[key]);
    // the uploads are not brought in unless asked for
    expect(out.aiArtifacts.some((a) => a.kind === 'user-audio')).toBe(false);
  });

  it('leaves no record of words written or a section sung before: the chosen melody, what was sung and the line starts are the source\'s, or gone when it has none', () => {
    const r = route();
    const f = inner(final);
    expect(f.chosenMelodies).toBeDefined();
    expect(f.sungAs).toBeUndefined();
    expect(f.lyricLineStarts).toBeUndefined();
    // as Write lyrics (the melody chosen again for its words) and Sing (chorus1 recorded as sung) leave the route song
    const chosen = structuredClone(f.chosenMelodies) as Record<string, { notes: { midi: number }[] }>;
    chosen.chorus!.notes[0]!.midi += 2;
    const stale = parseSong({
      ...r,
      generator: { ...r.generator!, params: { ...(r.generator!.params as object), params: { ...inner(r), chosenMelodies: chosen, sungAs: { chorus1: (f.sungMelody as Record<string, unknown>).chorus1 }, lyricLineStarts: { chorus1: [0, 2, 4, 6] } } } },
    });
    const out = bringIn(stale, final, { vocals: true, userAudio: [] });
    expect(inner(out).chosenMelodies).toEqual(f.chosenMelodies);
    expect('sungAs' in inner(out)).toBe(false);
    expect('lyricLineStarts' in inner(out)).toBe(false);
    for (const name of Object.keys(final.arrangement)) {
      for (const lane of VOCAL_LANES) expect(out.arrangement[name]?.overrides?.[lane], `${name} ${lane}`).toEqual(final.arrangement[name]?.overrides?.[lane]);
    }
  });

  it('brings in the chosen melodies of the parts the source sings only: a source that sings its chorus leaves the verse melody chosen here', () => {
    const r = route();
    const own = structuredClone(inner(r).chosenMelodies) as Record<string, { notes: { midi: number }[] }>;
    own.verse!.notes[0]!.midi += 2;
    own.chorus!.notes[0]!.midi += 2;
    const working = parseSong({ ...r, generator: { ...r.generator!, params: { ...(r.generator!.params as object), params: { ...inner(r), chosenMelodies: own } } } });
    const chorusOnly = parseSong({ ...final, aiArtifacts: final.aiArtifacts.filter((a) => a.kind !== 'soulx-vocal' || (a.attachedTo.scope === 'segment' && a.attachedTo.segment.startsWith('chorus'))) });
    const out = bringIn(working, chorusOnly, { vocals: true, userAudio: [] });
    const chosen = inner(out).chosenMelodies as Record<string, unknown>;
    const source = inner(final).chosenMelodies as Record<string, unknown>;
    expect(chosen.chorus).toEqual(source.chorus);
    expect(chosen.verse).toEqual(own.verse);
    expect(chosen.preChorus).toEqual(own.preChorus);
    expect(chosen.verse1).toBeUndefined();
    expect(Object.keys(chosen).sort()).toEqual(Object.keys(own).sort());
  });

  it('keeps the song\'s melody of a section type the source sings only some sections of: chorus1 sung, chorus2 not', () => {
    const r = route();
    const own = structuredClone(inner(r).chosenMelodies) as Record<string, { notes: { midi: number }[] }>;
    own.chorus!.notes[0]!.midi += 2;
    const working = parseSong({ ...r, generator: { ...r.generator!, params: { ...(r.generator!.params as object), params: { ...inner(r), chosenMelodies: own } } } });
    const chorus1Only = parseSong({ ...final, aiArtifacts: final.aiArtifacts.filter((a) => a.kind !== 'soulx-vocal' || (a.attachedTo.scope === 'segment' && a.attachedTo.segment === 'chorus1')) });
    const chosen = inner(bringIn(working, chorus1Only, { vocals: true, userAudio: [] })).chosenMelodies as Record<string, unknown>;
    expect(chosen.chorus).toEqual(own.chorus);
  });

  it('keeps the song\'s "verse" melody and brings in the source\'s "verse1" when the source sings verse1 only', () => {
    const r = route();
    const own = inner(r).chosenMelodies as Record<string, unknown>;
    expect(own.verse).toBeDefined();
    expect(own.verse1).toBeUndefined();
    const verse1Only = parseSong({ ...final, aiArtifacts: final.aiArtifacts.filter((a) => a.kind !== 'soulx-vocal' || (a.attachedTo.scope === 'segment' && a.attachedTo.segment === 'verse1')) });
    const chosen = inner(bringIn(r, verse1Only, { vocals: true, userAudio: [] })).chosenMelodies as Record<string, unknown>;
    expect(chosen.verse).toEqual(own.verse);
    expect(chosen.verse1).toEqual((inner(final).chosenMelodies as Record<string, unknown>).verse1);
    expect(chosen.verse2).toBeUndefined();
  });

  it('bringing in "Vocal chops" keeps its file and its level (-14.5 LUFS) as they are', () => {
    const out = bringIn(route(), final, { vocals: false, userAudio: ['Vocal chops'] });
    const chops = out.aiArtifacts.filter((a) => a.kind === 'user-audio');
    expect(chops).toEqual(final.aiArtifacts.filter((a) => a.kind === 'user-audio' && a.attachedTo.scope === 'track' && a.attachedTo.instrument === 'Vocal chops'));
    expect(chops[0]!.output.uri).toBe('vocal-take:e8272398b7c92e0468a372ba1379cda5452b2baceacefbd18c017d25ab8a1452.ogg');
    expect(chops[0]!.output.lufs).toBe(-14.5);
  });

  it('refuses an uploaded track the source does not have, or one whose name the song uses already', () => {
    expect(() => bringIn(route(), final, { vocals: false, userAudio: ['Banjo'] })).toThrow(/no uploaded track "Banjo".*Vocal chops/u);
    const once = bringIn(route(), final, { vocals: false, userAudio: ['Guitar'] });
    expect(() => bringIn(once, final, { vocals: false, userAudio: ['Guitar'] })).toThrow(/"Guitar" already/u);
  });

  it('refuses, naming the sections, a song whose chorus melody was changed', () => {
    const changed = newMelody(route(), 'chorus').song;
    expect(() => bringIn(changed, final, { vocals: true, userAudio: [] })).toThrow(BringInRefused);
    expect(() => bringIn(changed, final, { vocals: true, userAudio: [] })).toThrow(/melody differs.*chorus1, chorus2/u);
  });

  it('refuses a song from another seed, naming every sung section, even with the same chords, tempo and lanes (review round 1)', () => {
    const r = route();
    const otherSeed = parseSong({ ...r, generator: { ...r.generator!, seed: 'seed-other' } });
    // the same song otherwise: without the seed rule the takes would go in fresh
    expect(() => bringIn(otherSeed, final, { vocals: true, userAudio: [] })).toThrow(BringInRefused);
    expect(() => bringIn(otherSeed, final, { vocals: true, userAudio: [] })).toThrow(/melody differs .*in verse1, preChorus1, chorus1, verse2, preChorus2, chorus2: .*another seed \(seed-other here, seed-ieawq1 there\)/u);
  });

  it('refuses a source without generator params', () => {
    const bare = parseSong({ ...final, generator: { ...final.generator!, params: { ...(final.generator!.params as object), params: undefined } } });
    expect(() => bringIn(route(), bare, { vocals: true, userAudio: [] })).toThrow(/that song has no generator params/u);
  });

  it('refuses a song at another tempo, naming the tempos', () => {
    const slower = orchestrate({ ...routeParams, bpm: 127 });
    expect(() => bringIn(slower, final, { vocals: true, userAudio: [] })).toThrow(/another bpm \(127 here, 128 there\)/u);
  });

  it('refuses, naming them, when the sung takes would not fit the song (other chords in verse1)', () => {
    const r = route();
    const bars = r.songStructure.find((x) => x.name === 'verse1')!.bars.map(() => ['Cm']);
    const changed = setSectionChords(r, ['verse1'], bars);
    expect(() => bringIn(changed, final, { vocals: true, userAudio: [] })).toThrow(/out of date.*verse1/u);
  });

  it('refuses bringing in nothing', () => {
    expect(() => bringIn(route(), final, { vocals: false, userAudio: [] })).toThrow(/nothing/u);
  });
});

interface Harness { url: string; store: SongsStore; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store: SongsStore = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    store,
    stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })),
  };
}

const save = (store: SongsStore, owner: string, id: string, song: Song, title: string) => {
  const canonical = canonicalStringifySong(song, 2);
  store.put({ id, song, canonical, hash: hashCanonical(canonical), createdAt: 't' });
  store.upsertProject({ ownerId: owner, songId: id, title, createdAt: 't', updatedAt: 't' });
};

const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('the bringIn track edit and the bring_in_from_song tool', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('brings in from the owner\'s own saved song, and refuses another owner\'s', async () => {
    save(h.store, DEV_OWNER_ID, 'nobodyknows', final, 'Nobody knows');
    save(h.store, 'someone-else', 'theirsong', final, 'Theirs');
    const target = route();
    const op = { kind: 'bringIn', fromProjectId: 'nobodyknows', vocals: true, userAudio: ['Vocal chops'] };
    const ok = await post(`${h.url}/api/tracks/edit`, { song: target, op });
    expect(ok.status).toBe(200);
    // (through JSON, as the answer comes: a -0 in the song is 0 there)
    expect(((await ok.json()) as { song: Song }).song).toEqual(JSON.parse(JSON.stringify(bringIn(withLineParts(target), final, { vocals: true, userAudio: ['Vocal chops'] }))));
    const theirs = await post(`${h.url}/api/tracks/edit`, { song: target, op: { ...op, fromProjectId: 'theirsong' } });
    expect(theirs.status).toBe(404);
    expect(((await theirs.json()) as { message: string }).message).toMatch(/theirsong/u);
  });

  it('answers a refusal as 409 with its reason', async () => {
    save(h.store, DEV_OWNER_ID, 'nobodyknows', final, 'Nobody knows');
    const r = await post(`${h.url}/api/tracks/edit`, { song: newMelody(route(), 'chorus').song, op: { kind: 'bringIn', fromProjectId: 'nobodyknows', vocals: true, userAudio: [] } });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { message: string }).message).toMatch(/chorus1, chorus2/u);
  });

  it('bring_in_from_song finds the project by title or id among the owner\'s songs and gives what bringIn gives', () => {
    const target = route();
    const songs = { list: () => [{ id: 'nobodyknows', title: 'Nobody knows' }], load: (id: string) => { if (id !== 'nobodyknows') throw new Error(`no ${id}`); return final; } };
    const ctx = { song: target, title: 't', pro: false, songs };
    const r = runTool('bring_in_from_song', { project: 'Nobody knows', vocals: true, userAudio: ['Vocal chops'] }, ctx) as { song: Song; summary: string };
    expect(r.song).toEqual(bringIn(withLineParts(target), final, { vocals: true, userAudio: ['Vocal chops'] }));
    expect(r.summary).toMatch(/Nobody knows/u);
    const byId = runTool('bring_in_from_song', { project: 'nobodyknows', vocals: false, userAudio: ['Guitar'] }, { ...ctx, song: target }) as { song: Song };
    expect(byId.song).toEqual(bringIn(withLineParts(target), final, { vocals: false, userAudio: ['Guitar'] }));
    expect(() => runTool('bring_in_from_song', { project: 'Somebody knows', vocals: true, userAudio: [] }, { ...ctx, song: target })).toThrow(/no song "Somebody knows".*Nobody knows/u);
    expect(() => runTool('bring_in_from_song', { project: 'Nobody knows', vocals: true, userAudio: [] }, { ...ctx, song: newMelody(target, 'chorus').song })).toThrow(ToolError);
  });
});
