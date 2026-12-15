// The AI producer's brain routes (docs/superpowers/plans/2026-12-14-ai-producer-episodes-1-first-episode.md, task 4).
// The producer (apps/producer) drives the real Studio by clicking it; before a click sequence it asks the brain to dry-run
// the matching assistant tool (to catch a refusal off camera and to get the tool's one-line summary), to listen to part
// of the song with the music-listening model, and to speak narration lines in Deejay One's speaking voice.
//
//   GET  /api/producer/tools?pro=0|1  → { tools }
//   POST /api/producer/tool           { name, args, snapshot } → { summary, song?, action? } | 422 { error }  (the song is
//                                     not saved; a job tool acts on the owner's jobs as the assistant's does: cancel_job
//                                     really cancels)
//   POST /api/producer/listen         { songId, question, fromSection?, seconds 5-60 } → { text, clip: { fromS, toS } }
//   POST /api/producer/voice          { lines: [{ id, text, direction? }] } → { lines: [{ id, file, seconds, url }] }
//   GET  /api/producer/voice-files/:uuid/:file   (only the owner who had the lines spoken)
//   GET  /api/producer/songs-db       → { path }
//
// Every route needs the producer's secret in the x-producer-secret header (403 without it); the brain mounts this
// router only when BRAIN_PRODUCER_SECRET_FILE names the file holding it (bootstrap.ts). Ordinary users, the public demo
// account included, never reach these routes.

import { execFile } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { MixOverridesSchema, parseSong, type Song } from '@casperaki/song-schema';
import { sectionStartSec } from '@casperaki/song-schema/vocal-fx';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';

import { LevelsSchema, PartsSchema } from '../assistant/explain.js';
import type { JobsContext } from '../assistant/jobTools.js';
import { MixSnapshotSchema } from '../assistant/mixTools.js';
import { runTool, ToolError, toolSpecs, type ToolContext } from '../assistant/tools.js';
import { savedSongsOf } from '../edits/bring-in.js';
import type { AssistantJobsDeps } from '../assistant/route.js';
import type { MusicListener } from '../casting/listening.js';
import { NARRATOR_VOICE } from '../casting/cast.js';
import type { LineRequest } from '../casting/voices.js';
import type { LoudnessChecks } from '../render/loudnessCheck.js';
import { checkKey } from '../routes/loudness.js';
import type { SongsStore } from '../store.js';

const execFileAsync = promisify(execFile);

/** Deejay One's singer id: the producer's narrator speaks in this singer's speaking voice. */
export const DEEJAY_ONE_SINGER_ID = 'u-b227dc19d568';

/** The request header that carries the producer's secret. */
export const PRODUCER_SECRET_HEADER = 'x-producer-secret';
/** The shortest secret the producer routes accept. */
export const PRODUCER_SECRET_MIN_LENGTH = 16;
/** How long spoken lines are kept: the producer downloads them right after they are spoken. */
export const VOICE_KEEP_MS = 24 * 60 * 60 * 1000;
/** The most lines one voice request may have spoken, and the longest line. */
export const VOICE_MAX_LINES = 20;
export const VOICE_MAX_LINE_CHARS = 400;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const OWNER_KEY_RE = /^[0-9a-f]{16}$/u;
/** The folder name of an owner's voice files (a hash: owner ids may hold any character). */
const ownerKey = (ownerId: string) => createHash('sha256').update(ownerId).digest('hex').slice(0, 16);

/**
 * Deletes the voice folders (<root>/<owner key>/<uuid>) older than VOICE_KEEP_MS and returns them. Only folders named
 * as the voice route names them are touched; anything else under the root stays.
 */
export function sweepOldVoices(root: string, nowMs: number): string[] {
  if (!existsSync(root)) return [];
  const gone: string[] = [];
  for (const key of readdirSync(root)) {
    const ownerDir = join(root, key);
    if (!OWNER_KEY_RE.test(key) || !statSync(ownerDir).isDirectory()) continue;
    for (const uuid of readdirSync(ownerDir)) {
      const path = join(ownerDir, uuid);
      if (!UUID_RE.test(uuid) || !statSync(path).isDirectory()) continue;
      if (nowMs - statSync(path).mtimeMs > VOICE_KEEP_MS) {
        rmSync(path, { recursive: true, force: true });
        gone.push(path);
      }
    }
  }
  return gone;
}

/** The longest and shortest stretch of the song the producer can have listened to. */
export const LISTEN_MIN_SECONDS = 5;
export const LISTEN_MAX_SECONDS = 60;

/** A speaking voice as the casting soundtrack uses it: the description, the seed and the exact words the reference
 *  says; optionally how it always speaks (added to every line's note) and its pace (below 1: slower, pitch kept). */
export interface ProducerVoice {
  readonly description: string;
  readonly seed: number;
  readonly line: string;
  readonly style?: string;
  readonly tempo?: number;
}

/**
 * Deejay One's narration voice: the casting show's host (the narrator), warmer and more masculine than his singer's
 * speaking voice (owner, 2026-12-15), spoken slower and relaxed (the owner found draft 1 a fast talker).
 */
export const PRODUCER_VOICE: ProducerVoice = {
  description: NARRATOR_VOICE.description,
  seed: NARRATOR_VOICE.seed,
  line: NARRATOR_VOICE.referenceText,
  style: 'unhurried and relaxed, an easy conversational pace with a small pause after each sentence, a friendly music producer talking to the viewer',
  tempo: 0.88,
};

export interface ProducerListeningDeps {
  readonly listener: MusicListener;
  readonly exportSong: (ownerId: string, songId: string) => Promise<{ path: string; seconds: number }>;
  readonly ffmpegBin: string;
  /** Where the cut clips are kept. */
  readonly clipsDir: string;
}

export interface ProducerVoiceDeps {
  /** The speech service speaks the lines; their WAVs are kept in <filesDir>/voices. `signal` aborts when the client
   *  goes away. */
  readonly speak: (filesDir: string, requests: readonly LineRequest[], signal: AbortSignal) => Promise<Map<string, { file: string; seconds: number }>>;
  /** The folder holding one folder per owner and request: <root>/<owner key>/<uuid>/voices (nothing else may be kept
   *  there: old request folders are swept). */
  readonly root: string;
  /** Deejay One's speaking voice for this owner; undefined when the singer has none. `name` is for the error message. */
  readonly voiceOf: (ownerId: string) => { readonly name: string; readonly voice: ProducerVoice | undefined };
}

export interface ProducerRouterDeps {
  /** The producer's secret: every request must carry it in the x-producer-secret header. */
  readonly secret: string;
  readonly store: SongsStore;
  readonly ownerOf: (req: Request) => string;
  /** The songs database the brain writes, as a full path (GET /api/producer/songs-db: the producer's dress rehearsal
   *  runs only on the test brain's copy). */
  readonly songsDbPath: string;
  readonly jobs?: AssistantJobsDeps | undefined;
  readonly loudness?: LoudnessChecks | undefined;
  /** Unset: listening answers 503 naming MUSIC_LISTENING_URL (and BRAIN_TASK_FILES_DIR). */
  readonly listening?: ProducerListeningDeps | undefined;
  /** Unset: voices answer 503 naming SPEECH_SERVICE_URL, BRAIN_SINGERS_DATA_DIR and BRAIN_TASK_FILES_DIR. */
  readonly voice?: ProducerVoiceDeps | undefined;
}

/** The part of the Studio's snapshot (apps/web/src/producer/bridge.ts ProducerSnapshot) a tool's context needs. */
const SnapshotSchema = z.object({
  songId: z.string().min(1),
  song: z.unknown(),
  title: z.string(),
  pro: z.boolean(),
  mix: MixSnapshotSchema.optional(),
  levels: LevelsSchema.optional(),
  parts: PartsSchema.optional(),
  problems: z.object({ mix: z.string().optional(), levels: z.string().optional() }),
  mixOverrides: MixOverridesSchema.optional(),
});
const ToolBody = z.object({ name: z.string().min(1), args: z.unknown(), snapshot: SnapshotSchema });
const ListenBody = z.object({
  songId: z.string().min(1),
  question: z.string().min(1),
  fromSection: z.string().min(1).optional(),
  seconds: z.number().min(LISTEN_MIN_SECONDS).max(LISTEN_MAX_SECONDS),
});
const VoiceBody = z.object({
  lines: z
    .array(z.object({ id: z.string().regex(/^[\w-]{1,64}$/u), text: z.string().min(1).max(VOICE_MAX_LINE_CHARS), direction: z.string().min(1).max(VOICE_MAX_LINE_CHARS).optional() }))
    .min(1)
    .max(VOICE_MAX_LINES),
});

const bad = (res: Response, message: string) => res.status(400).json({ error: 'invalid_body', message });
const issueText = (e: z.ZodError) => {
  const i = e.issues[0];
  return i ? `${i.path.join('.')}: ${i.message}` : 'invalid body';
};
/** Async handlers: a rejection goes to express's error handler (loud), never an unhandled rejection. */
const route = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req: Request, res: Response, next: NextFunction) => void fn(req, res).catch(next);

export function createProducerRouter(deps: ProducerRouterDeps): Router {
  if (deps.secret.length < PRODUCER_SECRET_MIN_LENGTH) throw new Error(`createProducerRouter: the producer secret must be at least ${PRODUCER_SECRET_MIN_LENGTH} characters`);
  const router = Router();
  const specs = { pro: toolSpecs(true), plain: toolSpecs(false) };
  const expected = createHash('sha256').update(deps.secret).digest();

  router.use('/api/producer', (req, res, next) => {
    const given = req.get(PRODUCER_SECRET_HEADER);
    if (given === undefined || !timingSafeEqual(createHash('sha256').update(given).digest(), expected)) return res.status(403).json({ error: 'forbidden' });
    next();
  });

  router.get('/api/producer/songs-db', (_req, res) => {
    res.json({ path: resolve(deps.songsDbPath) });
  });

  router.get('/api/producer/tools', (req, res) => {
    const pro = req.query.pro;
    if (pro !== '0' && pro !== '1') return bad(res, 'pro: must be 0 or 1');
    res.json({ tools: pro === '1' ? specs.pro : specs.plain });
  });

  router.post('/api/producer/tool', route(async (req, res) => {
    const body = ToolBody.safeParse(req.body);
    if (!body.success) return bad(res, issueText(body.error));
    const owner = deps.ownerOf(req);
    const { snapshot } = body.data;
    // The Studio names the song by its address (the project id), which stays when an edit is saved as a new version.
    const project = deps.store.findProject(owner, snapshot.songId);
    if (!project) return res.status(404).json({ error: 'not_found', id: snapshot.songId });
    // The same context the assistant route builds (assistant/route.ts), from the Studio's snapshot.
    const song = parseSong(snapshot.song);
    const jobsDeps = deps.jobs;
    const jobs: JobsContext | undefined = jobsDeps
      ? // The jobs act on the version the project is on now (tasks.ts getProject wants a song id, not the address).
        { ownerId: owner, songId: project.songId, tasks: jobsDeps.tasks, store: deps.store, singers: () => jobsDeps.singers(owner), now: () => new Date() }
      : undefined;
    const checks = deps.loudness;
    const loudness = checks ? { run: (s: Song, groups: Parameters<LoudnessChecks['check']>[3]) => checks.check(checkKey(owner, project.createdAt), s, snapshot.mixOverrides, groups) } : undefined;
    const ctx: ToolContext = { song, title: snapshot.title, pro: snapshot.pro, mix: snapshot.mix, levels: snapshot.levels, parts: snapshot.parts, problems: snapshot.problems, jobs, loudness, songs: savedSongsOf(deps.store, owner) };
    try {
      res.json(await runTool(body.data.name, body.data.args, ctx));
    } catch (err) {
      if (err instanceof ToolError) return res.status(422).json({ error: err.message });
      throw err;
    }
  }));

  router.post('/api/producer/listen', route(async (req, res) => {
    const listening = deps.listening;
    if (!listening) return res.status(503).json({ error: 'listening_not_configured', message: 'Listening to the song needs MUSIC_LISTENING_URL and BRAIN_TASK_FILES_DIR in brain.env (and song rendering).' });
    const body = ListenBody.safeParse(req.body);
    if (!body.success) return bad(res, issueText(body.error));
    const owner = deps.ownerOf(req);
    const { songId, question, fromSection, seconds } = body.data;
    // The song's address (the project id) names the project; it is listened to as saved now (its current version).
    const project = deps.store.findProject(owner, songId);
    if (!project) return res.status(404).json({ error: 'not_found', id: songId });
    const stored = deps.store.get(project.songId);
    if (!stored) throw new Error(`song ${project.songId} (the current version of ${songId}) is not in the store`);
    if (fromSection !== undefined && !stored.song.songStructure.some((s) => s.name === fromSection)) {
      return bad(res, `fromSection: the song has no section "${fromSection}" (it has ${stored.song.songStructure.map((s) => s.name).join(', ')})`);
    }
    const fromS = fromSection === undefined ? 0 : sectionStartSec(stored.song, fromSection);
    const exported = await listening.exportSong(owner, project.songId);
    if (fromS >= exported.seconds) return bad(res, `fromSection: "${fromSection}" starts at ${fromS.toFixed(1)} s, after the song's end (${exported.seconds.toFixed(1)} s)`);
    const toS = Math.min(fromS + seconds, exported.seconds);
    mkdirSync(listening.clipsDir, { recursive: true });
    const clip = join(listening.clipsDir, `${randomUUID()}.wav`);
    try {
      await execFileAsync(listening.ffmpegBin, ['-v', 'error', '-y', '-ss', String(fromS), '-t', String(toS - fromS), '-i', exported.path, '-c:a', 'pcm_s16le', clip]);
    } catch (err) {
      rmSync(clip, { force: true });
      throw err;
    }
    try {
      const text = await listening.listener.describe(clip, question);
      res.json({ text, clip: { fromS, toS } });
    } finally {
      rmSync(clip, { force: true });
    }
  }));

  router.post('/api/producer/voice', route(async (req, res) => {
    const voice = deps.voice;
    if (!voice) return res.status(503).json({ error: 'speech_not_configured', message: 'Speaking lines needs SPEECH_SERVICE_URL, BRAIN_SINGERS_DATA_DIR and BRAIN_TASK_FILES_DIR in brain.env.' });
    const body = VoiceBody.safeParse(req.body);
    if (!body.success) return bad(res, issueText(body.error));
    const ids = body.data.lines.map((l) => l.id);
    if (new Set(ids).size !== ids.length) return bad(res, 'lines: ids must be different');
    const owner = deps.ownerOf(req);
    const { name, voice: v } = voice.voiceOf(owner);
    if (!v) return res.status(409).json({ error: 'no_speaking_voice', message: `${name} (singer ${DEEJAY_ONE_SINGER_ID}) has no speaking voice with its reference words: make it on the Singers page first.` });
    const requests: LineRequest[] = body.data.lines.map((l) => {
      const direction = [l.direction ?? '', v.style ?? ''].filter((x) => x !== '').join('; ');
      return { id: l.id, text: l.text, instruction: v.description, seed: v.seed, reference_text: v.line, ...(direction !== '' ? { direction } : {}), ...(v.tempo !== undefined ? { tempo: v.tempo } : {}) };
    });
    sweepOldVoices(voice.root, Date.now());
    const uuid = randomUUID();
    // A client that goes away stops the speech: the GPU is not kept busy for nobody.
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) gone.abort();
    });
    const spoken = await voice.speak(join(voice.root, ownerKey(owner), uuid), requests, gone.signal);
    res.json({
      lines: requests.map((r) => {
        const s = spoken.get(r.id);
        if (!s) throw new Error(`the speech service did not speak the line ${r.id}`);
        const file = s.file.split(/[\\/]/u).pop()!;
        return { id: r.id, file, seconds: s.seconds, url: `/api/producer/voice-files/${uuid}/${file}` };
      }),
    });
  }));

  router.get('/api/producer/voice-files/:uuid/:file', (req, res) => {
    const voice = deps.voice;
    if (!voice) return res.status(503).json({ error: 'speech_not_configured', message: 'Speaking lines needs SPEECH_SERVICE_URL, BRAIN_SINGERS_DATA_DIR and BRAIN_TASK_FILES_DIR in brain.env.' });
    const { uuid, file } = req.params;
    if (!UUID_RE.test(uuid) || !/^[A-Za-z0-9_.-]+$/u.test(file) || file.startsWith('.')) return bad(res, 'not a producer voice file');
    // Only the owner who had the lines spoken finds them: another owner's folder is not looked in.
    const path = resolve(voice.root, ownerKey(deps.ownerOf(req)), uuid, 'voices', file);
    if (!existsSync(path)) return res.status(404).json({ error: 'not_found' });
    res.sendFile(path);
  });

  return router;
}
