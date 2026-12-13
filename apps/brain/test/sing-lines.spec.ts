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

import { currentLines, isTakeFresh, leadSungNotes, restAfterOf, staleLines, sungSection, vocalFxOf, type AIArtifact, type Song } from '@casperaki/song-schema';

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
import { generateWithHandForms } from './handFormSong.js';
import { madeSongs } from './madeSongs.js';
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
const once = madeSongs('sing-lines');
const sungSong = (h: Harness) => once('sing-a2', h.store, join(dir, 'takes'), () => singFresh(h));

async function singFresh(h: Harness): Promise<{ id: string; song: Song }> {
  // the hand-written forms: this song's two choruses in a row (chorus2's longer own rest) are what the tests check
  const made = await generateWithHandForms(h.store, { genre: 'brightPop', key: 'C', bpm: 110, seed: 'sing-a2' }, 'Test Song');
  const edited = await send('POST', `${h.url}/api/tracks/edit`, { song: made.song, op: { kind: 'writeMelody' } });
  const lyrics = (await send('POST', `${h.url}/api/tasks`, { kind: 'writeLyrics', songId: made.id, song: edited.body.song })).body.task as TaskJson;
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

/** The least own rest over the sections sung alike with `segment` (one take shared: every chorus of this song), the
 *  room Sing fits their last line to (takeRestAfter). */
const leastRestAlike = (song: Song, segment: string): number =>
  Math.min(...song.songStructure.filter((x) => x.name.replace(/\d+$/u, '') === segment.replace(/\d+$/u, '') && sungSection(song, x.name).key === sungSection(song, segment).key).map((x) => restAfterOf(song, x.name) ?? Infinity));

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
    delete take.singerId;
    const r = await startLines(h, await save(h, id, old), old, [{ section: 'verse1', indexes: [0] }]);
    expect(r).toMatchObject({ status: 409, body: { error: 'old_take', message: 'Sung before line takes: sing this section once to re-sing single lines' } });
  });

  it('records the singer on every lead take with lines (reused sections too)', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const leads = song.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal');
    expect(leads.length).toBeGreaterThan(1);
    for (const t of leads) expect({ lines: t.lines !== undefined, singerId: t.singerId }).toEqual({ lines: true, singerId: 'yue2_female_dry2' });
    // backing takes carry no lines and no singer
    expect(song.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== 'Vocal').every((a) => a.singerId === undefined)).toBe(true);
  });

  it('refuses a lines re-sing by another singer than the take was sung by', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const other = structuredClone(song);
    leadTake(other, 'verse1').singerId = 'u-0123456789ab';
    const r = await startLines(h, await save(h, id, other), other, [{ section: 'verse1', indexes: [0] }]);
    expect(r).toMatchObject({ status: 409, body: { error: 'other_singer', message: 'This section was sung by another singer: sing the whole section to change the singer' } });
  });

  it('refuses a tempo change', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const faster = { ...structuredClone(song), bpm: song.bpm + 4 };
    const r = await startLines(h, await save(h, id, faster), faster, [{ section: 'verse1', indexes: [0] }]);
    expect(r).toMatchObject({ status: 409, body: { error: 'section_changed', message: 'The tempo or chords changed: sing the whole section' } });
  });

  it('a lines re-sing asked for while a vocal effects run waits to be applied waits too, and starts once that run is in (owner 2026-12-12)', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const fx = (await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song })).body.task as TaskJson;
    await h.tasks.idle();
    expect((await tasksOf(h)).find((t) => t.id === fx.id)!.state).toBe('ready');
    const changed = changeLine(song, 'verse1', 0);
    const sid = await save(h, id, changed);
    const r = await startLines(h, sid, changed, [{ section: 'verse1', indexes: [0] }]);
    expect(r.status).toBe(201);
    const resing = r.body.task as TaskJson & { steps: { id: string }[] };
    expect(resing.steps.map((st) => st.id)).toEqual(['wait']);
    await h.tasks.idle();
    expect((await tasksOf(h)).find((t) => t.id === resing.id)!.steps!.map((st) => st.id)).toEqual(['wait']);
    await apply(h, fx.id);
    await h.tasks.idle();
    const after = (await tasksOf(h)).find((t) => t.id === resing.id)!;
    expect(after.state).toBe('ready');
    const saved = await songOf(h, await apply(h, resing.id));
    expect(staleLines(saved, leadTake(saved, 'verse1')).stale).toEqual([]);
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

  it('a deleted lead note greys only its line, which re-sings alone; the others are kept', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const before = currentLines(song, 'verse1');
    const k = before.findIndex((l) => l.notes.length >= 2);
    expect(k).toBeGreaterThanOrEqual(0);
    // the written note sung as line k's last note (phrasing never reorders notes: the n-th written is the n-th sung)
    const changed = structuredClone(song);
    const last = before[k]!.notes.at(-1)!;
    const at = leadSungNotes(changed, 'verse1').notes.findIndex((n) => n.start === last.start && n.midi === last.midi);
    expect(at).toBeGreaterThanOrEqual(0);
    const bars = changed.arrangement['verse1']!.overrides!['Vocal']!.bars as unknown as { notes?: Record<string, Ev[]> }[];
    const written = bars
      .flatMap((bar, i) => Object.entries(bar.notes ?? {}).flatMap(([beat, evs]) => evs.filter((e) => e.type === 'vocalNote').map((e) => ({ bar, beat, e, t: i * 4 + Number.parseFloat(beat) }))))
      .sort((a, b) => a.t - b.t);
    const gone = written[at]!;
    gone.bar.notes![gone.beat] = gone.bar.notes![gone.beat]!.filter((e) => e !== gone.e);
    const take = leadTake(changed, 'verse1');
    expect(isTakeFresh(changed, take)).toBe(true);
    const now = currentLines(changed, 'verse1');
    expect(staleLines(changed, take).stale).toEqual([{ startBeat: now[k]!.startBeat, endBeat: now[k]!.endBeat }]);
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: 'verse1', indexes: [k] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const sent = (svc.jobs.at(-1)!.params as { sections: SentSection[] }).sections[0]!;
    expect(sent.sing_lines).toEqual([k]);
    expect(sent.kept_lines!.map((l) => l.index)).toEqual(now.map((_, i) => i).filter((i) => i !== k));
    const saved = await songOf(h, await apply(h, (r.body.task as TaskJson).id));
    const resung = leadTake(saved, 'verse1');
    expect(resung.singerId).toBe('yue2_female_dry2');
    expect(isTakeFresh(saved, resung)).toBe(true);
    expect(staleLines(saved, resung).stale).toEqual([]);
  });

  /** Edits line 0 of `edited` (one of two choruses sung alike) and re-sings only that line: the other chorus keeps its
   *  takes, and neither chorus has a line out of date, at the edit or after the re-sing (more room after a line keeps
   *  it fresh, whichever chorus has the longer own rest). */
  async function resingOneChorus(edited: 'chorus1' | 'chorus2', untouched: 'chorus1' | 'chorus2'): Promise<void> {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    // in this song chorus2 has the longer own rest
    expect(restAfterOf(song, 'chorus2')!).toBeGreaterThan(restAfterOf(song, 'chorus1')!);
    // the two are sung as one (one take shared)
    expect(leadTake(song, edited).output.sha256).toBe(leadTake(song, untouched).output.sha256);
    const before = song.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === untouched && a.kind === 'soulx-vocal');
    const changed = changeLine(song, edited, 0);
    // the fake service sings the same audio every time: another gain makes the new take a file of its own
    leadTake(changed, edited).gainDb! -= 0.5;
    const lines = currentLines(changed, edited);
    // at the edit: only the changed line is out of date; the untouched chorus is fully fresh
    expect(staleLines(changed, leadTake(changed, edited)).stale).toEqual([{ startBeat: lines[0]!.startBeat, endBeat: lines[0]!.endBeat }]);
    expect(staleLines(changed, leadTake(changed, untouched)).stale).toEqual([]);
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: edited, indexes: [0] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const params = svc.jobs.at(-1)!.params as { sections: SentSection[] };
    expect(params.sections.map((s) => [s.segment, s.sing_lines])).toEqual([[edited, [0]]]);
    const saved = await songOf(h, await apply(h, (r.body.task as TaskJson).id));
    // the untouched chorus keeps its takes as they were (the old files, the old output)
    expect(saved.aiArtifacts.filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === untouched && a.kind === 'soulx-vocal')).toEqual(before);
    const take = leadTake(saved, edited);
    expect(take.output.sha256).not.toBe(leadTake(saved, untouched).output.sha256);
    expect(take.lines!.length).toBe(currentLines(saved, edited).length);
    // the kept last line keeps the room it was sung with (the least rest after either chorus)
    const least = leastRestAlike(song, edited);
    expect(take.lines!.at(-1)!.fitTo).toBe(song.songStructure.find((x) => x.name === edited)!.bars.length * 4 + least);
    expect(staleLines(saved, take).stale).toEqual([]);
    expect(staleLines(saved, leadTake(saved, untouched)).stale).toEqual([]);
  }

  it('re-sings one chorus without touching a chorus that did not change', async () => {
    // the edited chorus has the longer own rest
    await resingOneChorus('chorus2', 'chorus1');
  });

  it('the untouched chorus with the longer own rest stays fresh when its twin is edited and re-sung', async () => {
    await resingOneChorus('chorus1', 'chorus2');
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

  it('a second re-sing asked for while one runs waits, then starts from the song with the first one in (owner 2026-12-12)', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const lines = currentLines(song, 'verse1');
    expect(lines.length).toBeGreaterThan(1);
    const sid = await save(h, id, song);
    const first = await startLines(h, sid, song, [{ section: 'verse1', indexes: [0] }]);
    expect(first.status).toBe(201);
    const second = await startLines(h, sid, song, [{ section: 'verse1', indexes: [1] }]);
    expect(second.status).toBe(201);
    const waiting = second.body.task as TaskJson & { steps: { id: string }[] };
    expect(waiting.steps.map((st) => st.id)).toEqual(['wait']);
    await h.tasks.idle();
    const jobs = svc.jobs.length;
    // the first goes in; its vocal effects run too, then the second starts
    const afterFirst = await apply(h, (first.body.task as TaskJson).id);
    expect(afterFirst).toBeTruthy();
    for (;;) {
      await h.tasks.idle();
      const fx = (await tasksOf(h)).find((t) => t.kind === 'vocalFx' && t.state === 'ready');
      if (!fx) break;
      await apply(h, fx.id);
    }
    const sings = svc.jobs.slice(jobs).filter((j) => (j.params as { stage: string }).stage === 'sing');
    expect(sings).toHaveLength(1);
    const sent = (sings[0]!.params as { sections: SentSection[] }).sections[0]!;
    expect(sent.sing_lines).toEqual([1]);
    const now = (await tasksOf(h)).find((t) => t.id === waiting.id)!;
    expect(now.state).toBe('ready');
    const saved = await songOf(h, await apply(h, waiting.id));
    expect(leadTake(saved, 'verse1').singerId).toBe('yue2_female_dry2');
  });

  it('a chorus edit changes every chorus; re-singing from one chorus re-sings them all, sung once (owner 2026-12-12)', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const choruses = song.songStructure.map((s) => s.name).filter((n) => /^chorus\d+$/u.test(n));
    expect(choruses.length).toBeGreaterThan(1);
    // the same note changed in every chorus, as an edit of the shared chorus melody does
    let changed = song;
    for (const c of choruses) changed = changeLine(changed, c, 0);
    leadTake(changed, choruses[0]!).gainDb! -= 0.5;
    for (const c of choruses.slice(1)) leadTake(changed, c).gainDb = leadTake(changed, choruses[0]!).gainDb!;
    for (const c of choruses) expect(staleLines(changed, leadTake(changed, c)).stale.length).toBeGreaterThan(0);
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: choruses[1]!, indexes: [0] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const sent = (svc.jobs.at(-1)!.params as { sections: SentSection[] }).sections;
    expect(sent).toHaveLength(1);
    const saved = await songOf(h, await apply(h, (r.body.task as TaskJson).id));
    for (const c of choruses) expect({ c, stale: staleLines(saved, leadTake(saved, c)).stale }).toEqual({ c, stale: [] });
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
    const least = leastRestAlike(song, 'chorus2');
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
    expect(options).toEqual({ place, afterResing: resung });
    await h.tasks.idle();
    expect(((await tasksOf(h)).find((t) => t.id === fxTask.id)!).state).toBe('ready');
    const renderedId = await apply(h, fxTask.id);
    const rendered = await songOf(h, renderedId);
    for (const id2 of placedIds) expect(vocalFxOf(rendered).some((x) => x.id === id2)).toBe(false);
    expect(vocalFxOf(rendered).filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.vocalFx!.approved === true).length).toBeGreaterThan(0);

    // Bright Pop adds effects at once: a run that suggests only on the re-sung lines follows; every other effect of
    // the song stays exactly as it was
    const within = (await tasksOf(h)).find((t) => t.kind === 'vocalFx' && t.songId === renderedId)!;
    expect(VocalFxOptionsSchema.parse(h.store.getTask(DEV_OWNER_ID, within.id)!.options)).toEqual({ within: resung });
    await h.tasks.idle();
    expect(((await tasksOf(h)).find((t) => t.id === within.id)!).state).toBe('ready');
    const after = await songOf(h, await apply(h, within.id));
    const fxIds = (x: Song) => vocalFxOf(x).map((a) => a.id);
    for (const a of vocalFxOf(rendered)) expect(vocalFxOf(after).find((x) => x.id === a.id)).toEqual(a);
    const afterLines = linesOf(after);
    for (const a of vocalFxOf(after).filter((x) => !fxIds(rendered).includes(x.id))) {
      const m = fixedMoment({ id: a.id, segment: a.attachedTo.scope === 'segment' ? a.attachedTo.segment : '', ...a.vocalFx! }, afterLines, after.bpm);
      const start = afterLines.find((l) => l.segment === m.segment && l.index === m.line)!.notes[m.firstNote]!.start;
      expect({ id: a.id, inside: resung.some((r) => r.segment === m.segment && start >= r.startBeat && start < r.endBeat) }).toEqual({ id: a.id, inside: true });
    }
  });

  it('a re-sing that cannot go in (an effect whose words were changed since) fails with the reason, and Sing works again (owner 2026-12-12: "Already singing")', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const fx = vocalFxOf(song).find((a) => a.muted !== true && a.attachedTo.scope === 'segment')!;
    const segment = fx.attachedTo.scope === 'segment' ? fx.attachedTo.segment : '';
    const changed = changeLine(song, segment, 0);
    changed.aiArtifacts.find((a) => a.id === fx.id)!.vocalFx!.words = 'words nobody sings';
    leadTake(changed, segment).gainDb! -= 0.5;
    const r = await startLines(h, await save(h, id, changed), changed, [{ section: segment, indexes: [0] }]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const taskId = (r.body.task as TaskJson).id;
    const applied = await send('POST', `${h.url}/api/tasks/${taskId}/apply`);
    expect(applied).toMatchObject({ status: 409, body: { error: 'cannot_apply' } });
    expect((applied.body as { message: string }).message).toMatch(/words nobody sings/u);
    const task = h.store.getTask(DEV_OWNER_ID, taskId)!;
    expect({ state: task.state, message: task.message }).toEqual({ state: 'failed', message: (applied.body as { message: string }).message });
    // no finished sing waits any more: Sing starts
    const again = await startLines(h, h.store.findProject(DEV_OWNER_ID, id)!.songId, changed, [{ section: segment, indexes: [0] }]);
    expect(again.status).toBe(201);
  });

  it('effectsAfterResing: an effect on the line right after a re-sung one (starting exactly at its end) is kept; one whose words are gone off the re-sung lines is an error', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const lines = linesOf(song);
    const fx = vocalFxOf(song).find((a) => a.muted !== true && a.vocalFx!.approved !== true)!;
    const segment = fx.attachedTo.scope === 'segment' ? fx.attachedTo.segment : '';
    const m = fixedMoment({ id: fx.id, segment, ...fx.vocalFx! }, lines, song.bpm);
    const start = lines.find((l) => l.segment === segment && l.index === m.line)!.notes[m.firstNote]!.start;
    // the section's take re-sung: the effect's take is no longer the song's
    const resungSong = structuredClone(song);
    leadTake(resungSong, segment).output.sha256 = 'f'.repeat(64);
    // a re-sung line that ends exactly where the effect's line starts: the effect is not on it
    const before = [{ segment, startBeat: start - 2, endBeat: start }];
    const kept = effectsAfterResing(resungSong, before);
    expect(kept.place.map((p) => p.replaces)).toContain(fx.id);
    expect(kept.drop).not.toContain(fx.id);
    // one that runs past the effect's first note: it is on it (unapproved: dropped)
    expect(effectsAfterResing(resungSong, [{ segment, startBeat: start - 2, endBeat: start + 0.01 }]).drop).toContain(fx.id);
    // its words no longer sung, and its place on no re-sung line: an error naming it
    const renamed = structuredClone(resungSong);
    renamed.aiArtifacts.find((a) => a.id === fx.id)!.vocalFx!.words = 'words nobody sings';
    expect(() => effectsAfterResing(renamed, [{ segment, startBeat: start + 40, endBeat: start + 44 }])).toThrow(/words nobody sings/u);
    // one placed when the section was one long line runs on into the re-sung line: dropped, not an error (owner's song
    // 2026-12-12: a hard tune over the whole verse blocked re-singing lines 2–4)
    const spanning = structuredClone(renamed);
    const v = spanning.aiArtifacts.find((a) => a.id === fx.id)!.vocalFx!;
    v.endSec = v.startSec + ((start + 41 - (start - 0.5)) * 60) / song.bpm;
    expect(effectsAfterResing(spanning, [{ segment, startBeat: start + 40, endBeat: start + 44 }]).drop).toContain(fx.id);
  });
});
