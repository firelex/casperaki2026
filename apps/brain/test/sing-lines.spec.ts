// Re-singing lines (docs/superpowers/specs/2026-12-11-line-takes-design.md, "Re-singing lines"): the Sing task's
// `lines` option sings only the chosen lines of a section with line takes, keeps the recordings of the others, stores
// the takes at the take's own gain, re-sings every section sharing the take whose notes are still the same (a sharing
// section that differs keeps its take), and renders the effects of the re-sung sections again from the new take.
// Against the fake vocals service, as the Sing task spec.

import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { currentLines, leadSungNotes, restAfterOf, staleLines, sungSection, vocalFxOf, type AIArtifact, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { integratedLoudness } from '../src/audio/loudness.js';
import { DEV_OWNER_ID } from '../src/routes/songs.js';
import { loadConfig } from '../src/config.js';
import { planSinging } from '../src/sing/plan.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import type { BackgroundTasks } from '../src/tasks/tasks.js';
import { fixedMoment, linesOf } from '../src/vocalFx/moments.js';
import { effectsAfterResing, VocalFxOptionsSchema } from '../src/vocalFx/vocalFxTask.js';
import type { ChatMessage } from '../src/llm/chatModel.js';
import { fakeLyricModel, withStream } from './fakeLyricModel.js';
import { startFakeVocalsService, type FakeVocalsService } from './fakeVocalsService.js';

interface Harness { url: string; store: SongsStore; tasks: BackgroundTasks; stop: () => Promise<void> }
interface TaskJson { id: string; kind: string; songId: string; state: string; message?: string; options?: unknown }

const CHANGED = 'The song changed while it was being sung: sing again';

let dir: string;
let svc: FakeVocalsService;
const brains: Harness[] = [];

async function boot(store: SongsStore): Promise<Harness> {
  const env = { VOCALS_SERVICE_URL: svc.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') } as NodeJS.ProcessEnv;
  const lyrics = fakeLyricModel();
  // the vocal FX prompt answered with no cues: the melody's own moments are chosen
  const model = withStream({
    complete: (messages: readonly ChatMessage[], options: { readonly thinking: boolean }) =>
      messages.some((m) => m.content.includes('vocal effects')) ? Promise.resolve(JSON.stringify({ cues: [] })) : lyrics.complete(messages, options),
  });
  const app = createApp(loadConfig(env), { store, lyricModel: model, singPollMs: 5 });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const h = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    store,
    tasks: (app.locals as { tasks: BackgroundTasks }).tasks,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  brains.push(h);
  return h;
}

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, unknown> };
};
const tasksOf = async (h: Harness) => (await send('GET', `${h.url}/api/tasks`)).body.tasks as TaskJson[];
const songOf = async (h: Harness, id: string) => (await send('GET', `${h.url}/api/songs/${id}`)).body.song as Song;
async function save(h: Harness, id: string, song: Song): Promise<string> {
  const r = await send('PUT', `${h.url}/api/songs/${id}`, { song });
  expect(r.status).toBeLessThan(300);
  return r.body.id as string;
}
const apply = async (h: Harness, taskId: string) => {
  const r = await send('POST', `${h.url}/api/tasks/${taskId}/apply`);
  expect({ status: r.status, body: r.status === 200 ? undefined : r.body, task: r.status === 200 ? undefined : (await tasksOf(h)).find((t) => t.id === taskId)?.message }).toEqual({ status: 200, body: undefined, task: undefined });
  return r.body.songId as string;
};

/** A Bright Pop song with a melody and written lyrics, sung whole, its takes in and its automatic effects in too. */
async function sungSong(h: Harness): Promise<{ id: string; song: Song }> {
  const made = await send('POST', `${h.url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 110, seed: 'sing-a2', title: 'Test Song' });
  const edited = await send('POST', `${h.url}/api/tracks/edit`, { song: made.body.song, op: { kind: 'writeMelody' } });
  const lyrics = (await send('POST', `${h.url}/api/tasks`, { kind: 'writeLyrics', songId: made.body.id, song: edited.body.song })).body.task as TaskJson;
  await h.tasks.idle();
  const withLyrics = await apply(h, lyrics.id);
  const sing = (await send('POST', `${h.url}/api/tasks`, { kind: 'sing', songId: withLyrics, song: await songOf(h, withLyrics), singerId: 'yue2_female_dry2' })).body.task as TaskJson;
  await h.tasks.idle();
  const sung = await apply(h, sing.id);
  await h.tasks.idle();
  const fx = (await tasksOf(h)).find((t) => t.kind === 'vocalFx' && t.songId === sung)!;
  const id = await apply(h, fx.id);
  return { id, song: await songOf(h, id) };
}

const leadTake = (song: Song, segment: string): AIArtifact => {
  const found = song.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === 'Vocal');
  expect(found).toHaveLength(1);
  return found[0]!;
};

type Ev = { type?: string; note: number; duration: number };
/** Raises the written lead note sung as the first note of line `k` of `segment` by a whole tone (the k-th written note
 *  is the k-th sung one: phrasing never reorders notes). */
function changeLine(song: Song, segment: string, k: number): Song {
  const out = structuredClone(song);
  const { notes } = leadSungNotes(out, segment);
  const first = currentLines(out, segment)[k]!.notes[0]!;
  const at = notes.indexOf(notes.find((n) => n.start === first.start && n.midi === first.midi)!);
  const bars = out.arrangement[segment]!.overrides!['Vocal']!.bars as unknown as { notes?: Record<string, Ev[]> }[];
  const written = bars
    .flatMap((bar, i) => Object.entries(bar.notes ?? {}).flatMap(([beat, evs]) => evs.filter((e) => e.type === 'vocalNote').map((e) => ({ t: i * 4 + Number.parseFloat(beat), e }))))
    .sort((a, b) => a.t - b.t);
  written[at]!.e.note += 2;
  return out;
}

const startLines = (h: Harness, songId: string, song: Song, lines: { section: string; indexes: number[] }[]) =>
  send('POST', `${h.url}/api/tasks`, { kind: 'sing', songId, song, singerId: 'yue2_female_dry2', sections: lines.map((l) => l.section), lines });

type SentSection = { segment: string; notes: unknown[]; line_of_note: number[]; rest_after_beats: number | null; sing_lines?: number[]; kept_lines?: { index: number; file: string; start_sample: number }[] };

describe('re-singing lines', { timeout: 120_000 }, () => {
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sing-lines-'));
    svc = await startFakeVocalsService();
  });
  afterEach(async () => {
    svc.release('sing');
    for (const b of brains.splice(0)) await b.stop();
    await svc.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an old take', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const old = structuredClone(song);
    const take = leadTake(old, 'verse1');
    delete take.lines;
    delete take.gainDb;
    const r = await startLines(h, await save(h, id, old), old, [{ section: 'verse1', indexes: [0] }]);
    expect(r).toMatchObject({ status: 409, body: { error: 'old_take', message: 'Sung before line takes: sing this section once to re-sing single lines' } });
  });

  it('refuses a tempo change', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const faster = { ...structuredClone(song), bpm: song.bpm + 4 };
    const r = await startLines(h, await save(h, id, faster), faster, [{ section: 'verse1', indexes: [0] }]);
    expect(r).toMatchObject({ status: 409, body: { error: 'section_changed', message: 'The tempo or chords changed: sing the whole section' } });
  });

  it('refuses an index with no line', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const r = await startLines(h, id, song, [{ section: 'verse1', indexes: [currentLines(song, 'verse1').length] }]);
    expect(r).toMatchObject({ status: 409, body: { error: 'no_line', message: 'No sung line there' } });
  });

  it('sends only the chosen lines and the kept line files of the others', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const changed = changeLine(song, 'verse1', 1);
    expect(staleLines(changed, leadTake(changed, 'verse1')).stale).toEqual([{ startBeat: currentLines(changed, 'verse1')[1]!.startBeat, endBeat: currentLines(changed, 'verse1')[1]!.endBeat }]);
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: 'verse1', indexes: [1] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    expect(((await tasksOf(h)).find((t) => t.id === (r.body.task as TaskJson).id)!).state).toBe('ready');
    const params = svc.jobs.at(-1)!.params as { sections: SentSection[]; backings: { segment: string }[] };
    expect(params.sections.map((s) => s.segment)).toEqual(['verse1']);
    const sent = params.sections[0]!;
    expect(sent.sing_lines).toEqual([1]);
    const recorded = leadTake(changed, 'verse1').lines!;
    expect(sent.kept_lines).toEqual(recorded.filter((l) => l.index !== 1).map((l) => ({ index: l.index, file: join(dir, 'takes', `${l.sha256}.wav`), start_sample: l.startSample })));
    // the section sung as Sing sings it: the rest the shared rule gives, its backings
    expect(sent.rest_after_beats).toBe(planSinging(changed, ['verse1']).sections[0]!.restAfter);
    expect(params.backings.every((b) => b.segment === 'verse1')).toBe(true);
  });

  it('re-sings one chorus without touching a chorus that did not change', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    // chorus2 is sung as chorus1 (one take shared)
    expect(leadTake(song, 'chorus2').output.sha256).toBe(leadTake(song, 'chorus1').output.sha256);
    const before1 = song.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === 'chorus1' && a.kind === 'soulx-vocal');
    const changed = changeLine(song, 'chorus2', 0);
    // the fake service sings the same audio every time: another gain makes the new take a file of its own
    leadTake(changed, 'chorus2').gainDb! -= 0.5;
    const lines2 = currentLines(changed, 'chorus2');
    const last = lines2.length - 1;
    // out of date: the changed line, and the last line, which was fitted to the rest after either chorus (the least)
    // and is now fitted to chorus2's own (the choruses no longer sing alike); chorus1 keeps the least, its own
    expect(restAfterOf(changed, 'chorus1')!).toBeLessThan(restAfterOf(changed, 'chorus2')!);
    expect(staleLines(changed, leadTake(changed, 'chorus2')).stale).toEqual([0, last].map((k) => ({ startBeat: lines2[k]!.startBeat, endBeat: lines2[k]!.endBeat })));
    expect(staleLines(changed, leadTake(changed, 'chorus1')).stale).toEqual([]);
    const changedId = await save(h, id, changed);
    const r = await startLines(h, changedId, changed, [{ section: 'chorus2', indexes: [0, last] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const params = svc.jobs.at(-1)!.params as { sections: SentSection[] };
    expect(params.sections.map((s) => s.segment)).toEqual(['chorus2']);
    const saved = await songOf(h, await apply(h, (r.body.task as TaskJson).id));
    // chorus1 keeps its takes as they were (the old files, the old output)
    const after1 = saved.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === 'chorus1' && a.kind === 'soulx-vocal');
    expect(after1).toEqual(before1);
    // chorus2 has a take of its own now, with lines
    const take2 = leadTake(saved, 'chorus2');
    expect(take2.output.sha256).not.toBe(leadTake(saved, 'chorus1').output.sha256);
    expect(take2.lines!.length).toBe(currentLines(saved, 'chorus2').length);
    // no line out of date on either chorus: each fitted, recorded and recomputed against its own sections' rest
    expect(staleLines(saved, take2).stale).toEqual([]);
    expect(staleLines(saved, leadTake(saved, 'chorus1')).stale).toEqual([]);
  });

  it("encodes with the take's gainDb", async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const changed = changeLine(song, 'verse1', 0);
    // a gain the song's takes would not be measured to: only the recorded one can give it
    const take = leadTake(changed, 'verse1');
    const gainDb = take.gainDb! - 7.5;
    take.gainDb = gainDb;
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: 'verse1', indexes: [0] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const taskId = (r.body.task as TaskJson).id;
    const takes = (h.store.getTask(DEV_OWNER_ID, taskId)!.result as { takes: { segment: string; track: string; sha256: string; gainDb?: number }[] }).takes;
    const lead = takes.find((t) => t.segment === 'verse1' && t.track === 'Vocal')!;
    expect(lead.gainDb).toBe(gainDb);
    const source = await integratedLoudness('ffmpeg', join(dir, 'files', taskId, 'sing', 'take_verse1_vocal.wav'));
    expect(await integratedLoudness('ffmpeg', join(dir, 'takes', `${lead.sha256}.ogg`))).toBeCloseTo(source + gainDb, 0);
  });

  it('a song changed while it ran is refused as Sing is', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const changed = changeLine(song, 'verse1', 0);
    const changedId = await save(h, id, changed);
    const r = await startLines(h, changedId, changed, [{ section: 'verse1', indexes: [0] }]);
    await h.tasks.idle();
    const again = structuredClone(changed);
    const verse = again.songStructure.find((s) => s.name === 'verse1')!;
    verse.bars[0]!.chords = verse.bars[0]!.chords.map(() => 'F#');
    await save(h, changedId, again);
    const applied = await send('POST', `${h.url}/api/tasks/${(r.body.task as TaskJson).id}/apply`);
    expect(applied).toMatchObject({ status: 409, body: { error: 'song_changed', message: CHANGED } });
  });

  it('Sing of only one of two choruses sung alike: its last line fitted to the rest of both, so no line is out of date', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    expect(sungSection(song, 'chorus2').key).toBe(sungSection(song, 'chorus1').key);
    // the choruses' own rests differ: the least of the two is the one both are fitted to
    expect(restAfterOf(song, 'chorus2')).not.toBe(restAfterOf(song, 'chorus1'));
    const least = Math.min(restAfterOf(song, 'chorus1') ?? Infinity, restAfterOf(song, 'chorus2') ?? Infinity);
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'sing', songId: id, song, singerId: 'yue2_female_dry2', sections: ['chorus2'] });
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const sent = (svc.jobs.at(-1)!.params as { sections: SentSection[] }).sections;
    expect(sent.map((s) => [s.segment, s.rest_after_beats])).toEqual([['chorus2', least]]);
    const saved = await songOf(h, await apply(h, (r.body.task as TaskJson).id));
    expect(leadTake(saved, 'chorus2').output.sha256).not.toBe(leadTake(saved, 'chorus1').output.sha256);
    expect(staleLines(saved, leadTake(saved, 'chorus2')).stale).toEqual([]);
    expect(staleLines(saved, leadTake(saved, 'chorus1')).stale).toEqual([]);
  });

  it('effects off the re-sung lines are placed again with replaces', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    // the section with the most effects of the automatic run, and a line of it to sing again
    const counts = new Map<string, number>();
    for (const a of vocalFxOf(song)) if (a.attachedTo.scope === 'segment') counts.set(a.attachedTo.segment, (counts.get(a.attachedTo.segment) ?? 0) + 1);
    const segment = [...counts].sort((a, b) => b[1] - a[1])[0]![0];
    const shared = song.songStructure.map((s) => s.name).filter((n) => n !== segment && song.aiArtifacts.some((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === n && a.output.sha256 === leadTake(song, segment).output.sha256));
    // a line with none of the section's playing effects on it
    const lines = linesOf(song);
    const playing = vocalFxOf(song).filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.muted !== true);
    expect(playing.length).toBeGreaterThan(0);
    const beats = playing.flatMap((a) => {
      const m = fixedMoment({ id: a.id, segment, ...a.vocalFx! }, lines, song.bpm);
      return lines.find((l) => l.segment === segment && l.index === m.line)!.notes.slice(m.firstNote, m.lastNote + 1).map((n) => n.start);
    });
    const k = currentLines(song, segment).findIndex((l) => !beats.some((b) => b >= l.startBeat && b <= l.endBeat));
    expect(k).toBeGreaterThanOrEqual(0);
    const changed = changeLine(song, segment, k);
    // the fake service sings the same audio every time: another gain makes the new take a file of its own
    leadTake(changed, segment).gainDb! -= 0.5;
    const stale = staleLines(changed, leadTake(changed, segment)).stale;
    const indexes = currentLines(changed, segment).flatMap((l, i) => (stale.some((x) => x.startBeat === l.startBeat && x.endBeat === l.endBeat) ? [i] : []));
    expect(indexes).toContain(k);
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: segment, indexes }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const taskId = (r.body.task as TaskJson).id;
    const resung = (h.store.getTask(DEV_OWNER_ID, taskId)!.result as { resung: { segment: string; startBeat: number; endBeat: number }[] }).resung;
    expect(resung).toEqual(indexes.map((i) => ({ segment, startBeat: currentLines(changed, segment)[i]!.startBeat, endBeat: currentLines(changed, segment)[i]!.endBeat })));
    expect(shared.every((n) => !resung.some((x) => x.segment === n))).toBe(true);
    const sid = await apply(h, taskId);
    const saved = await songOf(h, sid);
    const old = vocalFxOf(changed).filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment);
    const { place } = effectsAfterResing(saved, resung);
    // every effect there that is placed again is one of the old ones, in its own place, replacing it; the others are gone
    const placedIds = place.map((p) => p.replaces);
    // the playing ones off the re-sung lines are placed again; the unticked suggestions are gone
    expect(placedIds.filter((x) => playing.some((a) => a.id === x)).sort()).toEqual(playing.map((a) => a.id).sort());
    for (const a of old) if (a.muted === true && a.vocalFx!.approved !== true) expect(placedIds).not.toContain(a.id);
    expect(place.length).toBeGreaterThan(0);
    for (const p of place) expect(p.segment).toBe(segment);
    for (const a of old) {
      const there = vocalFxOf(saved).some((x) => x.id === a.id);
      expect({ id: a.id, there }).toEqual({ id: a.id, there: placedIds.includes(a.id) });
    }
    // the run that renders them again started on the new song, with exactly them
    const fxTask = (await tasksOf(h)).find((t) => t.kind === 'vocalFx' && t.songId === sid)!;
    const options = VocalFxOptionsSchema.parse(h.store.getTask(DEV_OWNER_ID, fxTask.id)!.options);
    expect(options).toEqual({ place, afterResing: true });
    await h.tasks.idle();
    expect(((await tasksOf(h)).find((t) => t.id === fxTask.id)!).state).toBe('ready');
    const rendered = await songOf(h, await apply(h, fxTask.id));
    for (const id2 of placedIds) expect(vocalFxOf(rendered).some((x) => x.id === id2)).toBe(false);
    expect(vocalFxOf(rendered).filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.vocalFx!.approved === true).length).toBeGreaterThan(0);
  });
});
