// Every feature on a 3/4 and a 6/8 song (task 19 of docs/superpowers/plans/2026-12-19-three-four-six-eight; the Goals
// of docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md): the waltz (ballad, 96 bpm, C, a sung lead with
// words and a pickup) and the jig (Bright pop, 120 bpm, G, a note tied over a bar line) of
// packages/song-schema/test/fixtures/metre, run through the brain's own routes and tasks with the model services faked
// as the other specs fake them. The fixtures are hand-arranged and have no generator block; Sing sings sections as the
// generator made them, so the features that sing (and Write melody and Write lyrics before them) run on generated songs
// in the same genre, key, tempo and metre (a 3/4 ballad at 96 in C, a 6/8 Bright pop song at 120 in G). Hummed melodies
// stay in 4/4 (ruling): Hum on these songs is refused (400 hum_metre); so are 4/4 loops and percussion fills.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadValidatedCatalog, sungSections, VOCAL_MELODY_PARAM, writeAdlibs } from '@casperaki/arrangement';
import { ADLIBS_TRACK, beatsPerBar, currentLines, isTakeFresh, laneSungNotes, leadSungNotes, parseSong, rapLineCount, sectionStartSec, staleLines, sungLines, timeSignatureOf, VOCAL_FX_KIND, type Song, type TimeSignature } from '@casperaki/song-schema';

import { createApp, type CreateAppDeps } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { DEV_OWNER_ID, generateProject } from '../src/routes/songs.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import type { BackgroundTasks } from '../src/tasks/tasks.js';
import { RAP_TAIL_SEC, runAceLayer, type AceLayerOptions } from '../src/ace/aceLayerTask.js';
import type { AceMusicClient, ScoreRequest } from '../src/aiSong/aceMusicClient.js';
import { runAiMelody } from '../src/aiSong/aiMelodyTask.js';
import type { ServiceResult, VocalsClient } from '../src/sing/vocalsClient.js';
import { runTool, ToolError, type ToolContext } from '../src/assistant/tools.js';
import { leadNoteStarts } from '../src/musicVideo/input.js';
import { musicVideoFacts } from '../src/musicVideo/facts.js';
import { lyricLines, songTiming } from '../src/video/videoInput.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { fakeLyricModel, withStream } from './fakeLyricModel.js';
import { startFakeVocalsService, toneWav, type FakeVocalsService } from './fakeVocalsService.js';

const SINGER = 'yue2_female_dry2';
const FFMPEG = process.env.FFMPEG_BIN ?? 'ffmpeg';
const secondsOf = (path: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).toString());
/** The song's length in seconds: its bars of three quarter notes at its bpm. */
const songSeconds = (song: Song) => (song.songStructure.reduce((n, s) => n + s.bars.length, 0) * 3 * 60) / song.bpm;

const fixture = (name: 'waltz-3-4' | 'jig-6-8'): Song =>
  parseSong(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../packages/song-schema/test/fixtures/metre/${name}.json`, import.meta.url)), 'utf8')));

type Ev = { type?: string; note: number; duration: number; fullWord?: string };
type LaneBars = { notes?: Record<string, Ev[]> }[];

interface Harness { url: string; store: SongsStore; tasks: BackgroundTasks; stop: () => Promise<void> }

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, body: (text.startsWith('{') ? JSON.parse(text) : { text }) as Record<string, unknown> };
};

async function boot(env: Record<string, string>, deps: CreateAppDeps = {}): Promise<Harness> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig(env as NodeJS.ProcessEnv), { store, lyricModel: fakeLyricModel(), singPollMs: 5, ...deps });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    store,
    tasks: (app.locals as { tasks: BackgroundTasks }).tasks,
    stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })),
  };
}

/** Saves a test song as a project: an empty song of its genre, key, tempo and metre (POST /api/songs/empty), the test
 *  song saved over it with the empty song's generator block (the fixtures have none; every song in the Studio has one:
 *  a hand-arranged song is an empty song whose tracks the user wrote). Its id and the song as saved. */
async function saved(h: Harness, song: Song): Promise<{ id: string; song: Song }> {
  const empty = await send('POST', `${h.url}/api/songs/empty`, { genre: song.genre, key: song.key, bpm: song.bpm, timeSignature: timeSignatureOf(song), title: song.title });
  if (empty.status !== 201) throw new Error(`empty song: ${empty.status} ${JSON.stringify(empty.body)}`);
  const withGenerator = parseSong({ ...song, generator: (empty.body.song as Song).generator });
  const put = await send('PUT', `${h.url}/api/songs/${empty.body.id as string}`, { song: withGenerator });
  if (put.status !== 200) throw new Error(`save: ${put.status} ${JSON.stringify(put.body)}`);
  return { id: put.body.id as string, song: put.body.song as Song };
}

type TaskJson = { id: string; kind: string; state: string; message?: string; steps: { id: string; state: string }[] };
const taskOf = async (h: Harness, id: string) => ((await send('GET', `${h.url}/api/tasks`)).body.tasks as TaskJson[]).find((t) => t.id === id)!;

/** Starts a task, waits for it and applies it: the task and the applied song's id. */
async function runTask(h: Harness, body: Record<string, unknown>): Promise<{ task: TaskJson; songId: string }> {
  const r = await send('POST', `${h.url}/api/tasks`, body);
  if (r.status !== 201) throw new Error(`start ${String(body.kind)}: ${r.status} ${JSON.stringify(r.body)}`);
  const id = (r.body.task as TaskJson).id;
  await h.tasks.idle();
  const task = await taskOf(h, id);
  expect(task.state, task.message).toBe('ready');
  const applied = await send('POST', `${h.url}/api/tasks/${id}/apply`);
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  return { task, songId: applied.body.songId as string };
}

/** Waits for the background tasks, then applies the vocal effects runs waiting to be applied (Sing of a produced-vocal
 *  genre and a lines re-sing start one on applying), as the Studio does: the song's id after them, and how many. */
async function applyOpenEffects(h: Harness, songId: string): Promise<{ id: string; applied: number }> {
  let id = songId;
  let applied = 0;
  // applying one may start the next (a run on the lines the last one could not place): until none is open
  for (let round = 0; round < 5; round++) {
    await h.tasks.idle();
    const open = ((await send('GET', `${h.url}/api/tasks`)).body.tasks as TaskJson[]).filter((t) => t.kind === 'vocalFx' && (t.state === 'ready' || t.state === 'running'));
    if (open.length === 0) return { id, applied };
    for (const t of open.filter((x) => x.state === 'ready')) {
      const r = await send('POST', `${h.url}/api/tasks/${t.id}/apply`);
      if (r.status !== 200) throw new Error(`apply the vocal effects: ${r.status} ${JSON.stringify(r.body)}`);
      id = r.body.songId as string;
      applied++;
    }
  }
  throw new Error('vocal effects runs still open after five rounds');
}

const songOf = async (h: Harness, id: string) => (await send('GET', `${h.url}/api/songs/${id}`)).body.song as Song;

// ---------------------------------------------------------------------------------------------------------------
// Write melody, Write lyrics, Sing and every vocal task, rap and the ACE layer (generated songs in 3/4 and 6/8)
// ---------------------------------------------------------------------------------------------------------------

/** Rap lines from a pool (distinct rhyming couplets, as tasks.spec's rap model writes them). */
const RAP_POOL = [
  'I hit the street, I feel the beat tonight',
  'I never stop, I keep it burning bright',
  'We ride, we glide, together, never fall',
  'We hear the calling and we give it all',
  'The neon glowing, slowing on the road',
  'We keep on flowing and we drop the load',
  'My heart a drum that beats inside my chest',
  'I start to run, I never take a rest',
  'The fire in my soul is like a flame',
  'The higher that I go, I know my name',
  "I ride the waves, I'm braver every day",
  'The rhythm saves the night, it fades away',
  "We're running in the rain along the street",
  'The thunder and the wonder of the beat',
  'The stars are bright above the silent town',
  'Guitars are loud, we never slow it down',
];

/** The tests' language model: the fake lyric writer, the vocal effects prompt answered with no cues (the melody's own
 *  moments are used), the rap writer answered from RAP_POOL. */
function model(): ChatModel {
  const lyrics = fakeLyricModel();
  return withStream({
    complete: (messages: readonly ChatMessage[], options: { readonly thinking: boolean }) => {
      if (messages.some((m) => m.content.includes('vocal effects'))) return Promise.resolve(JSON.stringify({ cues: [] }));
      if (messages[0]!.content.includes('rap lyricist')) {
        const brief = messages.find((m) => m.role === 'user')!.content;
        const form = JSON.parse(brief.slice(brief.lastIndexOf('in this form: ') + 'in this form: '.length)) as { sections: { name: string; lines: string[] }[] };
        let k = 0;
        return Promise.resolve(JSON.stringify({ sections: form.sections.map((x) => ({ name: x.name, lines: x.lines.map(() => RAP_POOL[k++ % RAP_POOL.length]!) })) }));
      }
      return lyrics.complete(messages, options);
    },
  });
}

/** A generated song in `ts` saved as a project, as New song makes it (its vocal tracks empty), then Write melody
 *  (Casperaki) and a Write lyrics task applied. The singing features take a generated song (Sing sings sections as the
 *  generator made them; the fixtures have no generator). No genre lists 3/4 or 6/8 yet (task 20): the metre is asked
 *  for as the route tests ask for it (allowAnyMetre). */
async function generatedWithLyrics(h: Harness, o: { genre: string; key: string; bpm: number; ts: TimeSignature; seed: string }): Promise<{ id: string; song: Song }> {
  const made = await generateProject({ store: h.store, clock: () => new Date().toISOString() }, DEV_OWNER_ID, { genre: o.genre, key: o.key, bpm: o.bpm, seed: o.seed, timeSignature: o.ts, allowAnyMetre: true, params: { [VOCAL_MELODY_PARAM]: false } }, 'Metre song');
  expect(timeSignatureOf(made.song)).toBe(o.ts);
  const edited = await send('POST', `${h.url}/api/tracks/edit`, { song: made.song, op: { kind: 'writeMelody' } });
  if (edited.status !== 200) throw new Error(`Write melody: ${edited.status} ${JSON.stringify(edited.body)}`);
  const { songId } = await runTask(h, { kind: 'writeLyrics', songId: made.id, song: edited.body.song });
  return { id: songId, song: await songOf(h, songId) };
}

const GENERATED: [string, { genre: string; key: string; bpm: number; ts: TimeSignature; seed: string; tighten: boolean }][] = [
  ['a 3/4 ballad', { genre: 'ballad', key: 'C', bpm: 96, ts: '3/4', seed: 'metre-features-1', tighten: false }],
  ['a 6/8 Bright pop song', { genre: 'brightPop', key: 'G', bpm: 120, ts: '6/8', seed: 'metre-features-1', tighten: true }],
];

/** The lead's written notes of a section, in time order, with where each sits (song-schema laneSungNotes order). */
function leadEvents(song: Song, segment: string): Ev[] {
  const bars = song.arrangement[segment]!.overrides!['Vocal']!.bars as unknown as LaneBars;
  const per = beatsPerBar(timeSignatureOf(song));
  return bars
    .flatMap((bar, i) => Object.entries(bar.notes ?? {}).flatMap(([beat, evs]) => evs.filter((e) => e.type === 'vocalNote').map((e) => ({ t: i * per + Number.parseFloat(beat), e }))))
    .sort((a, b) => a.t - b.t)
    .map((x) => x.e);
}

type SentSection = { segment: string; section_bars: number; notes: { start: number; duration: number; midi: number; word: string }[]; line_of_note: number[]; sing_lines?: number[]; kept_lines?: unknown[] };

/** ACE's scores for the AI's melody: a waltz chorus (3/4) and a jig chorus (6/8), as ace-score.spec reads them. */
const WALTZ_SCORE = 'X:1\nM:3/4\nL:1/8\nQ:1/4=96\nV: Vocal\nK:C\n% chorus\nV: Vocal\n"F"f2 a2 c\'2|"C"g6|"G"d2 "G7"f2 g2|"C"c6|\n';
const JIG_SCORE = 'X:1\nM:6/8\nL:1/8\nQ:3/8=80\nV: Vocal\nK:G\n% chorus\nV: Vocal\n"G"G2 B d2 B|"D"A3 "G"G3|"C"E2 G c2 E|"D"D3 "G"G3|\n';

/** A fake ace service (the harness job contract, as ace-layer-task.spec fakes it): one step, then a tone `seconds` long. */
function fakeAce(seconds: number) {
  const submitted: Record<string, unknown>[] = [];
  const client = {
    submit: async (params: Record<string, unknown>) => (submitted.push(params), 'job1'),
    result: async (): Promise<ServiceResult> => ({ state: 'done', error: null, steps: [{ id: 'lego', label: 'Play the part over the song', state: 'done', started: 1_700_000_000, finished: 1_700_000_003, text: '3 s', numbers: {}, files: [] }] }) as unknown as ServiceResult,
    file: async () => toneWav(seconds),
    cancel: async () => true,
  };
  return { client: client as unknown as VocalsClient, submitted };
}

/** The ACE layer task's context for `song` (the brain's own runAceLayer), its render a tone as long as the song. */
function aceContext(dir: string, song: Song, options: AceLayerOptions, client: VocalsClient): Parameters<typeof runAceLayer>[0] {
  const id = `ace-${Math.random().toString(36).slice(2)}`;
  const render = join(dir, `${id}.wav`);
  writeFileSync(render, toneWav(songSeconds(song) + 2));
  return {
    taskId: id, input: song, options, client, filesDir: join(dir, 'files', id), takesDir: join(dir, 'takes'), ffmpegBin: FFMPEG, pollMs: 1,
    signal: new AbortController().signal, jobs: null, setJobs: () => undefined, setSteps: () => undefined, now: () => new Date().toISOString(), renderWav: async () => render,
  };
}

for (const [name, o] of GENERATED) {
  describe(`${name}: Write melody, Write lyrics, Sing, word check, tightening, re-sing, vocal FX, chops, ad-libs, transcription, rap`, { timeout: 120_000 }, () => {
    let dir: string;
    let svc: FakeVocalsService;
    let h: Harness;
    /** The sung song (Sing applied). */
    let sung: { id: string; song: Song };
    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'metre-features-sing-'));
      svc = await startFakeVocalsService();
      h = await boot({ VOCALS_SERVICE_URL: svc.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') }, { lyricModel: model() });
      const written = await generatedWithLyrics(h, o);
      const { songId } = await runTask(h, { kind: 'sing', songId: written.id, song: written.song, singerId: SINGER });
      // Sing of a produced-vocal genre (Bright pop) starts its vocal effects on applying: they are applied too, as the
      // Studio does (a re-sing waits for an open effects run)
      const { id, applied } = await applyOpenEffects(h, songId);
      expect(applied).toBe(o.tighten ? 1 : 0);
      sung = { id, song: await songOf(h, id) };
    }, 120_000);
    afterAll(async () => {
      await h.tasks.idle();
      await h.stop();
      await svc.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    it('Write melody and Write lyrics: the lead has words on its notes, the song stays in its metre', () => {
      expect(timeSignatureOf(sung.song)).toBe(o.ts);
      const sections = sungSections(sung.song);
      expect(sections.length).toBeGreaterThan(0);
      for (const s of sections) expect(leadEvents(sung.song, s.name).every((e) => (e.fullWord ?? '').length > 0)).toBe(true);
      for (const s of sung.song.songStructure) for (const b of s.bars) expect(b.chords).toHaveLength(o.ts === '6/8' ? 2 : 3);
    });

    it("Sing: the vocal service gets the metre, every section's bars and each note's line as the shared line rule draws it (the word check and tightening work by line); tightening only in Bright pop", () => {
      const params = svc.jobs.find((j) => j.stage === 'sing')!.params as Record<string, unknown> & { sections: SentSection[] };
      expect(params).toMatchObject({ bpm: o.bpm, beats_per_bar: 3, time_signature: o.ts, tighten: o.tighten });
      for (const sec of params.sections) {
        expect(sec.section_bars).toBe(sung.song.songStructure.find((x) => x.name === sec.segment)!.bars.length);
        const want: number[] = [];
        sungLines(sec.notes, o.ts).forEach((g, k) => g.forEach((n) => (want[n] = k)));
        expect(sec.line_of_note).toEqual(want);
        // no note past the section's end (bars of three quarter notes) but the last line's tail into the rest after
        expect(Math.max(...sec.notes.map((n) => n.start))).toBeLessThan(sec.section_bars * 3);
      }
      const takes = sung.song.aiArtifacts.filter((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Vocal');
      expect(takes.length).toBeGreaterThan(0);
      for (const t of takes) expect(isTakeFresh(sung.song, t)).toBe(true);
    });

    it('re-sing: a changed lead note greys its line only; re-singing that line sends it with the kept lines of the others', async () => {
      const segment = sungSections(sung.song).find((s) => currentLines(sung.song, s.name).length > 1)!.name;
      const lines = currentLines(sung.song, segment);
      const changed = structuredClone(sung.song);
      const first = lines[1]!.notes[0]!;
      const at = leadSungNotes(changed, segment).notes.findIndex((n) => n.start === first.start && n.midi === first.midi);
      leadEvents(changed, segment)[at]!.note += 2;
      const take = changed.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === 'Vocal')!;
      expect(staleLines(changed, take).stale).toEqual([{ startBeat: lines[1]!.startBeat, endBeat: lines[1]!.endBeat }]);
      const put = await send('PUT', `${h.url}/api/songs/${sung.id}`, { song: changed });
      expect(put.status).toBe(200);
      const jobs = svc.jobs.length;
      const { songId } = await runTask(h, { kind: 'sing', songId: put.body.id as string, song: changed, singerId: SINGER, sections: [segment], lines: [{ section: segment, indexes: [1] }] });
      await h.tasks.idle();
      const params = svc.jobs.slice(jobs).find((j) => j.stage === 'sing')!.params as Record<string, unknown> & { sections: SentSection[] };
      expect(params).toMatchObject({ beats_per_bar: 3, time_signature: o.ts });
      const sent = params.sections.find((x) => x.segment === segment)!;
      expect(sent.sing_lines).toEqual([1]);
      expect(sent.kept_lines!.length).toBe(lines.length - 1);
      const afterId = (await applyOpenEffects(h, songId)).id;
      const after = await songOf(h, afterId);
      const retake = after.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === 'Vocal')!;
      expect(staleLines(after, retake).stale).toEqual([]);
      sung = { id: afterId, song: after };
    });

    it("vocal FX: the effects service gets the metre and moments inside their section's seconds; the patches go on the song", async () => {
      const jobs = svc.jobs.length;
      const { songId } = await runTask(h, { kind: 'vocalFx', songId: sung.id, song: sung.song });
      const fx = svc.jobs.slice(jobs).find((j) => j.stage === 'fx')!.params as { bpm: number; beats_per_bar: number; time_signature: string; sections: { segment: string; moments: { word_start_s: number; word_end_s: number }[] }[] };
      expect(fx).toMatchObject({ bpm: o.bpm, beats_per_bar: 3, time_signature: o.ts });
      expect(fx.sections.flatMap((x) => x.moments).length).toBeGreaterThan(0);
      const spb = 60 / o.bpm;
      for (const x of fx.sections) {
        const section = sung.song.songStructure.find((y) => y.name === x.segment)!;
        // a take's own seconds: the section, a lead-in bar before it and the rest after it
        for (const m of x.moments) {
          expect(m.word_start_s).toBeGreaterThanOrEqual(0);
          expect(m.word_end_s).toBeLessThanOrEqual((section.bars.length + 2) * 3 * spb);
        }
      }
      const after = await songOf(h, songId);
      expect(after.aiArtifacts.some((a) => a.kind === VOCAL_FX_KIND)).toBe(true);
      sung = { id: songId, song: after };
    });

    it('vocal chops: a sung section turned into chops on its beats, put on the song', async () => {
      const section = sungSections(sung.song)[0]!.name;
      const r = await send('POST', `${h.url}/api/uploads/section-chops`, { song: sung.song, section, options: { pick: [0], variation: 0, stutter: true, blips: 'some', lowpassHz: null, delay: null, gapsOnly: false } });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const made = r.body as { sha256: string; durationSeconds: number; lufs: number; startSec: number; chops: { startSec?: number }[] };
      expect(made.startSec).toBeCloseTo(sectionStartSec(sung.song, section), 6);
      const placed = await send('POST', `${h.url}/api/tracks/edit`, { song: sung.song, op: { kind: 'addSectionChops', section, sha256: made.sha256, durationSeconds: made.durationSeconds, lufs: made.lufs, startSec: made.startSec } });
      expect(placed.status, JSON.stringify(placed.body)).toBe(200);
      expect((placed.body.song as Song).timeSignature).toBe(o.ts);
    });

    it("ad-libs: the ad-libs service gets the metre and the phrase starts in the section's beats", async () => {
      const choruses = sungSections(sung.song).map((s) => s.name).filter((n) => n.startsWith('chorus'));
      const withAdlibs = writeAdlibs(sung.song, { lines: ['oh yeah', 'hey'], sections: choruses, singerId: SINGER, take: 3 }, { low: 57, high: 73 }).song;
      const put = await send('PUT', `${h.url}/api/songs/${sung.id}`, { song: withAdlibs });
      expect(put.status).toBe(200);
      const jobs = svc.jobs.length;
      const { songId } = await runTask(h, { kind: 'adlibs', songId: put.body.id as string, song: withAdlibs });
      const params = svc.jobs.slice(jobs).find((j) => j.stage === 'adlibs')!.params as { beats_per_bar: number; time_signature: string; sections: { segment: string; notes: { start: number }[]; phrase_starts: number[] }[] };
      expect(params).toMatchObject({ beats_per_bar: 3, time_signature: o.ts });
      for (const x of params.sections) {
        const bars = sung.song.songStructure.find((y) => y.name === x.segment)!.bars.length;
        expect(x.notes.map((n) => n.start)).toEqual(laneSungNotes(withAdlibs, x.segment, ADLIBS_TRACK).map((n) => n.start));
        for (const b of x.phrase_starts) expect(b).toBeLessThan(bars * 3);
      }
      const after = await songOf(h, songId);
      expect(after.aiArtifacts.some((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === ADLIBS_TRACK)).toBe(true);
      sung = { id: songId, song: after };
    });

    it('transcription (Transcribe melody of a recording): the service gets the metre and the section in beats of three-beat bars; the notes go in', async () => {
      const segment = sungSections(sung.song)[0]!.name;
      const bars = sung.song.songStructure.find((y) => y.name === segment)!.bars.length;
      const wav = join(dir, 'recording.wav');
      execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=330:d=${(bars * 3 * 60) / o.bpm}`, wav]);
      const jobs = svc.jobs.length;
      const r = await send('POST', `${h.url}/api/tasks`, { kind: 'transcribe', songId: sung.id, song: sung.song, segment, recording: { name: 'take.wav', type: 'audio/wav', data: readFileSync(wav).toString('base64') }, hasBacking: false });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      await h.tasks.idle();
      const task = await taskOf(h, (r.body.task as TaskJson).id);
      expect(task.state, task.message).toBe('ready');
      const params = svc.jobs.slice(jobs).find((j) => j.stage === 'transcribe')!.params as Record<string, unknown>;
      expect(params).toMatchObject({ beats_per_bar: 3, time_signature: o.ts, section_beats: bars * 3 });
    });

    it("Write melody with the AI, keeping the song's words: ACE is asked for the metre; its chorus goes in with a chord a pulse", async () => {
      const sent: ScoreRequest[] = [];
      const aceMusic: AceMusicClient = { writeScore: async (r) => (sent.push(r), o.ts === '3/4' ? WALTZ_SCORE : JIG_SCORE) };
      const r = await runAiMelody({ aceMusic, writeLyrics: () => Promise.reject(new Error('the words are written')) }, sung.song, { types: ['chorus'] }, () => undefined, new AbortController().signal, () => new Date().toISOString());
      expect(sent[0]!.timeSignature).toBe(o.ts);
      expect(r.lyricsFirst).toBeUndefined();
      const placed = await send('POST', `${h.url}/api/tracks/edit`, { song: sung.song, op: { kind: 'applyAiMelody', ai: r.ai } });
      expect(placed.status, JSON.stringify(placed.body)).toBe(200);
      const out = placed.body.song as Song;
      expect(out.timeSignature).toBe(o.ts);
      const chorus = out.songStructure.find((x) => x.name.startsWith('chorus'))!;
      for (const b of chorus.bars) expect(b.chords).toHaveLength(o.ts === '6/8' ? 2 : 3);
      expect(leadEvents(out, chorus.name).every((e) => (e.fullWord ?? '').length > 0)).toBe(true);
    });

    it('the ACE layer (a guitar): the service gets the metre; each section clip lasts its bars of three quarter notes; it goes on the song', async () => {
      const seconds = (song: Song) => songSeconds(song);
      const { client, submitted } = fakeAce(seconds(sung.song) + 2);
      const result = await runAceLayer(aceContext(dir, sung.song, { instrument: 'guitar', words: 'warm', seed: 5 }, client));
      expect(submitted[0]).toMatchObject({ bpm: o.bpm, beats_per_bar: 3, time_signature: o.ts });
      for (const t of result.takes) expect(t.durationSeconds).toBeCloseTo((sung.song.songStructure.find((x) => x.name === t.segment)!.bars.length * 3 * 60) / o.bpm, 6);
      const placed = await send('POST', `${h.url}/api/tracks/edit`, { song: sung.song, op: { kind: 'applyAceLayer', result } });
      expect(placed.status, JSON.stringify(placed.body)).toBe(200);
      expect((placed.body.song as Song).timeSignature).toBe(o.ts);
    });

    it('Write rap lyrics: a line a bar of the chosen verse, in its metre', async () => {
      const verse = sung.song.songStructure.find((s) => s.name.startsWith('verse'))!;
      const { songId } = await runTask(h, { kind: 'writeRapLyrics', songId: sung.id, song: sung.song, style: 'male rap vocals', sections: [verse.name] });
      const after = await songOf(h, songId);
      const rap = (after.generator!.params as { params: { rapLyrics: Record<string, string[]> } }).params.rapLyrics;
      expect(rap[verse.name]).toHaveLength(rapLineCount(verse.bars.length));
      expect(after.timeSignature).toBe(o.ts);
      sung = { id: songId, song: after };
    });

    it("rap: ACE raps the written words of the verse from its start to the end of its bars of three quarter notes (and its tail); the rap goes on the song", async () => {
      const verse = sung.song.songStructure.find((x) => x.name.startsWith('verse'))!;
      const rapLyrics = (sung.song.generator!.params as { params: { rapLyrics: Record<string, string[]> } }).params.rapLyrics;
      const { client, submitted } = fakeAce(songSeconds(sung.song) + 2);
      const result = await runAceLayer(aceContext(dir, sung.song, { instrument: 'rap', words: 'male rap vocals', sections: [verse.name], rapWords: { [verse.name]: rapLyrics[verse.name]!.join('\n') }, seed: 2 }, client));
      expect(submitted[0]).toMatchObject({ beats_per_bar: 3, time_signature: o.ts });
      const start = sectionStartSec(sung.song, verse.name);
      const end = start + (verse.bars.length * 3 * 60) / o.bpm;
      const sent = (submitted[0]!['sections'] as { name: string; start: number; end: number }[])[0]!;
      expect(sent.start).toBeCloseTo(start, 6);
      expect(sent.end).toBeCloseTo(Math.min(songSeconds(sung.song), end + RAP_TAIL_SEC), 6);
      const placed = await send('POST', `${h.url}/api/tracks/edit`, { song: sung.song, op: { kind: 'applyAceLayer', result } });
      expect(placed.status, JSON.stringify(placed.body)).toBe(200);
      expect((placed.body.song as Song).aiArtifacts.some((a) => a.attachedTo.scope === 'segment' && a.attachedTo.instrument === 'Rap')).toBe(true);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Render, mastering, an uploaded track's place, stems, REAPER and Logic exports (the fixtures, hand-arranged songs)
// ---------------------------------------------------------------------------------------------------------------


/** A sound library with no sounds in it (its sheets empty): the real lowering and the real renderer and mastering run
 *  on it, every instrument played by the engine's stub samples. */
function emptyLibrary(dir: string): string {
  const root = join(dir, 'library');
  mkdirSync(join(root, 'instruments'), { recursive: true });
  writeFileSync(join(root, 'fxMetadata.json'), '{}');
  writeFileSync(join(root, 'multisampleMetadata.json'), '{"recordings": {}}');
  return join(root, 'instruments');
}

async function waitUntil<T>(what: string, poll: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 1200; i++) {
    const got = await poll();
    if (got !== undefined) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}

interface FakeHum { url: string; forms: Record<string, string>[]; stop: () => Promise<void> }

/** A fake hum service (as transcribe-track-task.spec fakes it): records each form, hears two notes. */
async function startFakeHum(): Promise<FakeHum> {
  const forms: Record<string, string>[] = [];
  const server: Server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData();
      const fields: Record<string, string> = {};
      for (const [k, v] of form.entries()) if (typeof v === 'string') fields[k] = v;
      forms.push(fields);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ bpm: 120, beats: [], downbeats: [], key: { tonic: 0, scale: 'major' }, notes: [{ onsetSec: 0.1, offsetSec: 0.6, midi: 64 }, { onsetSec: 0.8, offsetSec: 1.5, midi: 67 }], tookMs: 3 }));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, forms, stop: () => new Promise<void>((r) => server.close(() => r())) };
}

describe('render, mastering, an uploaded track (placed, transcribed), stems, REAPER and Logic on the waltz and the jig', { timeout: 120_000 }, () => {
  let dir: string;
  let h: Harness;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'metre-features-render-'));
    // the engine's standard mix (a copy: approvals would write to it), which a song's genre mix starts from
    copyFileSync(fileURLToPath(new URL('../../native-engine/config/mix-config.json', import.meta.url)), join(dir, 'mix-config.json'));
    hum = await startFakeHum();
    h = await boot({ HUM_SERVICE_URL: hum.url, BRAIN_TASK_FILES_DIR: join(dir, 'files'), CASPERAKI_SAMPLE_LIBRARY_ROOT: emptyLibrary(dir), CASPERAKI_MIX_CONFIG: join(dir, 'mix-config.json'), BRAIN_RENDERS_DIR: join(dir, 'renders'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes'), BRAIN_PLAYBACK_DIR: join(dir, 'playback'), BRAIN_SAMPLE_CACHE_DIR: join(dir, 'cache') });
  });
  let hum: FakeHum;
  afterAll(async () => {
    await h.stop();
    await hum.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  for (const name of ['waltz-3-4', 'jig-6-8'] as const) {
    it(`${name}: Transcribe an uploaded vocal: the hum service gets the song's metre; its notes go on the track`, async () => {
      const { id, song } = await saved(h, fixture(name));
      const wav = join(dir, `${name}-vocal.wav`);
      execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:d=3', '-t', '3', wav]);
      const up = await fetch(`${h.url}/api/uploads/track?group=vocals`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: readFileSync(wav) });
      expect(up.status).toBe(200);
      const upload = (await up.json()) as { sha256: string; durationSeconds: number; lufs: number };
      const placed = await send('POST', `${h.url}/api/tracks/edit`, { song, op: { kind: 'addUserAudio', track: 'Vocal 2', group: 'vocals', startSec: 0, ...upload } });
      expect(placed.status, JSON.stringify(placed.body)).toBe(200);
      const withVocal = placed.body.song as Song;
      const put = await send('PUT', `${h.url}/api/songs/${id}`, { song: withVocal });
      expect(put.status).toBe(200);
      const forms = hum.forms.length;
      await runTask(h, { kind: 'transcribeTrack', songId: put.body.id as string, song: withVocal, track: 'Vocal 2' });
      expect(hum.forms.slice(forms)).toEqual([expect.objectContaining({ bpm: String(song.bpm), beats_per_bar: '3', time_signature: timeSignatureOf(song) })]);
    });

    it(`${name}: the server render and its mastering last the song's bars of three quarter notes; the engine gets the metre`, async () => {
      const { id, song } = await saved(h, fixture(name));
      const started = await send('POST', `${h.url}/api/songs/${id}/render`);
      expect(started.status, JSON.stringify(started.body)).toBe(202);
      const done = await waitUntil('the render', async () => {
        const s = (await send('GET', `${h.url}/api/songs/${id}/render`)).body as { state: string; error?: string };
        if (s.state === 'failed') throw new Error(`render failed: ${s.error}`);
        return s.state === 'done' ? s : undefined;
      });
      expect(done.state).toBe('done');
      const songDir = join(dir, 'renders', id);
      const engineSong = JSON.parse(readFileSync(join(songDir, 'song.json'), 'utf8')) as { timeSignature?: string; tempo: number };
      expect(engineSong).toMatchObject({ timeSignature: timeSignatureOf(song), tempo: song.bpm });
      for (const wav of ['out-unmastered.wav', 'out.wav']) {
        const sec = secondsOf(join(songDir, wav));
        // the song, then the instruments' tails (2.5 to 3 s); read as bars of four beats it would be a bar a third longer
        // (the jig: 16 s of song, not 12)
        expect(sec).toBeGreaterThanOrEqual(songSeconds(song) - 0.01);
        expect(sec).toBeLessThanOrEqual(songSeconds(song) + 3);
      }
    });

    it(`${name}: an uploaded guitar placed a bar in starts there in the lowered song and plays in the render`, async () => {
      const { id, song } = await saved(h, fixture(name));
      const wav = join(dir, `${name}-guitar.wav`);
      execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:d=4', '-t', '4', wav]);
      const up = await fetch(`${h.url}/api/uploads/track?group=electricGuitars`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: readFileSync(wav) });
      expect(up.status).toBe(200);
      const upload = (await up.json()) as { sha256: string; durationSeconds: number; lufs: number };
      const bar = (3 * 60) / song.bpm;
      const placed = await send('POST', `${h.url}/api/tracks/edit`, { song, op: { kind: 'addUserAudio', track: 'Guitar take', group: 'electricGuitars', startSec: bar, ...upload } });
      expect(placed.status, JSON.stringify(placed.body)).toBe(200);
      const withGuitar = placed.body.song as Song;
      expect(withGuitar.timeSignature).toBe(timeSignatureOf(song));
      const put = await send('PUT', `${h.url}/api/songs/${id}`, { song: withGuitar });
      expect(put.status).toBe(200);
      const newId = put.body.id as string;
      expect((await send('POST', `${h.url}/api/songs/${newId}/render`)).status).toBe(202);
      await waitUntil('the render with the guitar', async () => {
        const s = (await send('GET', `${h.url}/api/songs/${newId}/render`)).body as { state: string; error?: string };
        if (s.state === 'failed') throw new Error(`render failed: ${s.error}`);
        return s.state === 'done' ? s : undefined;
      });
      const insts = readdirSync(join(dir, 'renders', newId)).filter((f) => /^inst-\d+\.json$/u.test(f)).map((f) => JSON.parse(readFileSync(join(dir, 'renders', newId, f), 'utf8')) as { name: string; clips?: { segment: string; startSec?: number; offsetSec?: number }[] });
      const guitar = insts.find((i) => i.name === 'Guitar take');
      expect(guitar, insts.map((i) => i.name).join(', ')).toBeDefined();
      expect(guitar!.clips!.map((c) => c.startSec)).toEqual([bar]);
    });

    for (const format of ['stems', 'reaper', 'logic'] as const) {
      it(`${name}: the ${format} export: one stem a track as long as the song, the project in the song's metre`, async () => {
        const { id, song } = await saved(h, fixture(name));
        const started = await send('POST', `${h.url}/api/songs/${id}/daw-export`, { format, tracks: ['Keys', 'Bass'] });
        expect(started.status, JSON.stringify(started.body)).toBe(202);
        const job = started.body.id as string;
        const done = await waitUntil(`the ${format} export`, async () => {
          const s = (await send('GET', `${h.url}/api/daw-exports/${job}`)).body as { state: string; error?: string; downloadUrl?: string };
          if (s.state === 'failed') throw new Error(`export failed: ${s.error}`);
          return s.state === 'done' ? s : undefined;
        });
        const zip = Buffer.from(await (await fetch(`${h.url}${done.downloadUrl!}`)).arrayBuffer());
        const unzipped = join(dir, `${name}-${format}`);
        mkdirSync(unzipped, { recursive: true });
        writeFileSync(join(unzipped, 'x.zip'), zip);
        execFileSync('unzip', ['-q', '-o', join(unzipped, 'x.zip'), '-d', unzipped]);
        const files = execFileSync('find', [unzipped, '-type', 'f']).toString().trim().split('\n');
        const stems = files.filter((f) => /\/Audio\/(Keys|Bass)\.wav$/u.test(f));
        expect(stems.length, files.join('\n')).toBe(2);
        for (const f of stems) expect(secondsOf(f)).toBeGreaterThanOrEqual(songSeconds(song) - 0.01);
        const readme = readFileSync(files.find((f) => f.endsWith('README.txt'))!, 'utf8');
        expect(readme).toContain(timeSignatureOf(song));
        if (format === 'reaper') {
          const rpp = readFileSync(files.find((f) => f.endsWith('.RPP'))!, 'utf8');
          expect(rpp).toMatch(new RegExp(`TEMPO ${song.bpm} ${timeSignatureOf(song).replace('/', ' ')}`, 'u'));
          // the second section's region starts at its bar of three quarter notes
          const second = (song.songStructure[0]!.bars.length * 3 * 60) / song.bpm;
          expect(rpp).toContain(`MARKER 2 ${second}`);
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Hum and loops refused; the assistant; the music and casting videos' inputs (the fixtures)
// ---------------------------------------------------------------------------------------------------------------

describe('Hum and 4/4 loops refused, the assistant, and the videos on the waltz and the jig', () => {
  let h: Harness;
  beforeAll(async () => { h = await boot({}); });
  afterAll(async () => { await h.stop(); });
  const rowOf = (lowLevel: string) => {
    const row = loadValidatedCatalog().entries.find((e) => e.lowLevel.startsWith(lowLevel));
    if (!row) throw new Error(`the catalogue has no ${lowLevel} row`);
    return row;
  };

  for (const name of ['waltz-3-4', 'jig-6-8'] as const) {
    const ts = name === 'waltz-3-4' ? '3/4' : '6/8';

    it(`${name}: Write melody with Hum is refused (400 hum_metre), the song unchanged`, async () => {
      const { song } = await saved(h, fixture(name));
      const notes = Array.from({ length: 8 }, (_, i) => ({ start: i * 4, duration: 2, midi: 67 }));
      const r = await send('POST', `${h.url}/api/tracks/edit`, { song, op: { kind: 'applyHummedMelody', type: 'chorus', bars: 8, notes } });
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: 'hum_metre', message: `A hummed melody is in 4/4 (8 bars of four beats), but this song is in ${ts}. Hum a melody for a 4/4 song.` });
    });

    it(`${name}: a 4/4 loop, a percussion fill, are refused with the loop's and the song's metre`, async () => {
      const { song } = await saved(h, fixture(name));
      const loop = await send('POST', `${h.url}/api/tracks/edit`, { song, op: { kind: 'changeSound', track: 'Keys', soundId: rowOf('percussionLoops').id } });
      expect(loop.status).toBe(400);
      expect(loop.body).toEqual({ error: 'loop_metre', message: `This loop is in 4/4; this song is in ${ts}.` });
      const fill = await send('POST', `${h.url}/api/transitions/set`, { song, segments: [song.songStructure[0]!.name], type: 'percussionBreaksFills', placement: 'midSegment', on: true, soundId: rowOf('percussionBreaksFills').id });
      expect(fill.status).toBe(400);
      expect(fill.body).toEqual({ error: 'loop_metre', message: `This loop is in 4/4; this song is in ${ts}.` });
    });

    it(`${name}: the assistant reads the song in its metre and edits it in bars of three quarter notes`, async () => {
      const { song } = await saved(h, fixture(name));
      const ctx: ToolContext = { song, title: 'Test', pro: false };
      const said = async (tool: string, args: unknown) => (await runTool(tool, args, ctx)).summary;
      expect(await said('get_song', {})).toContain(`Time signature ${ts}`);
      expect(await said('explain_chords', { section: 'verse1' })).toBeTruthy();
      expect(await said('explain_section', { section: 'chorus1' })).toBeTruthy();
      // the chorus's pickup ("Oh", a beat before its first bar) sounds over the verse's last bar (C)
      if (name === 'waltz-3-4') expect(await said('explain_melody', { section: 'chorus1' })).toContain('Line 1, from bar 0 beat 3: Oh G4 (5 of the key, in the chord), round C5');
      const edits: [string, unknown][] = [
        ['add_section', { type: 'bridge', after: 'verse1' }],
        ['duplicate_section', { name: 'chorus1' }],
        ['set_section_bars', { name: 'verse1', bars: 6 }],
        // beat 2 (a 32nd-note grid: 8 a quarter note)
        ['set_drum_hits', { sections: ['verse1'], drum: 'snareDrum1', steps: [8], on: true }],
      ];
      // a step past a bar of three beats (beat 4 of common time) is said back to the model, not a crash of the chat
      await expect(Promise.resolve().then(() => runTool('set_drum_hits', { sections: ['verse1'], drum: 'snareDrum1', steps: [8, 24], on: true }, { ...ctx }))).rejects.toThrow(
        new ToolError(`This song is in ${ts}: a bar has three beats, steps 0 to 23 (0 = beat 1, 8 = beat 2, 16 = beat 3${ts === '6/8' ? '; the second pulse is step 12' : ''}). Step 24 is past the bar.`),
      );
      for (const [tool, args] of edits) {
        const out = await runTool(tool, args, ctx);
        const edited = (out as { song?: Song }).song;
        expect(edited, `${tool}: ${JSON.stringify(out).slice(0, 300)}`).toBeDefined();
        expect(timeSignatureOf(edited!)).toBe(ts);
        for (const s of edited!.songStructure) for (const b of s.bars) expect(b.chords).toHaveLength(ts === '6/8' ? 2 : 3);
      }
    });

    it(`${name}: the music video and casting video inputs count bars of three quarter notes`, async () => {
      const { song } = await saved(h, fixture(name));
      const t = songTiming(song);
      expect(t.beatsPerBar).toBe(3);
      const bar = (3 * 60) / song.bpm;
      expect(t.sections.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[0, 4 * bar], [4 * bar, 8 * bar]]);
      const facts = musicVideoFacts(song, 'Test');
      expect(facts).toMatchObject({ beatsPerBar: 3, timeSignature: ts });
      expect(facts.sections.map((x) => x.seconds)).toEqual([4 * bar, 4 * bar].map((x) => Math.round(x * 10) / 10));
      const lines = lyricLines(song);
      if (name === 'waltz-3-4') {
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) expect(l.endSeconds).toBeLessThanOrEqual(8 * bar + 1e-6);
      }
      for (const start of leadNoteStarts(song)) expect(start).toBeLessThan(8 * bar);
    });
  }
});
