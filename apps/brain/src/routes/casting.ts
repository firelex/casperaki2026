// Casting videos (docs/superpowers/specs/2026-11-28-video-modes-casting-design.md), admins only while the speech model
// is non-commercial, except the live player's routes (marked *), open to the song's owner (1 in 360,
// docs/superpowers/specs/2026-12-05-talent-submit-design.md):
//   POST /api/songs/:id/casting/script  { avatarId, outcome: 'fourYes' | 'threeOne' | 'notThisTime', backstory? } → 202 { task }
//                                        (kind castingScript; 400 naming a missing precondition, 409 while one runs)
//   GET  /api/songs/:id/casting/script  → { script, taskId } (the latest finished one; 404 none)
//   POST /api/songs/:id/casting/soundtrack → 202 { task } (kind castingSoundtrack, from the latest script)
// * GET  /api/songs/:id/casting/soundtrack.wav → the latest finished soundtrack (404 none)
//   GET  /api/songs/:id/casting/timeline → { timeline, taskId } (the latest finished soundtrack's)
//   POST /api/songs/:id/casting/video  { orientation: 'landscape' | 'portrait', quality: 'full' | 'preview', dancerIds: avatar ids (0-4), rapperId: avatar id | null } → 202 { task }
//                                        (kind castingVideo, from the latest soundtrack; 400 naming a missing precondition)
//   GET  /api/songs/:id/casting/video.mp4 → the latest finished casting video (404 none)
//   GET  /api/castings → { castings: [{ songId, title }] } the owner's songs with a finished casting soundtrack, latest first
// * GET  /api/songs/:id/casting/live?orientation=landscape|portrait&dancerIds=a,b&rapperId=x → the live player's manifest
//                                        (docs/superpowers/specs/2026-12-05-realtime-casting-design.md; 404 no soundtrack).
//                                        A casting submitted since the performance is made at submit
//                                        (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): the
//                                        judges-pending manifest (audioUrl the performance piece, holdUrl and
//                                        holdLoopFromSeconds) once its performance is made; 202 { state: 'pending' } until
//                                        then; 409 { message } when it failed
// * GET  /api/songs/:id/casting/live/judges → such a casting's judges' part: 200 { timeline, audioUrl, startSeconds,
//                                        lateAudioUrl, lateStartSeconds, soundtrackUrl } when its soundtrack is made, 202 { state: 'pending' } while it (or the script) is being made,
//                                        409 { message } (the task's own error) when it failed; 404 for an older casting
// * GET  /api/songs/:id/casting/live/judges/:taskId/judges-piece.mp3 → that judges' part's sound (judges-late.mp3: its
//                                        late piece, from the first line, for judges who came after it; casting.wav: the
//                                        whole soundtrack, which the browser's MP4 export encodes)
// * GET  /api/songs/:id/casting/live/:key/files/<path> → a file of that staged casting (400 for a path leaving it)
// * GET  /api/live-files/:engine/<path> → a file every live casting shares (kept by browsers)

import { existsSync } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';

import { Router, type Request, type Response } from 'express';

import { LIVE_PUBLIC } from '../casting/live.js';
import { storedCastingScript } from '../casting/writer.js';

import type { SongsStore } from '../store.js';
import { CASTING_VIDEO_FILE, CASTING_VIDEO_STAGE, TaskError, type BackgroundTasks } from '../tasks/tasks.js';
import { taskJson } from './tasks.js';

export interface CastingRouterDeps {
  readonly store: SongsStore;
  readonly tasks: Pick<BackgroundTasks, 'startCastingScript' | 'startCastingSoundtrack' | 'startCastingVideo' | 'stepFile' | 'liveCasting' | 'liveJudges' | 'liveJudgesFile' | 'liveCastingDir' | 'liveSharedDir'>;
  readonly isAdminRequest: (req: Request) => boolean;
  readonly ownerOf: (req: Request) => string;
}

export function createCastingRouter(deps: CastingRouterDeps): Router {
  const router = Router();
  const admin = (req: Request, res: Response) => {
    if (deps.isAdminRequest(req)) return true;
    res.status(403).json({ error: 'admin_only', message: 'Casting videos are limited to admins for now.' });
    return false;
  };

  router.post('/api/songs/:id/casting/script', (req, res) => {
    if (!admin(req, res)) return;
    const body = (req.body ?? {}) as { avatarId?: unknown; outcome?: unknown; backstory?: unknown };
    try {
      const task = deps.tasks.startCastingScript(deps.ownerOf(req), req.params.id, { avatarId: body.avatarId, outcome: body.outcome, ...(body.backstory !== undefined ? { backstory: body.backstory } : {}) });
      return res.status(202).json({ task: taskJson(task, '') });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  const latest = (owner: string, songId: string, kind: 'castingScript' | 'castingSoundtrack' | 'castingVideo') =>
    deps.store
      .listTasks(owner, '')
      .filter((t) => t.kind === kind && t.songId === songId && t.state === 'done')
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];

  router.get('/api/castings', (req, res) => {
    if (!admin(req, res)) return;
    const seen = new Set<string>();
    const castings = deps.store
      .listTasks(deps.ownerOf(req), '')
      .filter((t) => t.kind === 'castingSoundtrack' && t.state === 'done')
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
      .flatMap((t) => (t.songId === null || seen.has(t.songId) ? [] : (seen.add(t.songId), [{ songId: t.songId, title: t.title }])));
    return res.json({ castings });
  });

  router.post('/api/songs/:id/casting/soundtrack', (req, res) => {
    if (!admin(req, res)) return;
    try {
      const task = deps.tasks.startCastingSoundtrack(deps.ownerOf(req), req.params.id);
      return res.status(202).json({ task: taskJson(task, '') });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  router.get('/api/songs/:id/casting/soundtrack.wav', (req, res) => {
    const owner = deps.ownerOf(req);
    const t = latest(owner, req.params.id, 'castingSoundtrack');
    if (!t) return res.status(404).json({ error: 'not_found', message: 'No casting soundtrack has been made for this song yet.' });
    return res.sendFile(deps.tasks.stepFile(owner, t.id, 'soundtrack', 'casting.wav'));
  });

  router.get('/api/songs/:id/casting/timeline', (req, res) => {
    if (!admin(req, res)) return;
    const t = latest(deps.ownerOf(req), req.params.id, 'castingSoundtrack');
    if (!t) return res.status(404).json({ error: 'not_found', message: 'No casting soundtrack has been made for this song yet.' });
    return res.json({ timeline: t.result, taskId: t.id });
  });

  router.post('/api/songs/:id/casting/video', (req, res) => {
    if (!admin(req, res)) return;
    const body = (req.body ?? {}) as { orientation?: unknown; quality?: unknown; dancerIds?: unknown; rapperId?: unknown };
    try {
      const task = deps.tasks.startCastingVideo(deps.ownerOf(req), req.params.id, { orientation: body.orientation, quality: body.quality, dancerIds: body.dancerIds, rapperId: body.rapperId });
      return res.status(202).json({ task: taskJson(task, '') });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  router.get('/api/songs/:id/casting/video.mp4', (req, res) => {
    if (!admin(req, res)) return;
    const owner = deps.ownerOf(req);
    const t = latest(owner, req.params.id, 'castingVideo');
    if (!t) return res.status(404).json({ error: 'not_found', message: 'No casting video has been made for this song yet.' });
    try {
      return res.sendFile(deps.tasks.stepFile(owner, t.id, CASTING_VIDEO_STAGE, CASTING_VIDEO_FILE));
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  router.get('/api/songs/:id/casting/script', (req, res) => {
    if (!admin(req, res)) return;
    const done = latest(deps.ownerOf(req), req.params.id, 'castingScript');
    if (!done) return res.status(404).json({ error: 'not_found', message: 'No casting script has been written for this song yet.' });
    return res.json({ script: storedCastingScript(done.result), taskId: done.id });
  });

  router.get('/api/songs/:id/casting/live', async (req, res, next) => {
    const owner = deps.ownerOf(req);
    const q = req.query as Record<string, unknown>;
    const list = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v.split(',') : v === undefined || v === '' ? [] : v);
    try {
      const manifest = await deps.tasks.liveCasting(owner, req.params.id, {
        orientation: q.orientation,
        dancerIds: list(q.dancerIds),
        rapperId: typeof q.rapperId === 'string' && q.rapperId.length > 0 ? q.rapperId : null,
      });
      if ('state' in manifest) return res.status(202).json(manifest);
      return res.json(manifest);
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      return next(err); // Express 4 does not catch an async handler's throw
    }
  });

  router.get('/api/songs/:id/casting/live/judges', (req, res) => {
    try {
      const judges = deps.tasks.liveJudges(deps.ownerOf(req), req.params.id);
      if (!('state' in judges)) return res.json(judges);
      if (judges.state === 'pending') return res.status(202).json(judges);
      return res.status(409).json({ error: 'judges_failed', message: judges.message });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  router.get('/api/songs/:id/casting/live/judges/:taskId/:file', (req, res) => {
    try {
      // The file never changes at its address (a task's file), so browsers keep it.
      return res.sendFile(deps.tasks.liveJudgesFile(deps.ownerOf(req), req.params.id, req.params.taskId!, req.params.file!), { maxAge: '365d', immutable: true });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  /** Sends the file at the request's wildcard path below the folder `dirOf` gives (400 for a path leaving it). Both
   *  folders' files never change at an address, so browsers keep them. */
  const serveBelow = (dirOf: (req: Request) => string) => (req: Request, res: Response) => {
    const rel = (req.params as Record<string, string>)[0] ?? '';
    const clean = normalize(rel);
    if (rel.length === 0 || isAbsolute(rel) || clean.startsWith('..') || clean.split(/[\\/]/u).includes('..')) {
      return res.status(400).json({ error: 'invalid_path', message: 'That file path leaves the casting.' });
    }
    let root: string;
    try {
      root = dirOf(req);
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
    if (!existsSync(join(root, clean))) return res.status(404).json({ error: 'not_found', message: `There is no file ${rel} here.` });
    // A JSON file with a gzipped copy beside it (browserFiles.ts) goes gzipped to a browser that takes gzip.
    if (clean.endsWith('.json') && req.acceptsEncodings('gzip') === 'gzip' && existsSync(join(root, `${clean}.gz`))) {
      return res.sendFile(`${clean}.gz`, { root, dotfiles: 'deny', maxAge: '365d', immutable: true, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } });
    }
    return res.sendFile(clean, { root, dotfiles: 'deny', maxAge: '365d', immutable: true });
  };
  router.get('/api/songs/:id/casting/live/:key/files/*', serveBelow((req) => join(deps.tasks.liveCastingDir(deps.ownerOf(req), req.params.key!), LIVE_PUBLIC)));
  router.get('/api/live-files/:engine/*', serveBelow((req) => deps.tasks.liveSharedDir(req.params.engine!)));

  return router;
}
