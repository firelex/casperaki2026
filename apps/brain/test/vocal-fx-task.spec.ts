// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §5): the vocalFx task against a fake vocals
// service. The moments are chosen (the rules and a language model reading the lyrics), sent to the service's fx stage
// with the sung takes, and the patches it renders are stored as takes; the result goes in only while the takes it was
// made from are still the song's; the preview route plays a patch with and without its effect.

import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { OLD_VOCAL_FX_PREVIEW, type AIArtifact, RAP_TRACK, sectionStartSec, VOCAL_FX_KIND, VOCAL_FX_MODE, vocalFxOf, vocalFxTakeOf, vocalTakeFingerprint, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { TAKE_DELAY_MS } from '../src/sing/singTask.js';
import type { ServiceResult, VocalsClient } from '../src/sing/vocalsClient.js';
import { openSongsStore, type SongsStore, type TaskJobs, type TaskStep } from '../src/store.js';
import type { BackgroundTasks } from '../src/tasks/tasks.js';
import { sectionLabel } from '../src/ace/aceLayerTask.js';
import { withoutSpan } from '../src/routes/vocalFx.js';
import { chooseMoments, copyMoments, type Candidate, fitsMelody, fixedMoment, hardTuneEnd, lineWords, linesOf, melodyCandidates, momentWords, tickMoments } from '../src/vocalFx/moments.js';
import { applyAceLayer, applyRapLyrics, approveVocalFx, generatorParams, isRapClip, rejectVocalFx, setTakesMuted, setVocalFxOn, VOCAL_FX_REJECTED_PARAM, vocalFxRejectedOf } from '@casperaki/arrangement';
import { FRESH_CHOICE, freshChoice, hasFxTakes, keptEffects, NO_TAKES, placeInputProblem, playingLeadTakes, planMoment, RAP_CHANGED, runVocalFx, serviceMoment, VOCAL_FX_CHANGED, vocalFxInto, type VocalFxContext } from '../src/vocalFx/vocalFxTask.js';
import { RAP_LINES_NOT_KEPT, RAP_LYRICS_EDITED } from '../src/vocalFx/rapAlign.js';
import { fakeLyricModel } from './fakeLyricModel.js';
import { fakeVocalLevel } from './fakeVocalLevel.js';
import { startFakeVocalsService, toneWav, type FakeVocalsService } from './fakeVocalsService.js';

interface Harness { url: string; store: SongsStore; tasks: BackgroundTasks; stop: () => Promise<void> }
interface TaskJson { id: string; kind: string; songId: string; state: string; message?: string; steps: TaskStep[] }

let dir: string;
/** The song title the task is given. */
const TITLE = 'Night Call';
let svc: FakeVocalsService;
const brains: Harness[] = [];

/** The cues the test model answers the vocal FX prompt with (none: the melody's moments are used). */
let fxCues: unknown[] = [];

/** The lyric writer of the tests, answering the vocal FX prompt with `fxCues`. */
function model(): ChatModel {
  const lyrics = fakeLyricModel();
  return {
    complete: (messages: readonly ChatMessage[], options: { readonly thinking: boolean }) =>
      messages.some((m) => m.content.includes('vocal effects')) ? Promise.resolve(JSON.stringify({ cues: fxCues })) : lyrics.complete(messages, options),
  };
}

async function boot(store: SongsStore): Promise<Harness> {
  const env = { VOCALS_SERVICE_URL: svc.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') } as NodeJS.ProcessEnv;
  const app = createApp(loadConfig(env), { store, lyricModel: model(), singPollMs: 5, vocalLevel: fakeVocalLevel() });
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

/** A saved project whose song has a melody and written lyrics. */
async function songWithLyrics(h: Harness, seed: string): Promise<{ id: string; song: Song }> {
  const made = await send('POST', `${h.url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 110, seed });
  const edited = await send('POST', `${h.url}/api/tracks/edit`, { song: made.body.song, op: { kind: 'writeMelody' } });
  expect(edited.status).toBe(200);
  const task = (await send('POST', `${h.url}/api/tasks`, { kind: 'writeLyrics', songId: made.body.id, song: edited.body.song })).body.task as TaskJson;
  await h.tasks.idle();
  const applied = await send('POST', `${h.url}/api/tasks/${task.id}/apply`);
  expect(applied.status).toBe(200);
  const id = applied.body.songId as string;
  return { id, song: (await send('GET', `${h.url}/api/songs/${id}`)).body.song as Song };
}

/** A saved project whose song is sung (every sung section has its lead take). */
async function sungSong(h: Harness, seed = 'vocal-fx'): Promise<{ id: string; song: Song }> {
  const { id, song } = await songWithLyrics(h, seed);
  const r = await send('POST', `${h.url}/api/tasks`, { kind: 'sing', songId: id, song, singerId: 'yue2_female_dry2' });
  expect(r.status).toBe(201);
  await h.tasks.idle();
  const applied = await send('POST', `${h.url}/api/tasks/${(r.body.task as TaskJson).id}/apply`);
  expect(applied.status).toBe(200);
  const sid = applied.body.songId as string;
  return { id: sid, song: (await send('GET', `${h.url}/api/songs/${sid}`)).body.song as Song };
}

type Moment = { id: string; effect: string; words: string; word_start_s: number; word_end_s: number; notes: [number, number, number][]; words_start_s?: number; gap_start_s?: number; gap_end_s?: number };
type Section = { segment: string; audio: string; moments: Moment[]; previous?: { audio: string; start_s: number } | null };

/** An in-process vocals service: the fx stage renders the moments `places` picks (by default the first two: a tone
 *  each, and a preview for an add effect) and drops the others for having no clear start; `error` fails the job. */
function fakeClient(places: (ids: string[]) => string[] = (ids) => ids.slice(0, 2), error?: string, extra: (m: Moment) => Record<string, unknown> = () => ({})) {
  const submitted: Record<string, unknown>[] = [];
  const add = new Set(['delay_throw', 'reverse_swell', 'stutter', 'echo', 'reverb_throw', 'syllable_delay', 'reverb_bloom', 'ping_pong_stutter', 'rhyme_stack', 'low_double']);
  const fxJson = () => {
    const sections = submitted[0]!['sections'] as Section[];
    const every = sections.flatMap((s) => s.moments.map((m) => ({ s, m })));
    const keep = new Set(places(every.map(({ m }) => m.id)));
    const all = [...every.filter(({ m }) => keep.has(m.id)), ...every.filter(({ m }) => !keep.has(m.id))];
    return {
      patches: all.slice(0, keep.size).map(({ s, m }) => ({
        id: m.id,
        segment: s.segment,
        file: `${m.id}.wav`,
        ...(add.has(m.effect) ? { preview_file: `${m.id}_preview.wav`, without_file: `${m.id}_without.wav`, preview_start_s: m.word_start_s - 0.03, preview_end_s: m.word_end_s + 0.5 } : {}),
        start_s: m.word_start_s - 0.03,
        end_s: m.word_end_s,
        ...extra(m),
      })),
      dropped: all.slice(keep.size).map(({ m }) => ({ id: m.id, why: 'no clear start of the word in the audio' })),
    };
  };
  const client = {
    submit: async (p: Record<string, unknown>) => {
      submitted.push(p);
      return 'job-1';
    },
    result: async (): Promise<ServiceResult> => {
      if (error !== undefined) return { state: 'error', error, steps: [] } as unknown as ServiceResult;
      const { patches } = fxJson();
      const files = patches.flatMap((p) => [p.file, ...('preview_file' in p ? [p.preview_file as string] : []), ...('without_file' in p ? [p.without_file as string] : [])]);
      return {
        state: 'done',
        error: null,
        steps: [{ id: 'fx:render', label: 'Render the effects', state: 'done', started: 1_700_000_000, finished: 1_700_000_001, text: '2 effects', numbers: {}, files }],
      } as ServiceResult;
    },
    file: async (_job: string, name?: string) => (name === undefined ? Buffer.from(JSON.stringify(fxJson())) : toneWav(0.4)),
    cancel: async () => true,
  };
  return { client: client as unknown as VocalsClient, submitted, fxJson };
}

/** Whether a patch is a copy of a chosen moment into another section of its type (copyMoments): its reason says so. */
const isCopy = (p: { fx: { reason: string } }) => p.fx.reason.startsWith('Like the one in ');

/** The ids the task gives each chosen position's moments (vocalFxTask chooseFor): the top-ranked ones m0, m1, … in
 *  chosen order, then the alternatives of each in turn. */
function groupIds(chosen: readonly { alternatives: readonly unknown[] }[]): string[][] {
  let next = chosen.length;
  return chosen.map((c, i) => [`m${i}`, ...c.alternatives.map(() => `m${next++}`)]);
}

/** The patch (not a copy) of a moment: its section, effect and words. */
function patchOf<P extends { segment: string; fx: { effect: string; words: string; reason: string } }>(patches: readonly P[], c: Candidate, lines: Parameters<typeof momentWords>[1]): P {
  const p = patches.find((x) => !isCopy(x) && x.segment === c.segment && x.fx.effect === c.effect && x.fx.words === momentWords(c, lines));
  if (!p) throw new Error(`no patch of the ${c.effect} on ${c.segment} line ${c.line}`);
  return p;
}

/** The song with its suggested dropout (Task R4) rejected, so the run chooses as it did before dropouts: for the tests
 *  of every moment sent to the service, of alternatives and of copies, which a dropout (never sent, never copied, one
 *  slot of the ten) would change. */
function withoutDropout(song: Song): Song {
  const lines = linesOf(song);
  const drops = melodyCandidates(song, lines, TITLE).filter((c) => c.effect === 'dropout');
  const block = song.generator!.params as Record<string, unknown>;
  const inner = generatorParams(song).params ?? {};
  const rejected = drops.map((c) => ({ segment: c.segment, effect: 'dropout', words: momentWords(c, lines) }));
  return { ...song, generator: { ...song.generator!, params: { ...block, params: { ...inner, [VOCAL_FX_REJECTED_PARAM]: rejected } } } } as Song;
}

/** A language model that fails the test when it is asked anything. */
const noModel: ChatModel = { complete: () => Promise.reject(new Error('the language model was asked again')) };

describe('the vocalFx task', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vocal-fx-task-'));
    svc = await startFakeVocalsService();
  });
  afterEach(async () => {
    fxCues = [];
    for (const b of brains.splice(0)) await b.stop();
    await svc.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const ctxOf = (song: Song, client: VocalsClient, over: Partial<VocalFxContext> = {}) => {
    let steps: TaskStep[] = [];
    let jobs: TaskJobs | null = null;
    const ctx: VocalFxContext = {
      input: song,
      model: model(),
      title: TITLE,
      client,
      takesDir: join(dir, 'takes'),
      filesDir: join(dir, 'files', 'fx-task'),
      ffmpegBin: 'ffmpeg',
      pollMs: 1,
      signal: new AbortController().signal,
      jobs: null,
      setJobs: (j) => (jobs = j),
      setSteps: (s) => (steps = s),
      now: () => '2026-11-29T00:00:00.000Z',
      ...over,
    };
    return { ctx, steps: () => steps, jobs: () => jobs };
  };

  it('sends no key to the fx stage (a hard tune locks to the written notes), and a song without a key still runs', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h, 'vocal-fx-key');
    const { client, submitted } = fakeClient();
    const keyless = { ...song, key: '' } as Song;
    await runVocalFx(ctxOf(keyless, client).ctx);
    expect(submitted).toHaveLength(1);
    expect(Object.keys(submitted[0]!).sort()).toEqual(['bpm', 'sections', 'stage']);
    expect(submitted[0]!).not.toHaveProperty('key');
  });

  it('renders the chosen moments, stores two patches as takes and names the dropped ones', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    // the service places the first two positions' top-ranked moments (m0, m1: chosen.slice(0, 2) below), not an
    // alternative sent between them
    const { client, submitted, fxJson } = fakeClient((ids) => ids.filter((id) => id === 'm0' || id === 'm1'));
    const run = ctxOf(song, client);
    const result = await runVocalFx(run.ctx);

    // The request: the fx stage, the tempo, one section per take with moments, each take decoded to stereo 44.1 kHz.
    expect(submitted).toHaveLength(1);
    const p = submitted[0]!;
    expect(p['stage']).toBe('fx');
    expect(p['bpm']).toBe(song.bpm);
    // no key: the service's hard tune locks the voice to the moment's written notes
    expect(p).not.toHaveProperty('key');
    const sections = p['sections'] as Section[];
    expect(sections.length).toBeGreaterThan(0);
    for (const s of sections) {
      const wav = Buffer.from(s.audio, 'base64');
      expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
      expect(wav.readUInt16LE(22)).toBe(2);
      expect(wav.readUInt32LE(24)).toBe(44100);
      for (const m of s.moments) expect(m.id).toMatch(/^[A-Za-z0-9_.:-]+$/u);
    }
    // A section with an effect that may start before it (a reverse swell, a lead-in stutter) is sent the previous
    // section's playing lead take, decoded the same, with its start from this section's; null where none sang there.
    // Other sections are sent none (their previews start inside the section).
    const takes = playingLeadTakes(song);
    const order = song.songStructure.map((x) => x.name);
    for (const s of sections) {
      const early = s.moments.some((m) => m.effect === 'reverse_swell' || m.effect === 'stutter' || m.effect === 'ping_pong_stutter');
      if (!early) {
        expect(s.previous).toBeUndefined();
        continue;
      }
      const prev = order[order.indexOf(s.segment) - 1];
      if (prev === undefined || !takes.has(prev)) {
        expect(s.previous).toBeNull();
        continue;
      }
      expect(s.previous!.start_s).toBeCloseTo(sectionStartSec(song, prev) - sectionStartSec(song, s.segment), 9);
      const wav = Buffer.from(s.previous!.audio, 'base64');
      expect([wav.toString('ascii', 0, 4), wav.readUInt16LE(22), wav.readUInt32LE(24)]).toEqual(['RIFF', 2, 44100]);
    }
    expect(sections.some((s) => s.previous != null)).toBe(true);
    // The times: beats from the section start in seconds, plus the take's delay; a note ends where the voice stops.
    const lines = linesOf(song);
    const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm);
    const first = chosen[0]!;
    const line = lines.find((l) => l.segment === first.segment && l.index === first.line)!;
    const m0 = sections.find((s) => s.segment === first.segment)!.moments[0]!;
    const note0 = line.notes[first.firstNote]!;
    const sec = (beats: number) => (beats * 60) / song.bpm + TAKE_DELAY_MS / 1000;
    expect(m0.word_start_s).toBeCloseTo(sec(note0.start), 9);
    expect(m0.word_end_s).toBeCloseTo(sec(line.sungEnds[first.lastNote]!), 9);
    expect(m0.notes[0]).toEqual([m0.word_start_s, sec(line.sungEnds[first.firstNote]!), note0.midi]);
    // every moment's end is the voice's: never before the written end
    for (const c of chosen) {
      const l = lines.find((x) => x.segment === c.segment && x.index === c.line)!;
      expect(l.sungEnds[c.lastNote]!).toBeGreaterThanOrEqual(l.notes[c.lastNote]!.start + l.notes[c.lastNote]!.duration);
    }

    // The result: two patches, stored as takes, with the service's times; the rest dropped and named. The chosen
    // dropout (Task R4) is not sent: its patch is its span, with no audio, first.
    const chosenDropouts = chosen.filter((c) => c.effect === 'dropout');
    expect(chosenDropouts).toHaveLength(1);
    const bandPatches = result.patches.filter((x) => x.fx.mode === 'band');
    expect(bandPatches.map((x) => [x.segment, x.fx.effect, x.sha256, x.on])).toEqual(chosenDropouts.map((c) => [c.segment, 'dropout', undefined, c.on]));
    const rendered = result.patches.filter((x) => x.fx.mode !== 'band');
    expect(rendered).toHaveLength(2);
    const fx = fxJson();
    for (const [i, patch] of rendered.entries()) {
      expect(existsSync(join(dir, 'takes', `${patch.sha256}.ogg`))).toBe(true);
      expect(patch.fx.startSec).toBe(fx.patches[i]!.start_s);
      expect(patch.fx.endSec).toBe(fx.patches[i]!.end_s);
      expect(patch.fx.mode).toBe(VOCAL_FX_MODE[patch.fx.effect]);
      if (patch.fx.mode === 'add') {
        expect(existsSync(join(dir, 'takes', `${patch.fx.previewSha256!}.ogg`))).toBe(true);
        // the preview's span without the effect, as the service made it (before 0: the previous section's take)
        expect(existsSync(join(dir, 'takes', `${patch.fx.previewWithoutSha256!}.ogg`))).toBe(true);
        expect(patch.fx.previewStartSec).toBe(fx.patches[i]!.preview_start_s);
      } else expect([patch.fx.previewSha256, patch.fx.previewWithoutSha256]).toEqual([undefined, undefined]);
      const take = song.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === patch.segment && a.attachedTo.instrument === 'Vocal')!;
      expect(patch.takeSha256).toBe(take.output.sha256);
    }
    // the ticked moments the service dropped make room: placed moments the tick rules allow are ticked instead
    const placed = chosen.slice(0, 2);
    const ticked = tickMoments([...placed].sort((a, b) => a.rank - b.rank), (c) => c.position, new Set(placed.filter((c) => c.on)));
    expect(rendered.map((x) => x.on)).toEqual(placed.map((c) => ticked.has(c)));
    const lost = result.dropped.filter((d) => d.why === 'no clear start of the word in the audio');
    expect(lost).toHaveLength(fx.dropped.length);

    // The steps: choosing (naming what was dropped), the service's, storing.
    expect(run.steps().map((s) => [s.id, s.state])).toEqual([
      ['moments', 'done'],
      ['fx:render', 'done'],
      ['store', 'done'],
    ]);
    for (const d of result.dropped) expect(run.steps()[0]!.text).toContain(d.why);
    expect(run.jobs()).toEqual({ fx: 'job-1' });
    expect(existsSync(join(dir, 'files', 'fx-task', 'moments.json'))).toBe(true);
  });

  it('ticks the next suggestion the tick rules allow when the service drops a ticked moment', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const lines = linesOf(song);
    const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm);
    const ids = groupIds(chosen);
    // the ticked moment whose loss lets an unticked one in (the fixture must have one)
    const freedBy = (drop: number) =>
      tickMoments(
        chosen.filter((_, i) => i !== drop).sort((a, b) => a.rank - b.rank),
        (c) => c.position,
        new Set(chosen.filter((c, i) => c.on && i !== drop)),
      );
    const firstOn = chosen.findIndex((c, i) => c.on && chosen.some((u) => !u.on && freedBy(i).has(u)));
    expect(firstOn).toBeGreaterThanOrEqual(0);
    const freed = freedBy(firstOn);
    const promoted = chosen.filter((c) => freed.has(c) && !c.on);
    // the service renders none of its position's effects (one of its alternatives would play in its place)
    const { client } = fakeClient((all) => all.filter((id) => !ids[firstOn]!.includes(id)));
    const run = ctxOf(song, client);
    const result = await runVocalFx(run.ctx);
    const placed = chosen.filter((_, i) => i !== firstOn);
    // the copies into other sections of the same type (copyMoments) follow their originals' ticks, counting in no cap
    const own = result.patches.filter((p) => !isCopy(p));
    expect(placed.map((c) => patchOf(own, c, lines).on)).toEqual(placed.map((c) => freed.has(c)));
    expect(own.filter((p) => p.on).length).toBe(chosen.filter((c) => c.on).length - 1 + promoted.length);
    expect(run.steps()[0]!.text).toContain('ticked instead:');
  });

  it('a failure of the fx stage on the audio asks for another run; another failure does not', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const audio = "fx: m9 (reverse_swell, chorus3, 'Casper'): vocal fx: the word at 0-0.5 s is silent";
    // a message without a full stop at its end gets one before the advice (the owner's run read "...the take Run Add...")
    await expect(runVocalFx(ctxOf(song, fakeClient(undefined, audio).client).ctx)).rejects.toThrow(`${audio}. Run Add vocal FX again for a fresh choice of moments.`);
    expect(FRESH_CHOICE).toBe('Run Add vocal FX again for a fresh choice of moments.');
    const none = 'fx: no moment could be placed: m0: no clear start of the word in the audio';
    await expect(runVocalFx(ctxOf(song, fakeClient(undefined, none).client).ctx)).rejects.toThrow(`${none}. ${FRESH_CHOICE}`);
    expect(freshChoice('fx: m1 (echo, verse1, \'la\'): the words are silent.')).toBe(`fx: m1 (echo, verse1, 'la'): the words are silent. ${FRESH_CHOICE}`);
    expect(freshChoice('fx: m1 (echo, verse1, \'la\'): why?')).toBe(`fx: m1 (echo, verse1, 'la'): why? ${FRESH_CHOICE}`);
    const bad = "fx: param 'bpm' must be positive, got 0";
    const err = await runVocalFx(ctxOf(song, fakeClient(undefined, bad).client).ctx).catch((e: Error) => e);
    expect((err as Error).message).toBe(bad);
  });

  it('a hard tune is suggested again (WORLD rebuild) and sent with its span through the sung release; never a word stutter', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const lines = linesOf(song);
    const tuned = lines.find((l) => fitsMelody({ segment: l.segment, line: l.index, firstNote: 0, lastNote: l.notes.length - 1, effect: 'hardTune', reason: 'r', source: 'lyrics', strength: 0 }, lines, song.bpm) === null)!;
    expect(tuned).toBeDefined();
    // the model may cue a hard tune again: it is sent, its span ending where hardTuneEnd says, its notes as sung
    fxCues = [{ section: sectionLabel(tuned.segment), line: tuned.index + 1, word: lineWords(tuned)[0]!.text, effect: 'hardTune', reason: 'A robot line.' }];
    const { client, submitted } = fakeClient((ids) => ids);
    await runVocalFx(ctxOf(song, client).ctx);
    fxCues = [];
    const sent = (submitted[0]!['sections'] as Section[]).find((x) => x.segment === tuned.segment)!.moments.find((m) => m.effect === 'hard_tune')!;
    expect(sent).toBeDefined();
    const sec = (beats: number) => (beats * 60) / song.bpm + TAKE_DELAY_MS / 1000;
    const last = tuned.notes.length - 1;
    expect(sent.word_end_s).toBeCloseTo(sec(hardTuneEnd(tuned, lines, song.bpm)), 9);
    expect(sent.word_end_s).toBeGreaterThan(sec(tuned.sungEnds[last]!));
    expect(sent.notes).toEqual(tuned.notes.map((n, k) => [sec(n.start), sec(tuned.sungEnds[k]!), n.midi]));
    // a word stutter cue is still refused (retired)
    fxCues = [{ section: sectionLabel(tuned.segment), line: tuned.index + 1, word: lineWords(tuned)[0]!.text, effect: 'wordStutter', reason: 'x' }];
    await expect(runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx)).rejects.toThrow(/"wordStutter" is not one of the effects/u);
    fxCues = [];
  });

  it('names in the step text each hard-tuned note the singer sang far from the melody (a hard tune still rendered: resumed)', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const lines = linesOf(song);
    // a hard tune is no longer chosen, but a job sent before (resumed: its moments read back) may still render one
    const tuned = lines.find((l) => fitsMelody({ segment: l.segment, line: l.index, firstNote: 0, lastNote: l.notes.length - 1, effect: 'hardTune', reason: 'r', source: 'lyrics', strength: 0 }, lines, song.bpm) === null)!;
    const word = lineWords(tuned)[0]!;
    const { chosen } = chooseMoments([{ segment: tuned.segment, line: tuned.index, firstNote: 0, lastNote: tuned.notes.length - 1, effect: 'hardTune', reason: 'A robot line.', source: 'lyrics', strength: 0 }], lines, song.bpm);
    const take = playingLeadTakes(song).get(tuned.segment)!;
    const planned = planMoment(chosen[0]!, 0, lines, song.bpm, take.output.sha256);
    const resume = (client: VocalsClient) => {
      const run = ctxOf(song, client, { jobs: { fx: 'job-1' }, model: noModel });
      mkdirSync(run.ctx.filesDir, { recursive: true });
      writeFileSync(join(run.ctx.filesDir, 'moments.json'), JSON.stringify({ moments: [planned], kept: [], dropped: [], text: '1 moment' }));
      return run;
    };
    // the fake service renders what it was sent: the resumed job's moments
    const sent = (c: ReturnType<typeof fakeClient>) => (c.submitted.push({ sections: [{ segment: tuned.segment, audio: '', moments: [serviceMoment(planned)] }] }), c.client);
    const far = fakeClient((ids) => ids, undefined, (m) => (m.effect === 'hard_tune' ? { far_notes: [{ note: 0, sung: 66.5 }] } : {}));
    const run = resume(sent(far));
    const result = await runVocalFx(run.ctx);
    expect(result.patches.map((p) => [p.segment, p.fx.effect, p.fx.words])).toEqual([[tuned.segment, 'hardTune', tuned.text]]);
    const store = run.steps().find((st) => st.id === 'store')!;
    expect(store.state).toBe('done');
    expect(store.text).toContain(
      `hard tune on "${tuned.text}" in ${sectionLabel(tuned.segment)}: the singer sang "${word.text}" at 66.5 where the melody has ${tuned.notes[0]!.midi}; it was locked to the melody's note`,
    );
    // far notes naming a note the moment does not have, or on another effect, are the service's mistake
    const wrong = fakeClient((ids) => ids, undefined, (m) => (m.effect === 'hard_tune' ? { far_notes: [{ note: m.notes.length, sung: 60 }] } : {}));
    await expect(runVocalFx(resume(sent(wrong)).ctx)).rejects.toThrow(/far note .*has notes 0-/u);
  });

  it('a second run keeps the approved effects that play, counts them as chosen, replaces the rest (ticked or not) and skips rejected ones', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const first = await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx);
    expect(first.kept).toEqual([]);
    const once = vocalFxInto(song, first);
    const ids = vocalFxOf(once).map((a) => a.id);
    expect(ids.length).toBeGreaterThan(2);
    // the person approves the first effect, leaves the first of a third group ticked (a suggestion), unticks every
    // other one, and rejects the first of a second group (each group's first is its top-ranked effect)
    const firsts = vocalFxOf(once).filter((a, i, all) => all.findIndex((b) => b.attachedTo.scope === 'segment' && a.attachedTo.scope === 'segment' && b.attachedTo.segment === a.attachedTo.segment && b.vocalFx!.group === a.vocalFx!.group) === i);
    expect(firsts.length).toBeGreaterThan(2);
    const [keep, reject, ticked] = firsts as [AIArtifact, AIArtifact, AIArtifact];
    const chosenSong = rejectVocalFx(approveVocalFx(setVocalFxOn(once, [keep.id, ticked.id]), keep.id), reject.id);

    const { client, submitted } = fakeClient((all) => all);
    const run = ctxOf(chosenSong, client);
    const second = await runVocalFx(run.ctx);
    expect(second.kept).toEqual([keep.id]);
    // no new effect on the kept one's line, and the rejected effect is not suggested again on its words there
    const sent = (submitted[0]!['sections'] as Section[]).flatMap((sec) => sec.moments.map((m) => ({ segment: sec.segment, ...m })));
    const lines = linesOf(chosenSong);
    const keptMoment = fixedMoment({ id: keep.id, segment: keep.attachedTo.scope === 'segment' ? keep.attachedTo.segment : '', rap: false, ...keep.vocalFx! }, lines, chosenSong.bpm);
    const { chosen } = chooseMoments(melodyCandidates(chosenSong, lines, TITLE), lines, chosenSong.bpm, {
      fixed: [keptMoment],
      rejected: [{ segment: reject.attachedTo.scope === 'segment' ? reject.attachedTo.segment : '', effect: reject.vocalFx!.effect, words: reject.vocalFx!.words }],
    });
    // (the copies into other sections of the same type come after the chosen ones: m<chosen.length> on)
    const ownSent = sent.filter((m) => Number(m.id.slice(1)) < chosen.length).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
    expect(ownSent.map((m) => [m.segment, m.words])).toEqual(chosen.map((c) => [c.segment, momentWords(c, lines)]));
    expect(chosen.some((c) => c.segment === keptMoment.segment && c.line === keptMoment.line)).toBe(false);
    const rejectSeg = reject.attachedTo.scope === 'segment' ? reject.attachedTo.segment : '';
    expect(chosen.some((c) => c.segment === rejectSeg && c.effect === reject.vocalFx!.effect && momentWords(c, lines) === reject.vocalFx!.words)).toBe(false);
    // every moment placed: the ticks are chooseMoments' (the kept one counted), at most 6 with it
    const ownPatches = second.patches.filter((p) => !isCopy(p));
    expect(chosen.map((c) => patchOf(ownPatches, c, lines).on)).toEqual(chosen.map((c) => c.on));
    expect(ownPatches.filter((p) => p.on).length + 1).toBeLessThanOrEqual(6);
    expect(run.steps()[0]!.text).toContain('1 kept');
    // applied: the kept (approved) artifact as it was, the others (the ticked suggestion too) replaced by the new
    // patches
    const twice = vocalFxInto(chosenSong, second);
    expect(vocalFxOf(twice)[0]).toEqual(vocalFxOf(chosenSong).find((a) => a.id === keep.id));
    expect(vocalFxOf(twice).map((a) => a.id).filter((id) => ids.includes(id) && id !== keep.id)).toEqual([]);
    expect(vocalFxOf(twice)).toHaveLength(1 + second.patches.length);
  });

  it('a second run whose kept effects fill the song finishes with nothing new, sending the service nothing', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const once = vocalFxInto(song, await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx));
    // every position's top-ranked effect approved (its alternatives muted): each line with one is taken, and every
    // other candidate clashes or is over a cap
    const tops = vocalFxOf(once).filter((a, i, fx) => fx.findIndex((b) => b.attachedTo.scope === 'segment' && a.attachedTo.scope === 'segment' && b.attachedTo.segment === a.attachedTo.segment && b.vocalFx!.group === a.vocalFx!.group) === i);
    const all = tops.reduce((s, a) => approveVocalFx(s, a.id), once);
    const approved = vocalFxOf(all).filter((a) => a.vocalFx!.approved === true);
    expect(approved.map((a) => a.id)).toEqual(tops.map((a) => a.id));
    const { client, submitted } = fakeClient((ids) => ids);
    const run = ctxOf(all, client);
    const again = await runVocalFx(run.ctx);
    const n = approved.length;
    expect(again.patches).toEqual([]);
    expect(again.kept).toEqual(approved.map((a) => a.id));
    expect(submitted).toHaveLength(0);
    expect(run.steps().map((st) => [st.id, st.state])).toEqual([['moments', 'done'], ['store', 'done']]);
    expect(run.steps()[0]!.text).toContain(`Your ${n} kept effects fill the song; nothing new to add.`);
    // the approved ones stay as they are; their groups' other members go
    expect(vocalFxOf(vocalFxInto(all, again))).toEqual(approved);
  });

  it('a second run keeps an approved effect whose take is only muted (under a rap, say), and drops it when re-sung', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const once = vocalFxInto(song, await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx));
    const fx = vocalFxOf(once)[0]!;
    const seg = fx.attachedTo.scope === 'segment' ? fx.attachedTo.segment : '';
    // its take muted (as under a rap): silent, but its take is unchanged and fresh, so it is kept, and no new moment is
    // chosen in that section (its take does not play)
    const muted = setTakesMuted(approveVocalFx(once, fx.id), 'Vocal', seg, true);
    const { client, submitted } = fakeClient((ids) => ids);
    const again = await runVocalFx(ctxOf(muted, client).ctx);
    expect(again.kept).toEqual([fx.id]);
    expect((submitted[0]!['sections'] as Section[]).some((x) => x.segment === seg)).toBe(false);
    expect(vocalFxOf(vocalFxInto(muted, again)).find((a) => a.id === fx.id)).toEqual(vocalFxOf(muted).find((a) => a.id === fx.id));
    // re-sung (its take's audio changed): not kept
    const resung: Song = {
      ...muted,
      aiArtifacts: muted.aiArtifacts.map((a) =>
        a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === seg && a.attachedTo.instrument === 'Vocal'
          ? { ...a, muted: false, output: { ...a.output, sha256: '9'.repeat(64), uri: `vocal-take:${'9'.repeat(64)}.ogg` } }
          : a,
      ),
    };
    const playingLines = (x: Song) => linesOf(x).filter((l) => playingLeadTakes(x).has(l.segment));
    expect(keptEffects(muted, playingLines(muted))).toEqual({ fixed: [], silenced: [fx.id] });
    expect(keptEffects(resung, playingLines(resung)).fixed.map((f) => f.id)).not.toContain(fx.id);
    expect(keptEffects(resung, playingLines(resung)).silenced).toEqual([]);
    // stale (the section's bars changed under its take): not kept either
    const stale: Song = { ...muted, bpm: muted.bpm + 1 };
    expect(keptEffects(stale, playingLines(stale))).toEqual({ fixed: [], silenced: [] });
  });

  it('resumes a running job after a restart (jobs.fx): the moments are read back, not chosen again', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const { client } = fakeClient();
    const first = await runVocalFx(ctxOf(song, client).ctx);
    const resumedClient = { ...(client as unknown as Record<string, unknown>), submit: () => Promise.reject(new Error('submitted again')) } as unknown as VocalsClient;
    const again = await runVocalFx(ctxOf(song, resumedClient, { jobs: { fx: 'job-1' }, model: noModel }).ctx);
    // The same moments and patches (an Ogg encode differs in its stream serial number, so the files' hashes differ).
    const shaless = (r: typeof first) => ({ ...r, patches: r.patches.map(({ sha256: _s, fx: { previewSha256: _p, previewWithoutSha256: _w, ...fx }, ...p }) => ({ ...p, fx })) });
    expect(shaless(again)).toEqual(shaless(first));
    for (const p of again.patches.filter((x) => x.fx.mode !== 'band')) expect(existsSync(join(dir, 'takes', `${p.sha256}.ogg`))).toBe(true);
    // the dropout's patch (no audio) is made again from the moments read back
    expect(again.patches.filter((x) => x.fx.mode === 'band')).toHaveLength(1);
  });

  it('an add patch the service sent without its preview\'s "without" audio fails naming it', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const { client, fxJson } = fakeClient((ids) => ids);
    const broken = { ...(client as unknown as Record<string, unknown>), file: async (_job: string, name?: string) => {
      if (name !== undefined) return toneWav(0.4);
      const j = fxJson();
      return Buffer.from(JSON.stringify({ ...j, patches: j.patches.map(({ without_file: _w, ...p }: Record<string, unknown>) => p) }));
    } } as unknown as VocalsClient;
    await expect(runVocalFx(ctxOf(song, broken).ctx)).rejects.toThrow(/without_file/u);
  });

  it('a resumed task without its moments.json fails naming the file', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    await expect(runVocalFx(ctxOf(song, fakeClient().client, { jobs: { fx: 'job-1' }, model: noModel }).ctx)).rejects.toThrow(/moments\.json/u);
  });

  it('start fails without a sung take', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await songWithLyrics(h, 'vocal-fx-unsung');
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'no_takes', message: 'Sing the lead vocal or make the rap first: Add vocal FX needs a sung or rapped take' });
  });

  /** The first word of the song's sung lines (playing takes) where `effect` fits, as a placed moment. */
  const placeWhere = (song: Song, effect: 'delayThrow' | 'reverbThrow', skip = 0) => {
    const lines = linesOf(song);
    const all = lines.flatMap((l) => lineWords(l).map((w) => ({ l, w }))).filter(({ l, w }) =>
      fitsMelody({ segment: l.segment, line: l.index, firstNote: w.firstNote, lastNote: w.lastNote, effect, reason: 'r', source: 'lyrics', strength: 0 }, lines, song.bpm) === null,
    );
    const { l, w } = all[skip]!;
    return { segment: l.segment, line: l.index, firstNote: w.firstNote, lastNote: w.lastNote, effect, reason: 'Added by hand.' };
  };

  it('a run on placed moments renders exactly them, approved and added, without the language model or the caps', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h, 'vocal-fx-place');
    const good = placeWhere(song, 'delayThrow');
    // a tape stop on the same word: refused (it overlaps the placed delay throw, or does not fit the word), the delay
    // throw still placed
    const badMoment = { ...good, effect: 'tapeStop' as const };
    const { client, submitted } = fakeClient((ids) => ids);
    const run = ctxOf(song, client, { model: noModel, options: { place: [good, badMoment] } });
    const result = await runVocalFx(run.ctx);
    expect(result.added).toBe(true);
    expect(result.kept).toBeUndefined();
    expect(result.patches).toHaveLength(1);
    expect(result.patches[0]).toMatchObject({ segment: good.segment, on: true, fx: { effect: 'delayThrow', approved: true, reason: 'Added by hand.' } });
    expect((submitted[0]!['sections'] as Section[]).flatMap((x) => x.moments)).toHaveLength(1);
    expect(result.dropped).toEqual([expect.objectContaining({ segment: good.segment, effect: 'tapeStop', why: expect.stringMatching(/too close to the delayThrow|tape stop/u) })]);
    expect(run.steps()[0]!.text).toMatch(/^1 placed effect, approved; refused: tapeStop on /u);
    // into the song: added beside every effect it has (here none yet), approved and playing
    const into = vocalFxInto(song, result);
    expect(vocalFxOf(into).map((a) => [a.vocalFx!.approved, a.muted])).toEqual([[true, undefined]]);
    // every one refused (here: its section's take is muted, so it does not play): the run fails naming why
    const { client: c2 } = fakeClient((ids) => ids);
    const muted = setTakesMuted(song, 'Vocal', good.segment, true);
    await expect(runVocalFx(ctxOf(muted, c2, { model: noModel, options: { place: [good] } }).ctx)).rejects.toThrow(/could not place the effect: delayThrow on .*its lead take does not play/u);
  });

  it('a placed moment may not overlap a ticked or approved effect; it displaces an unticked suggestion; replaces renders an older one again', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h, 'vocal-fx-place');
    const first = await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx);
    const made = vocalFxInto(song, first);
    const add = vocalFxOf(made).find((a) => a.vocalFx!.mode === 'add')!;
    const lines = linesOf(made);
    const placeOn = (a: typeof add, reason: string) => {
      const at = fixedMoment({ id: a.id, segment: a.attachedTo.scope === 'segment' ? a.attachedTo.segment : '', rap: false, ...a.vocalFx! }, lines, made.bpm);
      return { segment: at.segment, line: at.line, firstNote: at.firstNote, lastNote: at.lastNote, effect: at.effect, reason, ...(at.echoWords !== undefined ? { echoWords: at.echoWords } : {}) } as const;
    };
    const again = placeOn(add, 'Again.');
    // ticked (on): in the way, refused
    const on = setVocalFxOn(made, [add.id]);
    await expect(runVocalFx(ctxOf(on, fakeClient((ids) => ids).client, { model: noModel, options: { place: [again] } }).ctx)).rejects.toThrow(/too close to the .* which is already in the song/u);
    // pending and unticked: displaced (named in the step text, removed when the result goes in); the others stay
    const off = setVocalFxOn(made, []);
    const before = vocalFxOf(off);
    const run = ctxOf(off, fakeClient((ids) => ids).client, { model: noModel, options: { place: [again] } });
    const placed = await runVocalFx(run.ctx);
    // (the unticked alternatives at its position too: they are on the same words)
    expect(placed.patches.map((p) => p.replaces)).toEqual([undefined]);
    const displaced = placed.patches[0]!.displaces!;
    expect(displaced).toContain(add.id);
    const groupOfAdd = before.filter((b) => b.attachedTo.scope === 'segment' && add.attachedTo.scope === 'segment' && b.attachedTo.segment === add.attachedTo.segment && b.vocalFx!.group === add.vocalFx!.group).map((b) => b.id);
    for (const id of groupOfAdd) expect(displaced).toContain(id);
    expect(run.steps()[0]!.text).toMatch(/they take the place of the unticked suggestions /u);
    const after = vocalFxInto(off, placed);
    expect(vocalFxOf(after).filter((a) => before.some((b) => b.id === a.id))).toEqual(before.filter((b) => !displaced.includes(b.id)));
    expect(vocalFxOf(after).at(-1)!.vocalFx).toMatchObject({ effect: add.vocalFx!.effect, approved: true });
    // an older version (no previewEndSec) rendered again in its place: not in its own way, even ticked; replaced
    const { previewEndSec: _e, previewStartSec: _s, previewWithoutSha256: _w, ...olderFx } = add.vocalFx!;
    const older = { ...on, aiArtifacts: on.aiArtifacts.map((a) => (a.id === add.id ? { ...a, vocalFx: olderFx } : a)) } as Song;
    const re = await runVocalFx(ctxOf(older, fakeClient((ids) => ids).client, { model: noModel, options: { place: [{ ...again, replaces: add.id }] } }).ctx);
    expect(re.patches.map((p) => p.replaces)).toEqual([add.id]);
    expect(vocalFxOf(vocalFxInto(older, re)).some((a) => a.id === add.id)).toBe(false);
    // a re-render never removes its own alternatives (the web's rerenderPlan agrees): they are not in its way
    const siblings = groupOfAdd.filter((id) => id !== add.id);
    expect(siblings.length).toBeGreaterThan(0);
    const reDisplaced = re.patches[0]!.displaces;
    if (reDisplaced !== undefined) for (const id of siblings) expect(reDisplaced).not.toContain(id);
    const kept = vocalFxOf(vocalFxInto(older, re)).map((a) => a.id);
    for (const id of siblings) expect(kept).toContain(id);
  });

  it('a normal run copies each chosen moment into the other sections of its type, ticked like it, outside the caps', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    // its dropout rejected: the choice of alternatives and copies as before dropouts (withoutDropout)
    const song = withoutDropout((await sungSong(h)).song);
    const lines = linesOf(song);
    const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm, { rejected: vocalFxRejectedOf(generatorParams(song).params) });
    const { copies } = copyMoments(song, lines, song.bpm, chosen, { rejected: vocalFxRejectedOf(generatorParams(song).params) });
    expect(copies.length).toBeGreaterThan(0);
    const { client, submitted } = fakeClient((ids) => ids);
    const run = ctxOf(song, client);
    const result = await runVocalFx(run.ctx);
    const sent = (submitted[0]!['sections'] as Section[]).flatMap((x) => x.moments.map((m) => ({ segment: x.segment, ...m })));
    const all = <T extends { alternatives: readonly unknown[] }>(cs: readonly T[]) => cs.flatMap((c) => [c, ...c.alternatives]);
    expect(sent).toHaveLength(all(chosen).length + all(copies).length);
    // each copy: its lead ticked like its original, its alternatives off
    const copied = result.patches.filter(isCopy);
    const expected = copies.flatMap((c) => [
      [c.segment, c.effect, momentWords(c, lines), chosen[c.copyOf]!.on],
      ...c.alternatives.map((a) => [a.segment, a.effect, momentWords(a, lines), false]),
    ]);
    expect(copied.map((p) => [p.segment, p.fx.effect, p.fx.words, p.on]).sort()).toEqual(expected.sort());
    // pending, each its own row; the ticks of the chosen ones still at most 6
    expect(copied.every((p) => p.fx.approved === undefined)).toBe(true);
    expect(result.patches.filter((p) => !isCopy(p) && p.on).length).toBeLessThanOrEqual(6);
    expect(run.steps()[0]!.text).toMatch(/copied into other sections of their type/u);
  });

  it('start checks the placed moments: retired effects, a line the song lacks, a replaced id that is no effect', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h, 'vocal-fx-place');
    const good = placeWhere(song, 'delayThrow');
    const post = (place: unknown) => send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song, place });
    expect((await post([{ ...good, effect: 'wordStutter' }])).status).toBe(400);
    expect((await post([])).status).toBe(400);
    expect((await post([{ ...good, line: 99 }])).body).toMatchObject({ error: 'invalid_place', message: expect.stringMatching(/has no sung line 100/u) });
    expect((await post([{ ...good, replaces: 'nope' }])).body).toMatchObject({ error: 'invalid_place', message: '"nope" is not a vocal effect of the song' });
    // a replaced effect must be an older version of the same effect in the same section
    const fxRun = await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx);
    const current = vocalFxOf(vocalFxInto(song, fxRun))[0]!;
    const withFx = vocalFxInto(song, fxRun);
    const postOn = (place: unknown) => send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song: withFx, place });
    expect(((await postOn([{ ...good, replaces: current.id }])).body.message as string)).toMatch(/is not a .* so this cannot render it again|was made by the current version/u);
    expect((await post([{ ...good, effect: 'echo' }])).status).toBe(400);
    const r = await post([good]);
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const task = (r.body.task as TaskJson).id;
    const done = ((await send('GET', `${h.url}/api/tasks`)).body.tasks as TaskJson[]).find((t) => t.id === task)!;
    expect(done.state).toBe('ready');
    const applied = await send('POST', `${h.url}/api/tasks/${task}/apply`);
    expect(applied.status).toBe(200);
    const saved = (await send('GET', `${h.url}/api/songs/${applied.body.songId as string}`)).body.song as Song;
    expect(vocalFxOf(saved).every((a) => a.vocalFx!.approved === true)).toBe(true);
  });

  it('a dropout (Task R4) placed alone sends the service nothing: its patch is its span, with no audio, approved', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h, 'vocal-fx-place');
    const lines = linesOf(song);
    // the last word of a sung section followed by another section
    const order = song.songStructure.map((x) => x.name);
    const line = [...lines].reverse().find((l) => order.indexOf(l.segment) < order.length - 1 && !lines.some((m) => m.segment === l.segment && m.index > l.index))!;
    const w = lineWords(line).at(-1)!;
    const place = { segment: line.segment, line: line.index, firstNote: w.firstNote, lastNote: w.lastNote, effect: 'dropout' as const, reason: 'Added by hand.' };
    const { client, submitted } = fakeClient((ids) => ids);
    const result = await runVocalFx(ctxOf(song, client, { model: noModel, options: { place: [place] } }).ctx);
    expect(submitted).toHaveLength(0);
    expect(result.patches).toHaveLength(1);
    const p = result.patches[0]!;
    expect(p.sha256).toBeUndefined();
    expect(p.durationSeconds).toBeUndefined();
    const beat = 60 / song.bpm;
    expect(p.fx).toMatchObject({ effect: 'dropout', mode: 'band', approved: true, words: w.text });
    expect(p.fx.startSec).toBeCloseTo(line.notes[w.firstNote]!.start * beat + TAKE_DELAY_MS / 1000, 9);
    expect(p.fx.endSec).toBeCloseTo(line.sectionBeats * beat, 9);
    const into = vocalFxInto(song, result);
    const a = vocalFxOf(into)[0]!;
    expect(a.output).toBeUndefined();
    expect(vocalFxTakeOf(into, a)).toBeDefined();
    // it has no preview, either way
    expect(() => withoutSpan(a.vocalFx!, a.id)).toThrow(/no audio of its own/u);
  });

  it('a normal run never sends a chosen dropout to the service, and stores it beside the rendered patches', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { song } = await sungSong(h);
    const lines = linesOf(song);
    const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm);
    const dropout = chosen.flatMap((c) => [c, ...c.alternatives]).filter((c) => c.effect === 'dropout');
    expect(dropout).toHaveLength(1);
    const { client, submitted } = fakeClient((ids) => ids);
    const result = await runVocalFx(ctxOf(song, client).ctx);
    expect((submitted[0]!['sections'] as Section[]).flatMap((x) => x.moments).map((m) => m.effect)).not.toContain('dropout');
    const band = result.patches.filter((p) => p.fx.effect === 'dropout');
    expect(band).toHaveLength(1);
    expect(band[0]).toMatchObject({ segment: dropout[0]!.segment, fx: { mode: 'band' } });
    expect(band[0]!.sha256).toBeUndefined();
  });

  it('applies the patches as vocal-fx artifacts and plays them with and without the effect', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    // an add effect for sure: the model cues a delay throw on the first word where one fits
    const lines = linesOf(song);
    const throwAt = lines.flatMap((l) => lineWords(l).map((w) => ({ l, w }))).find(({ l, w }) =>
      fitsMelody({ segment: l.segment, line: l.index, firstNote: w.firstNote, lastNote: w.lastNote, effect: 'delayThrow', reason: 'r', source: 'lyrics', strength: 0 }, lines, song.bpm) === null,
    )!;
    fxCues = [{ section: sectionLabel(throwAt.l.segment), line: throwAt.l.index + 1, word: throwAt.w.text, effect: 'delayThrow', reason: 'A word left hanging.' }];
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    expect(r.status).toBe(201);
    await h.tasks.idle();
    const task = (r.body.task as TaskJson).id;
    const done = ((await send('GET', `${h.url}/api/tasks`)).body.tasks as TaskJson[]).find((t) => t.id === task)!;
    expect([done.state, done.message]).toEqual(['ready', undefined]);
    expect(svc.jobs.at(-1)!.stage).toBe('fx');
    const applied = await send('POST', `${h.url}/api/tasks/${task}/apply`);
    expect(applied.status).toBe(200);
    const sid = applied.body.songId as string;
    const saved = (await send('GET', `${h.url}/api/songs/${sid}`)).body.song as Song;
    const fx = vocalFxOf(saved);
    expect(fx.length).toBeGreaterThan(0);
    expect(fx.every((a) => a.kind === VOCAL_FX_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal')).toBe(true);

    // both modes must be among the song's effects for this test to cover them
    const add = fx.find((a) => a.vocalFx!.mode === 'add');
    const replace = fx.find((a) => a.vocalFx!.mode === 'replace');
    expect([add !== undefined, replace !== undefined]).toEqual([true, true]);
    for (const a of [add!, replace!]) {
      const v = a.vocalFx!;
      for (const which of ['with', 'without']) {
        const res = await fetch(`${h.url}/api/songs/${sid}/vocal-fx/${encodeURIComponent(a.id)}/${which}`);
        expect([v.effect, which, res.status, res.headers.get('content-type')]).toEqual([v.effect, which, 200, 'audio/mpeg']);
        expect(Buffer.from(await res.arrayBuffer()).length).toBeGreaterThan(0);
      }
      // "without" plays the take over what "with" plays: a replace patch with its handles; an add effect from its
      // previewStartSec to its previewEndSec (past the word)
      // an add effect's "without" is its stored previewWithoutSha256 (the same audio its preview mixed the effect
      // into, the previous section's before 0): it plays with its take gone
      if (v.mode === 'replace') expect(withoutSpan(v, a.id)).toEqual([v.startSec - 0.01, v.endSec + 0.01]);
      else {
        expect(v.previewStartSec).toBe(v.startSec);
        expect(v.previewWithoutSha256).toBeDefined();
      }
    }
    const takeOfAdd = vocalFxTakeOf(saved, add!)!.output.sha256;
    renameSync(join(dir, 'takes', `${takeOfAdd}.ogg`), join(dir, 'takes', 'aside.ogg'));
    expect((await fetch(`${h.url}/api/songs/${sid}/vocal-fx/${encodeURIComponent(add!.id)}/without`)).status).toBe(200);
    renameSync(join(dir, 'takes', 'aside.ogg'), join(dir, 'takes', `${takeOfAdd}.ogg`));

    expect(add!.vocalFx!.previewEndSec).toBeGreaterThan(add!.vocalFx!.startSec);
    // a reverse swell on a beat-0 word: its "without" runs from the take's start to the word's end, not empty
    const swell = { effect: 'reverseSwell', mode: 'add', startSec: -1, endSec: 0, previewEndSec: 0.6, words: 'w', reason: 'r' } as const;
    expect(withoutSpan(swell, 'x')).toEqual([0, 0.6]);
    // an echo's preview starts at the words it copies, before the patch: "without" starts there too
    const echo = { effect: 'echo', mode: 'add', startSec: 3, endSec: 4, previewStartSec: 1.5, previewEndSec: 4, words: 'w', reason: 'r' } as const;
    expect(withoutSpan(echo, 'x')).toEqual([1.5, 4]);
    expect(() => withoutSpan({ ...swell, previewEndSec: undefined }, 'x')).toThrow(OLD_VOCAL_FX_PREVIEW);
    // a new add effect always has its previewEndSec
    for (const a of fx) if (a.vocalFx!.mode === 'add') expect(a.vocalFx!.previewEndSec).toBeGreaterThan(a.vocalFx!.startSec);
    const unknown = await fetch(`${h.url}/api/songs/${sid}/vocal-fx/${encodeURIComponent('vocal-fx:nowhere:hardTune:00000000')}/with`);
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { message: string }).message).toMatch(/vocal-fx:nowhere:hardTune:00000000/u);
    // a song the owner has no project for
    const other = await fetch(`${h.url}/api/songs/nosuchsong/vocal-fx/${encodeURIComponent(fx[0]!.id)}/with`);
    expect(other.status).toBe(404);
    // an add effect made before previewEndSec: the song loads, and both previews answer 409 naming why
    const old: Song = { ...saved, aiArtifacts: saved.aiArtifacts.map((a) => (a.id === add!.id ? { ...a, vocalFx: { ...a.vocalFx!, previewEndSec: undefined, previewStartSec: undefined, previewWithoutSha256: undefined } } : a)) };
    delete (old.aiArtifacts.find((a) => a.id === add!.id)!.vocalFx as { previewEndSec?: number }).previewEndSec;
    delete (old.aiArtifacts.find((a) => a.id === add!.id)!.vocalFx as { previewStartSec?: number }).previewStartSec;
    delete (old.aiArtifacts.find((a) => a.id === add!.id)!.vocalFx as { previewWithoutSha256?: string }).previewWithoutSha256;
    const put = await send('PUT', `${h.url}/api/songs/${sid}`, { song: old });
    expect(put.status).toBeLessThan(300);
    const oldId = put.body.id as string;
    const loaded = await send('GET', `${h.url}/api/songs/${oldId}`);
    expect(loaded.status).toBe(200);
    expect(vocalFxOf(loaded.body.song as Song).find((a) => a.id === add!.id)!.vocalFx!.previewEndSec).toBeUndefined();
    for (const which of ['with', 'without']) {
      const res = await fetch(`${h.url}/api/songs/${oldId}/vocal-fx/${encodeURIComponent(add!.id)}/${which}`);
      expect([which, res.status, await res.json()]).toEqual([which, 409, { error: 'old_vocal_fx', message: OLD_VOCAL_FX_PREVIEW }]);
    }
    // an add effect made before previewWithoutSha256 was written (its preview from 0 on): "without" is cut from its take
    const cutSong: Song = { ...saved, aiArtifacts: saved.aiArtifacts.map((a) => (a.id === add!.id ? { ...a, vocalFx: { ...a.vocalFx!, previewStartSec: Math.max(0, a.vocalFx!.startSec) } } : a)) };
    delete (cutSong.aiArtifacts.find((a) => a.id === add!.id)!.vocalFx as { previewWithoutSha256?: string }).previewWithoutSha256;
    const cutPut = await send('PUT', `${h.url}/api/songs/${oldId}`, { song: cutSong });
    expect(cutPut.status).toBeLessThan(300);
    const cut = await fetch(`${h.url}/api/songs/${cutPut.body.id as string}/vocal-fx/${encodeURIComponent(add!.id)}/without`);
    expect([cut.status, cut.headers.get('content-type')]).toEqual([200, 'audio/mpeg']);
    const cv = cutSong.aiArtifacts.find((a) => a.id === add!.id)!.vocalFx!;
    expect(withoutSpan(cv, add!.id)).toEqual([cv.previewStartSec, cv.previewEndSec]);
    // a span before the section cannot be cut from the take
    expect(() => withoutSpan({ ...cv, previewStartSec: -0.5 }, 'x')).toThrow(/before the section/u);
  });

  it('apply keeps an effect the person approved (and saved) while the run went on', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const first = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    await h.tasks.idle();
    const one = await send('POST', `${h.url}/api/tasks/${(first.body.task as TaskJson).id}/apply`);
    expect(one.status).toBe(200);
    const withFx = (await send('GET', `${h.url}/api/songs/${one.body.songId as string}`)).body.song as Song;
    const pending = vocalFxOf(withFx)[0]!;
    expect(pending.vocalFx!.approved).toBeUndefined();
    // a second run starts on the pending effects (it keeps none); meanwhile the person approves one, saved at once
    const again = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: one.body.songId, song: withFx });
    expect(again.status).toBe(201);
    await h.tasks.idle();
    const put = await send('PUT', `${h.url}/api/songs/${one.body.songId as string}`, { song: approveVocalFx(withFx, pending.id) });
    expect(put.status).toBe(200);
    const applied = await send('POST', `${h.url}/api/tasks/${(again.body.task as TaskJson).id}/apply`);
    expect(applied.status).toBe(200);
    const saved = (await send('GET', `${h.url}/api/songs/${applied.body.songId as string}`)).body.song as Song;
    expect(vocalFxOf(saved).find((a) => a.id === pending.id)).toMatchObject({ id: pending.id, vocalFx: { approved: true } });
  });

  it('apply fails when the take was re-sung', async () => {
    const h = await boot(openSongsStore({ path: ':memory:' }));
    const { id, song } = await sungSong(h);
    const r = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song });
    expect(r.status).toBe(201);
    await h.tasks.idle();
    // Every lead take sung again: new audio.
    const resung: Song = {
      ...song,
      aiArtifacts: song.aiArtifacts.map((a, i) => {
        if (a.kind !== 'soulx-vocal' || a.attachedTo.scope !== 'segment' || a.attachedTo.instrument !== 'Vocal') return a;
        const sha = i.toString(16).padStart(64, '7');
        return { ...a, output: { ...a.output, uri: `vocal-take:${sha}.ogg`, sha256: sha } };
      }),
    };
    const put = await send('PUT', `${h.url}/api/songs/${id}`, { song: resung });
    expect(put.status).toBeLessThan(300);
    const applied = await send('POST', `${h.url}/api/tasks/${(r.body.task as TaskJson).id}/apply`);
    expect(applied.status).toBe(409);
    expect(applied.body).toEqual({ error: 'song_changed', message: VOCAL_FX_CHANGED });
    expect(VOCAL_FX_CHANGED).toBe('The vocal was sung again while effects were added: run Add vocal FX again');
  });

  describe('alternatives at one position (docs/superpowers/plans/2026-11-30-vocal-fx-alternatives.md)', () => {
    /** The patches of a result by group (section and group id). */
    const groupsOf = <T extends { segment: string; fx: { group?: string | undefined } }>(ps: readonly T[]) => {
      const out = new Map<string, T[]>();
      for (const p of ps) {
        expect(p.fx.group).toMatch(/^g:/u);
        const key = `${p.segment} ${p.fx.group!}`;
        out.set(key, [...(out.get(key) ?? []), p]);
      }
      return out;
    };
    const membersOf = (cs: readonly { alternatives: readonly unknown[] }[]) => cs.reduce((k, c) => k + 1 + c.alternatives.length, 0);

    it('sends every alternative to the service and stores it with its position\'s group, the top-ranked one alone ticked', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      // its dropout rejected: the choice of alternatives and copies as before dropouts (withoutDropout)
    const song = withoutDropout((await sungSong(h)).song);
      const lines = linesOf(song);
      const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm, { rejected: vocalFxRejectedOf(generatorParams(song).params) });
      expect(chosen.some((c) => c.alternatives.length > 0)).toBe(true);
      const { copies } = copyMoments(song, lines, song.bpm, chosen, { rejected: vocalFxRejectedOf(generatorParams(song).params) });
      const { client, submitted } = fakeClient((ids) => ids);
      const result = await runVocalFx(ctxOf(song, client).ctx);
      const sent = (submitted[0]!['sections'] as Section[]).flatMap((x) => x.moments);
      expect(sent).toHaveLength(membersOf(chosen) + membersOf(copies));
      // the tops first (m0, m1, ...), in chosen order
      expect(sent.filter((m) => Number(m.id.slice(1)) < chosen.length).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).map((m) => m.words)).toEqual(chosen.map((c) => momentWords(c, lines)));
      const groups = groupsOf(result.patches);
      for (const g of groups.values()) {
        expect(g.length).toBeLessThanOrEqual(3);
        expect(g.filter((p) => p.on).length).toBeLessThanOrEqual(1);
        expect(new Set(g.map((p) => p.fx.effect)).size).toBe(g.length);
      }
      const own = result.patches.filter((p) => !isCopy(p));
      const patchOf = (c: Candidate) => own.find((p) => p.segment === c.segment && p.fx.effect === c.effect && p.fx.words === momentWords(c, lines))!;
      const seen = new Set<string>();
      for (const c of chosen) {
        const top = patchOf(c);
        expect(top.on).toBe(c.on);
        expect(seen.has(top.fx.group!)).toBe(false);
        seen.add(top.fx.group!);
        for (const a of c.alternatives) expect(patchOf(a)).toMatchObject({ on: false, fx: { group: top.fx.group } });
      }
      // a copy section's group has an id of its own
      for (const p of result.patches.filter(isCopy)) expect(seen.has(p.fx.group!)).toBe(false);
    });

    it('when the service cannot render a group\'s top-ranked effect, the next one plays in its place, the reason named', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song } = await sungSong(h);
      const lines = linesOf(song);
      const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm);
      const i = chosen.findIndex((c) => c.on && c.alternatives.length > 0);
      expect(i).toBeGreaterThanOrEqual(0);
      const run = ctxOf(song, fakeClient((ids) => ids.filter((id) => id !== `m${i}`)).client);
      const result = await runVocalFx(run.ctx);
      const c = chosen[i]!;
      const next = c.alternatives[0]!;
      const p = result.patches.find((x) => !isCopy(x) && x.segment === next.segment && x.fx.effect === next.effect && x.fx.words === momentWords(next, lines))!;
      expect(p.on).toBe(true);
      expect(result.patches.filter((x) => x.segment === p.segment && x.fx.group === p.fx.group && x.on)).toEqual([p]);
      expect(result.dropped).toContainEqual({ segment: c.segment, words: momentWords(c, lines), effect: c.effect, why: 'no clear start of the word in the audio' });
      expect(run.steps()[0]!.text).toContain('the vocal service left out');
    });

    it('copies the whole group into the sections of its type; approving the chosen effect in every copy switches each group to it (Review Focus 3)', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      // its dropout rejected: the choice of alternatives and copies as before dropouts (withoutDropout)
    const song = withoutDropout((await sungSong(h)).song);
      const once = vocalFxInto(song, await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx));
      const fx = vocalFxOf(once);
      const seg = (a: (typeof fx)[number]) => (a.attachedTo.scope === 'segment' ? a.attachedTo.segment : '');
      const groupOf = (a: (typeof fx)[number]) => fx.filter((b) => seg(b) === seg(a) && b.vocalFx!.group === a.vocalFx!.group);
      // an alternative (muted) whose effect on its words is in another section of its type too
      const alt = fx.find((a) => a.muted === true && groupOf(a).length > 1 && fx.some((b) => seg(b) !== seg(a) && b.vocalFx!.effect === a.vocalFx!.effect && b.vocalFx!.words === a.vocalFx!.words) && !a.vocalFx!.reason.startsWith('Like the one in '));
      expect(alt).toBeDefined();
      const others = fx.filter((b) => seg(b) !== seg(alt!) && b.vocalFx!.effect === alt!.vocalFx!.effect && b.vocalFx!.words === alt!.vocalFx!.words && b.vocalFx!.reason.startsWith('Like the one in '));
      expect(others.length).toBeGreaterThan(0);
      // each copy group has the same effects as the origin's, or fewer (one that does not fit there is left out)
      const effects = new Set(groupOf(alt!).map((a) => a.vocalFx!.effect));
      for (const o of others) {
        expect(o.vocalFx!.group).not.toBe(alt!.vocalFx!.group);
        for (const m of groupOf(o)) expect(effects.has(m.vocalFx!.effect)).toBe(true);
      }
      const approved = [alt!, ...others].reduce((s, a) => approveVocalFx(s, a.id), once);
      for (const a of [alt!, ...others]) {
        const g = vocalFxOf(approved).filter((b) => seg(b) === seg(a) && b.vocalFx!.group === a.vocalFx!.group);
        expect(g.filter((b) => b.muted !== true).map((b) => b.vocalFx!.effect)).toEqual([alt!.vocalFx!.effect]);
      }
    });

    it('a second run keeps an approved alternative, drops the other members of its group and makes new group ids', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song } = await sungSong(h);
      const first = await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client).ctx);
      const once = vocalFxInto(song, first);
      const fx = vocalFxOf(once);
      const alt = fx.find((a) => a.muted === true && fx.some((b) => b.id !== a.id && b.vocalFx!.group === a.vocalFx!.group))!;
      expect(alt).toBeDefined();
      const siblings = fx.filter((b) => b.id !== alt.id && b.vocalFx!.group === alt.vocalFx!.group).map((b) => b.id);
      const chosenSong = approveVocalFx(once, alt.id);
      const second = await runVocalFx(ctxOf(chosenSong, fakeClient((ids) => ids).client).ctx);
      expect(second.kept).toEqual([alt.id]);
      const twice = vocalFxInto(chosenSong, second);
      expect(vocalFxOf(twice).find((a) => a.id === alt.id)).toMatchObject({ vocalFx: { approved: true, group: alt.vocalFx!.group } });
      expect(vocalFxOf(twice).filter((a) => siblings.includes(a.id))).toEqual([]);
      const oldGroups = new Set(first.patches.map((p) => p.fx.group));
      for (const p of second.patches) expect(oldGroups.has(p.fx.group)).toBe(false);
    });

    it('an alternative playing in place of a ticked top the service left out is not ticked when its effect has 2 ticked already (fix round 1)', async () => {
      // two ticked delay throws, and a ticked reverb throw whose alternative is a delay throw; the service leaves the
      // reverb throw out
      const n = (start: number, duration: number, word: string) => ({ start, duration, midi: 64, word, phonemes: ['ah'] });
      const song = {
        bpm: 120,
        songStructure: [{ name: 'verse1', bars: Array.from({ length: 4 }, () => ({})) }],
        generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: 120, params: { sungMelody: { verse1: [n(1, 1, 'One'), n(5, 1, 'Two'), n(9, 1, 'Three')] } } } },
      } as unknown as Song;
      const sha = 'a'.repeat(64);
      const planned = (id: string, effect: 'delayThrow' | 'reverbThrow', words: string, on: boolean, position: number, group: string, member: number) => ({
        id, segment: 'verse1', effect, words, reason: 'r', on, rank: position, position, takeSha256: sha,
        wordStartSec: position, wordEndSec: position + 0.5, notes: [[position, position + 0.5, 64]], noteWords: [words], group, member,
      });
      const moments = [
        planned('m0', 'delayThrow', 'One', true, 0, 'g:t:0', 0),
        planned('m1', 'delayThrow', 'Two', true, 2, 'g:t:1', 0),
        planned('m2', 'reverbThrow', 'Three', true, 4, 'g:t:2', 0),
        planned('m3', 'delayThrow', 'Three', false, 4, 'g:t:2', 1),
      ];
      const c = fakeClient((ids) => ids.filter((id) => id !== 'm2'));
      c.submitted.push({ sections: [{ segment: 'verse1', audio: '', moments: moments.map((m) => serviceMoment(m as never)) }] });
      const run = ctxOf(song, c.client, { jobs: { fx: 'job-1' }, model: noModel });
      mkdirSync(run.ctx.filesDir, { recursive: true });
      writeFileSync(join(run.ctx.filesDir, 'moments.json'), JSON.stringify({ moments, kept: [], dropped: [], text: '3 moments' }));
      const result = await runVocalFx(run.ctx);
      expect(result.patches.map((p) => [p.fx.words, p.fx.effect, p.fx.group, p.on])).toEqual([
        ['One', 'delayThrow', 'g:t:0', true],
        ['Two', 'delayThrow', 'g:t:1', true],
        ['Three', 'delayThrow', 'g:t:2', false],
      ]);
      expect(run.steps()[0]!.text).toContain('the delayThrow on "Three" in Verse 1 plays in place of the reverbThrow the vocal service left out, but is not ticked: 2 delayThrow effects are ticked already');
    });

    it('a run on placed moments makes no groups', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song } = await sungSong(h);
      const lines = linesOf(song);
      const { chosen } = chooseMoments(melodyCandidates(song, lines, TITLE), lines, song.bpm);
      const c = chosen[0]!;
      const place = [{ segment: c.segment, line: c.line, firstNote: c.firstNote, lastNote: c.lastNote, effect: c.effect, reason: 'placed', ...(c.echoWords !== undefined ? { echoWords: c.echoWords } : {}) }];
      const result = await runVocalFx(ctxOf(song, fakeClient((ids) => ids).client, { options: { place }, model: undefined }).ctx);
      expect(result.patches.length).toBeGreaterThan(0);
      for (const p of result.patches) expect(p.fx.group).toBeUndefined();
    });
  });

  describe("lining up the rap's words (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R1)", () => {
    const LINES = ['Saw you first, my heart', 'got weak'];
    /** The sung song with a rap in its first sung section (its lead muted under it); the rap's audio is that
     *  section's lead take (a file the takes folder has). */
    const rapped = (song: Song, again?: { segment: string; sha: string }): { song: Song; segment: string; sha: string } => {
      const lead = [...playingLeadTakes(song).values()][0]!;
      const segment = again?.segment ?? (lead.attachedTo.scope === 'segment' ? lead.attachedTo.segment : '');
      const audio = again?.sha ?? lead.output.sha256;
      const out = applyAceLayer(song, {
        track: RAP_TRACK,
        instrument: 'rap',
        caption: 'rap',
        seed: 1,
        takes: [{ segment, sha256: audio, durationSeconds: 8, fingerprint: vocalTakeFingerprint(song, segment, RAP_TRACK) as never }],
        rapLyrics: { [segment]: LINES },
      });
      return { song: out, segment, sha: audio };
    };
    const rapTakeOf = (song: Song, segment: string) => song.aiArtifacts.find((a) => isRapClip(a) && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment)!;
    const WORDS = [
      { text: 'Saw', line: 0, start_s: 0.2, end_s: 0.3, score: 0.9 },
      { text: 'you', line: 0, start_s: 0.36, end_s: 0.44, score: 0.9 },
      { text: 'first', line: 0, start_s: 0.52, end_s: 0.7, score: 0.9 },
      { text: 'my', line: 0, start_s: 0.78, end_s: 0.86, score: 0.9 },
      { text: 'heart', line: 0, start_s: 1, end_s: 1.18, score: 0.9 },
      { text: 'got', line: 1, start_s: 2.02, end_s: 2.1, score: 0.9 },
      { text: 'weak', line: 1, start_s: 2.2, end_s: 2.5, score: 0.9 },
    ];
    type AlignSection = { segment: string; audio: string; lines: string[] };
    /** The fake vocals service with a rap_align stage too: `answer` makes rap_align.json from the sections sent. */
    const withAlign = (answer: (sections: AlignSection[]) => unknown = (ss) => ({ sections: ss.map((s) => ({ segment: s.segment, words: WORDS })), refused: [] }), places?: (ids: string[]) => string[]) => {
      const fx = fakeClient(places);
      const aligned: Record<string, unknown>[] = [];
      const client = {
        submit: async (p: Record<string, unknown>) => {
          if (p['stage'] !== 'rap_align') return (fx.client as unknown as { submit: (p: Record<string, unknown>) => Promise<string> }).submit(p);
          aligned.push(p);
          return 'job-align';
        },
        result: async (job: string): Promise<ServiceResult> =>
          job === 'job-align'
            ? ({ state: 'done', error: null, steps: [{ id: 'verse', label: 'lining up', state: 'done', started: 1_700_000_000, finished: 1_700_000_001, text: 'lined up', numbers: {}, files: [] }] } as ServiceResult)
            : (fx.client as unknown as { result: (j: string) => Promise<ServiceResult> }).result(job),
        file: async (job: string, name?: string) =>
          job === 'job-align' && name === undefined
            ? Buffer.from(JSON.stringify(answer(aligned.at(-1)!['sections'] as AlignSection[])))
            : (fx.client as unknown as { file: (j: string, n?: string) => Promise<Buffer> }).file(job, name),
        cancel: async () => true,
      };
      return { client: client as unknown as VocalsClient, aligned, fxSubmitted: fx.submitted };
    };

    it('lines up a playing rap take with no words once, before the moments, and the result stores them on it', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align');
      const { song, segment, sha } = rapped(sung);
      const { client, aligned, fxSubmitted } = withAlign();
      const run = ctxOf(song, client);
      const result = await runVocalFx(run.ctx);
      // one rap_align job: the section, its take decoded to mono 44.1 kHz WAV, the section's rap lines
      expect(aligned).toHaveLength(1);
      expect(Object.keys(aligned[0]!).sort()).toEqual(['sections', 'stage']);
      const [sent] = aligned[0]!['sections'] as AlignSection[];
      expect(sent!.segment).toBe(segment);
      expect(sent!.lines).toEqual(LINES);
      const wav = Buffer.from(sent!.audio, 'base64');
      expect([wav.toString('ascii', 0, 4), wav.readUInt16LE(22), wav.readUInt32LE(24)]).toEqual(['RIFF', 1, 44100]);
      // its job is recorded with the fx stage's, so a restart resumes either
      expect(run.jobs()).toEqual({ rapAlign: 'job-align', fx: 'job-1' });
      expect(fxSubmitted).toHaveLength(1);
      // the step comes first, as one step
      expect(run.steps().map((s) => [s.id, s.label, s.state])).toEqual([
        ['align', "Lining up the rap's words", 'done'],
        ['moments', 'Choosing the moments', 'done'],
        ['fx:render', 'Render the effects', 'done'],
        ['store', 'Storing the effects', 'done'],
      ]);
      expect(run.steps()[0]!.text).toContain(`${sectionLabel(segment)}: ${WORDS.length} words`);
      const words = WORDS.map(({ text, line, start_s, end_s }) => ({ text, line, startSec: start_s, endSec: end_s }));
      expect(result.rapWords).toEqual([{ segment, takeSha256: sha, words }]);
      const stored = vocalFxInto(song, result);
      expect(rapTakeOf(stored, segment).rapWords).toEqual(words);

      // aligned already: no job, the step says so
      const again = withAlign();
      const second = ctxOf(stored, again.client);
      const r2 = await runVocalFx(second.ctx);
      expect(again.aligned).toHaveLength(0);
      expect(r2.rapWords).toBeUndefined();
      expect(second.steps()[0]).toMatchObject({ id: 'align', state: 'done', text: 'every rap take is lined up already' });
      expect(rapTakeOf(vocalFxInto(stored, r2), segment).rapWords).toEqual(words);

      // the rap made again (new audio): a new take, without words, lined up again
      // (its new audio: another section's lead take, a file the takes folder has)
      const remade = rapped(stored, { segment, sha: [...playingLeadTakes(stored).values()][0]!.output.sha256 });
      expect(remade.sha).not.toBe(sha);
      expect(rapTakeOf(remade.song, segment).rapWords).toBeUndefined();
      const third = withAlign();
      const r3 = await runVocalFx(ctxOf(remade.song, third.client).ctx);
      expect(third.aligned).toHaveLength(1);
      expect(r3.rapWords).toEqual([{ segment, takeSha256: remade.sha, words }]);
      // and a result aligned to the old take cannot go into the song with the new one
      expect(() => vocalFxInto(remade.song, result)).toThrow(RAP_CHANGED);
    });

    it('a song with no rap has no such step and sends no rap_align job; a muted rap is not lined up', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-none');
      const none = withAlign();
      const plain = ctxOf(sung, none.client);
      await runVocalFx(plain.ctx);
      expect(none.aligned).toHaveLength(0);
      expect(plain.steps().map((s) => s.id)).not.toContain('align');
      const { song, segment } = rapped(sung);
      const muted = withAlign();
      const run = ctxOf(setTakesMuted(song, RAP_TRACK, segment, true), muted.client);
      await runVocalFx(run.ctx);
      expect(muted.aligned).toHaveLength(0);
      expect(run.steps().map((s) => s.id)).not.toContain('align');
    });

    it('a refused alignment is named with its section, stores no words, and the run goes on', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-refused');
      const { song, segment } = rapped(sung);
      const why = 'line 2 ("got weak") was not heard in the take (its words scored 0.040 on average, under 0.2)';
      const { client, fxSubmitted } = withAlign((ss) => ({ sections: [], refused: ss.map((s) => ({ segment: s.segment, why })) }));
      const run = ctxOf(song, client);
      const result = await runVocalFx(run.ctx);
      expect(result.rapWords).toBeUndefined();
      expect(result.patches.length).toBeGreaterThan(0);
      expect(fxSubmitted).toHaveLength(1);
      expect(run.steps()[0]).toMatchObject({ id: 'align', state: 'done' });
      expect(run.steps()[0]!.text).toBe(`0 of 1 rap takes lined up; refused: ${sectionLabel(segment)}: ${why}`);
      expect(rapTakeOf(vocalFxInto(song, result), segment).rapWords).toBeUndefined();
    });

    it('a rap take that kept no lines, in a section with no rap lyrics, is refused, named, and not sent', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-nolyrics');
      const { song, segment } = rapped(sung);
      const params = generatorParams(song) as { params: Record<string, unknown> };
      // a take rapped before takes kept their lines, in a section with no rap lyrics
      const bare = {
        ...song,
        aiArtifacts: song.aiArtifacts.map((a) => (isRapClip(a) ? (({ rapLines: _l, ...rest }) => rest)(a) : a)),
        generator: { ...song.generator!, params: { ...(song.generator!.params as Record<string, unknown>), params: { ...params.params, rapLyrics: {} } } },
      } as Song;
      const { client, aligned } = withAlign();
      const run = ctxOf(bare, client);
      await runVocalFx(run.ctx);
      expect(aligned).toHaveLength(0);
      expect(run.steps()[0]!.text).toBe(`0 of 1 rap takes lined up; refused: ${sectionLabel(segment)}: the song has no rap lyrics for this section`);
    });

    it('sends the lines a take was rapped from, even after the rap lyrics were edited, and says so', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-edited');
      const { song, segment } = rapped(sung);
      expect(rapTakeOf(song, segment).rapLines).toEqual(LINES);
      const edited = applyRapLyrics(song, { [segment]: ['brand new words', 'nobody rapped'] });
      const { client, aligned } = withAlign();
      const run = ctxOf(edited, client);
      await runVocalFx(run.ctx);
      expect((aligned[0]!['sections'] as AlignSection[])[0]!.lines).toEqual(LINES);
      expect(run.steps()[0]!.text).toBe(`1 of 1 rap takes lined up: ${sectionLabel(segment)}: ${WORDS.length} words; ${sectionLabel(segment)}: ${RAP_LYRICS_EDITED}`);
    });

    it('a take rapped before its lines were kept is lined up against the song\'s lyrics of today, and says so', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-before');
      const { song, segment } = rapped(sung);
      const edited = applyRapLyrics(song, { [segment]: ['saw you first', 'got weak'] });
      const old = { ...edited, aiArtifacts: edited.aiArtifacts.map((a) => (isRapClip(a) ? (({ rapLines: _l, ...rest }) => rest)(a) : a)) } as Song;
      const { client, aligned } = withAlign();
      const run = ctxOf(old, client);
      await runVocalFx(run.ctx);
      expect((aligned[0]!['sections'] as AlignSection[])[0]!.lines).toEqual(['saw you first', 'got weak']);
      expect(run.steps()[0]!.text).toBe(`1 of 1 rap takes lined up: ${sectionLabel(segment)}: ${WORDS.length} words; ${sectionLabel(segment)}: ${RAP_LINES_NOT_KEPT}`);
      expect(RAP_LINES_NOT_KEPT).toBe("rapped before lyrics were kept with the take; lined up against today's lyrics");
    });

    it('a section whose returned words miss a line fails naming it', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-line');
      const { song, segment } = rapped(sung);
      const onlyFirst = WORDS.filter((w) => w.line === 0);
      await expect(runVocalFx(ctxOf(song, withAlign((ss) => ({ sections: ss.map((x) => ({ segment: x.segment, words: onlyFirst })), refused: [] })).client).ctx)).rejects.toThrow(`gave no word on line 2 of ${segment}`);
    });

    it('two playing rap takes in one section fail, aligned or not', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-dup');
      const { song, segment } = rapped(sung);
      const take = rapTakeOf(song, segment);
      const words = WORDS.map(({ text, line, start_s, end_s }) => ({ text, line, startSec: start_s, endSec: end_s }));
      const two = { ...song, aiArtifacts: [...song.aiArtifacts.map((a) => (a.id === take.id ? { ...a, rapWords: words } : a)), { ...take, id: `${take.id}-2` }] } as Song;
      const { client, aligned } = withAlign();
      await expect(runVocalFx(ctxOf(two, client).ctx)).rejects.toThrow(`${segment} has more than one playing rap take`);
      expect(aligned).toHaveLength(0);
    });

    it('a service answer that leaves a section out, or names one not sent, fails naming it', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-bad');
      const { song, segment } = rapped(sung);
      await expect(runVocalFx(ctxOf(song, withAlign(() => ({ sections: [], refused: [] })).client).ctx)).rejects.toThrow(`neither lined up nor refused ${segment}`);
      await expect(runVocalFx(ctxOf(song, withAlign(() => ({ sections: [{ segment: 'nowhere', words: WORDS }], refused: [] })).client).ctx)).rejects.toThrow('"nowhere"');
    });

    describe('rap moments (Task R2)', () => {
      /** The rap's section as the fx stage is sent it (its own section, beside a sung take of the section). */
      const rapSection = (segment: string) => `${segment} (rap)`;

      it('chooses moments on the rap lines and renders them from the rap take, as a section of their own; the muted lead there gets none (Review Focus 4)', async () => {
        const h = await boot(openSongsStore({ path: ':memory:' }));
        const { song: sung } = await sungSong(h, 'rap-moments');
        const { song, segment, sha } = rapped(sung);
        fxCues = [{ section: `${sectionLabel(segment)} (rap)`, line: 2, word: 'weak', effect: 'telephone', reason: 'A weak, thin voice.' }];
        const { client, fxSubmitted } = withAlign(undefined, (ids) => ids);
        const result = await runVocalFx(ctxOf(song, client).ctx);
        const sections = fxSubmitted[0]!['sections'] as Section[];
        // the lead take of the rapped section is muted under the rap: no lead moment there
        expect(sections.map((x) => x.segment)).not.toContain(segment);
        const rapSec = sections.find((x) => x.segment === rapSection(segment))!;
        expect(rapSec).toBeDefined();
        // the rap's own take, decoded like a sung one
        expect(Buffer.from(rapSec.audio, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
        // the telephone on the second rap line: from its first word's aligned start, no take delay; no notes (no pitch)
        const tel = rapSec.moments.find((m) => m.effect === 'telephone')!;
        expect(tel.words).toBe('got weak');
        expect(tel.word_start_s).toBeCloseTo(2.02, 9);
        expect(tel.notes).toEqual([]);
        // the patches: on the rap take (its hash) and the Rap track
        const rapPatches = result.patches.filter((p) => p.instrument !== undefined);
        // every rendered one was sent; the rap's dropout before the chorus (Task R4: beside the telephone, on the band)
        // was not, and is stored on the Rap track too
        expect(rapPatches.filter((p) => p.fx.mode !== 'band').length).toBe(rapSec.moments.length);
        expect(rapPatches.filter((p) => p.fx.mode === 'band').map((p) => p.fx.effect)).toEqual(['dropout']);
        for (const p of rapPatches) expect([p.segment, p.instrument, p.takeSha256]).toEqual([segment, RAP_TRACK, sha]);
        expect(result.patches.filter((p) => p.instrument === undefined).every((p) => p.segment !== segment)).toBe(true);
        const stored = vocalFxInto(song, result);
        const rapFx = vocalFxOf(stored).filter((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === RAP_TRACK);
        expect(rapFx.length).toBe(rapPatches.length);
        expect(vocalFxTakeOf(stored, rapFx[0]!)?.id).toBe(rapTakeOf(stored, segment).id);

        // an approved rap effect is kept by the next run (its words found again on its rap line, which plays)
        const keep = rapFx.find((a) => a.vocalFx!.effect === 'telephone')!;
        const approved = approveVocalFx(stored, keep.id);
        fxCues = [];
        const again = withAlign(undefined, (ids) => ids);
        const r2 = await runVocalFx(ctxOf(approved, again.client).ctx);
        expect(r2.kept).toContain(keep.id);
        // and nothing new overlaps it on its rap line
        const sent2 = (again.fxSubmitted[0]!['sections'] as Section[]).find((x) => x.segment === rapSection(segment));
        expect((sent2?.moments ?? []).every((m) => m.words !== 'got weak')).toBe(true);
      });

      it('a placed rap moment on a stale or muted rap take says the take no longer plays, not that the section has no rap line (Task R3)', async () => {
        const h = await boot(openSongsStore({ path: ':memory:' }));
        const { song: sung } = await sungSong(h, 'rap-stale-place');
        const { song, segment } = rapped(sung);
        const words = WORDS.map((x) => ({ text: x.text, line: x.line, startSec: x.start_s, endSec: x.end_s }));
        const withWords = { ...song, aiArtifacts: song.aiArtifacts.map((a) => (isRapClip(a) ? { ...a, rapWords: words } : a)) } as Song;
        const place = [{ segment, line: 1, firstNote: 1, lastNote: 1, effect: 'lowDouble' as const, reason: 'r', rap: true as const }];
        expect(placeInputProblem(withWords, place)).toBeNull();
        const stale = { ...withWords, aiArtifacts: withWords.aiArtifacts.map((a) => (isRapClip(a) ? { ...a, conditioning: { hashes: ['f'.repeat(64)] } } : a)) } as Song;
        expect(placeInputProblem(stale, place)).toBe(`The rap take of ${sectionLabel(segment)} no longer plays: the section changed after it was rapped. Make the rap again (Rap), then add the effect.`);
        const muted = setTakesMuted(withWords, RAP_TRACK, segment, true);
        expect(placeInputProblem(muted, place)).toBe(`The rap take of ${sectionLabel(segment)} is muted: unmute it to add the effect.`);
      });

      it('a stale rap take (sung over a section that changed since) does not play: it is not lined up, gets no moments, and alone is NO_TAKES', async () => {
        const h = await boot(openSongsStore({ path: ':memory:' }));
        const { id, song: sung } = await sungSong(h, 'rap-stale');
        const { song, segment } = rapped(sung);
        const stale = { ...song, aiArtifacts: song.aiArtifacts.map((a) => (isRapClip(a) ? { ...a, conditioning: { hashes: ['f'.repeat(64)] } } : a)) } as Song;
        expect(hasFxTakes(stale)).toBe(true); // the other sections' lead takes play
        const { client, aligned, fxSubmitted } = withAlign(undefined, (ids) => ids);
        const run = ctxOf(stale, client);
        await runVocalFx(run.ctx);
        expect(aligned).toHaveLength(0);
        expect(run.steps().map((x) => x.id)).not.toContain('align');
        expect((fxSubmitted[0]!['sections'] as Section[]).map((x) => x.segment)).not.toContain(rapSection(segment));
        // the stale rap as the only take: nothing to work on
        const only = [...playingLeadTakes(stale).keys()].reduce((x, seg) => setTakesMuted(x, 'Vocal', seg, true), stale);
        expect(hasFxTakes(only)).toBe(false);
        await expect(runVocalFx(ctxOf(only, withAlign().client).ctx)).rejects.toThrow(NO_TAKES);
        const refused = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song: only });
        expect([refused.status, refused.body.error]).toEqual([400, 'no_takes']);
      });

      it('a rap-only song (every lead take muted, a rap playing) runs on the rap alone; with neither, it fails with NO_TAKES', async () => {
        const h = await boot(openSongsStore({ path: ':memory:' }));
        const { id, song: sung } = await sungSong(h, 'rap-only');
        const { song, segment } = rapped(sung);
        const leadSections = [...playingLeadTakes(song).keys()];
        const rapOnly = leadSections.reduce((x, seg) => setTakesMuted(x, 'Vocal', seg, true), song);
        expect(playingLeadTakes(rapOnly).size).toBe(0);
        const { client, fxSubmitted } = withAlign(undefined, (ids) => ids);
        const result = await runVocalFx(ctxOf(rapOnly, client).ctx);
        expect((fxSubmitted[0]!['sections'] as Section[]).map((x) => x.segment)).toEqual([rapSection(segment)]);
        expect(result.patches.every((p) => p.instrument === RAP_TRACK)).toBe(true);
        // the task starts on such a song
        const started = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song: rapOnly });
        expect(started.status).toBe(201);
        await h.tasks.idle();
        // no sung take and no rap: refused
        expect(NO_TAKES).toBe('Sing the lead vocal or make the rap first: Add vocal FX needs a sung or rapped take');
        const silent = setTakesMuted(rapOnly, RAP_TRACK, segment, true);
        await expect(runVocalFx(ctxOf(silent, withAlign().client).ctx)).rejects.toThrow(NO_TAKES);
        const refused = await send('POST', `${h.url}/api/tasks`, { kind: 'vocalFx', songId: id, song: silent });
        expect([refused.status, refused.body.error]).toEqual([400, 'no_takes']);
      });
    });

    it('resumes after a restart: the alignment job is followed, not sent again; after the fx job started it is read back', async () => {
      const h = await boot(openSongsStore({ path: ':memory:' }));
      const { song: sung } = await sungSong(h, 'rap-align-resume');
      const { song, segment, sha } = rapped(sung);
      const first = withAlign();
      const done = await runVocalFx(ctxOf(song, first.client).ctx);
      // restarted while the alignment ran: its job is followed again, and the run goes on to the fx stage
      const mid = withAlign();
      const midRun = ctxOf(song, { ...(mid.client as unknown as Record<string, unknown>), submit: (p: Record<string, unknown>) => (p['stage'] === 'rap_align' ? Promise.reject(new Error('aligned again')) : (mid.client as unknown as { submit: (p: Record<string, unknown>) => Promise<string> }).submit(p)) } as unknown as VocalsClient, { jobs: { rapAlign: 'job-align' } });
      // (the fake answers the job from the last sections sent: the first run's)
      mid.aligned.push(first.aligned[0]!);
      const resumed = await runVocalFx(midRun.ctx);
      expect(resumed.rapWords).toEqual([{ segment, takeSha256: sha, words: done.rapWords![0]!.words }]);
      expect(midRun.jobs()).toEqual({ rapAlign: 'job-align', fx: 'job-1' });
      // restarted while the fx job ran: the words are read back with the moments
      const lateRun = ctxOf(song, { ...(mid.client as unknown as Record<string, unknown>), submit: () => Promise.reject(new Error('submitted again')) } as unknown as VocalsClient, { jobs: { rapAlign: 'job-align', fx: 'job-1' }, model: noModel });
      const back = await runVocalFx(lateRun.ctx);
      expect(back.rapWords).toEqual(done.rapWords);
      expect(back.patches.map((p) => p.fx.words)).toEqual(resumed.patches.map((p) => p.fx.words));
      expect(lateRun.steps()[0]).toMatchObject({ id: 'align', state: 'done' });
    });
  });
});

describe('the service params of the add-on effects', () => {
  const n = (start: number, duration: number, word: string) => ({ start, duration, midi: 64, word, phonemes: ['ah'] });
  // 120 bpm, verse1 (16 beats): "Did You Know" 1..3, sung to 4; "Yes" at 9.5, sung to the section end
  const song = {
    bpm: 120,
    songStructure: [{ name: 'verse1', bars: Array.from({ length: 4 }, () => ({})) }],
    generator: { seed: 1, params: { genre: 'pop', key: 'C', bpm: 120, params: { sungMelody: { verse1: [n(1, 0.5, 'Did'), n(1.5, 0.5, 'You'), n(2, 1, 'Know'), n(9.5, 1, 'Yes')] } } } },
  } as unknown as Song;
  const lines = linesOf(song);
  const sec = (beats: number) => beats * 0.5 + TAKE_DELAY_MS / 1000;
  const sha = 'a'.repeat(64);
  const cand = (effect: 'echo' | 'reverbThrow' | 'telephone', line = 0, note = 2) =>
    ({ segment: 'verse1', line, firstNote: note, lastNote: note, effect, reason: 'x', source: 'lyrics' as const, strength: 0, ...(effect === 'echo' ? { echoWords: 3 } : {}) });

  it('sends an echo its copied words\' start (the most that fit) and its gap, in take time', () => {
    const { chosen } = chooseMoments([cand('echo')], lines, 120);
    const m = serviceMoment(planMoment(chosen[0]!, 0, lines, 120, sha));
    expect(m).toMatchObject({ effect: 'echo', words: 'Did You Know', word_start_s: sec(2), word_end_s: sec(4) });
    expect(m['words_start_s']).toBeCloseTo(sec(1), 9);
    expect(m['gap_start_s']).toBeCloseTo(sec(4), 9);
    expect(m['gap_end_s']).toBeCloseTo(sec(9.5), 9);
  });

  it('sends a reverb throw its gap end only, and other effects no gap params', () => {
    const { chosen } = chooseMoments([cand('reverbThrow'), cand('telephone', 1, 0)], lines, 120);
    const [rt, dt] = chosen.map((c, i) => serviceMoment(planMoment(c, i, lines, 120, sha)));
    expect(rt).toMatchObject({ effect: 'reverb_throw' });
    expect(rt!['gap_end_s']).toBeCloseTo(sec(9.5), 9);
    expect(rt!['words_start_s']).toBeUndefined();
    expect(rt!['gap_start_s']).toBeUndefined();
    expect(dt).toMatchObject({ effect: 'telephone' });
    expect(Object.keys(dt!).filter((k) => k.startsWith('gap') || k === 'words_start_s')).toEqual([]);
  });

  it('sends a syllable delay and a reverb bloom their gap end (GAP_EFFECTS)', () => {
    for (const effect of ['syllableDelay', 'reverbBloom'] as const) {
      const c = { segment: 'verse1', line: 0, firstNote: 2, lastNote: 2, effect, reason: 'x', source: 'lyrics' as const, strength: 0 };
      const m = serviceMoment(planMoment({ ...c, on: true, rank: 0, position: 0, alternatives: [] }, 0, lines, 120, sha));
      expect(m['gap_end_s']).toBeCloseTo(sec(9.5), 9);
      expect(m['effect']).toBe(effect === 'syllableDelay' ? 'syllable_delay' : 'reverb_bloom');
    }
  });

  it('sends a ping-pong stutter as ping_pong_stutter, with no gap params', () => {
    const c = { segment: 'verse1', line: 0, firstNote: 0, lastNote: 0, effect: 'pingPongStutter' as const, reason: 'x', source: 'lyrics' as const, strength: 0 };
    const m = serviceMoment(planMoment({ ...c, on: true, rank: 0, position: 0, alternatives: [] }, 0, lines, 120, sha));
    expect(m['effect']).toBe('ping_pong_stutter');
    expect(Object.keys(m).filter((k) => k.startsWith('gap') || k === 'words_start_s')).toEqual([]);
  });

  it('a word stutter is sent its word\'s notes with sung ends (the first note\'s end is where fx.py measures its slices)', () => {
    const ws = linesOf({ ...song, generator: { ...song.generator, params: { ...song.generator.params, params: { sungMelody: { verse1: [n(1, 1, 'No-'), n(2, 1, 'Tice')] } } } } } as unknown as Song);
    const { chosen } = chooseMoments([{ segment: 'verse1', line: 0, firstNote: 0, lastNote: 1, effect: 'wordStutter', reason: 'x', source: 'lyrics', strength: 0 }], ws, 120);
    const m = serviceMoment(planMoment(chosen[0]!, 0, ws, 120, sha));
    expect(m).toMatchObject({ effect: 'word_stutter', word_start_s: sec(1), word_end_s: sec(4) });
    expect(m['notes']).toEqual([[sec(1), sec(2), 64], [sec(2), sec(4), 64]]);
  });
});
