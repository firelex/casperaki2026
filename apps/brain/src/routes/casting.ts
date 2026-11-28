// Casting videos (docs/superpowers/specs/2026-11-28-video-modes-casting-design.md), admins only while the speech model
// is non-commercial:
//   POST /api/songs/:id/casting/script  { avatarId, outcome: 'fourYes' | 'threeOne' | 'notThisTime', backstory? } → 202 { task }
//                                        (kind castingScript; 400 naming a missing precondition, 409 while one runs)
//   GET  /api/songs/:id/casting/script  → { script, taskId } (the latest finished one; 404 none)
//   POST /api/songs/:id/casting/soundtrack → 202 { task } (kind castingSoundtrack, from the latest script)
//   GET  /api/songs/:id/casting/soundtrack.wav → the latest finished soundtrack (404 none)
//   GET  /api/songs/:id/casting/timeline → { timeline, taskId } (the latest finished soundtrack's)
//   POST /api/songs/:id/casting/video  { orientation: 'landscape' | 'portrait', quality: 'full' | 'preview', dancerIds: avatar ids (0-4), rapperId: avatar id | null } → 202 { task }
//                                        (kind castingVideo, from the latest soundtrack; 400 naming a missing precondition)
//   GET  /api/songs/:id/casting/video.mp4 → the latest finished casting video (404 none)

import { Router, type Request, type Response } from 'express';

import type { SongsStore } from '../store.js';
import { CASTING_VIDEO_FILE, CASTING_VIDEO_STAGE, TaskError, type BackgroundTasks } from '../tasks/tasks.js';
import { taskJson } from './tasks.js';

export interface CastingRouterDeps {
  readonly store: SongsStore;
  readonly tasks: Pick<BackgroundTasks, 'startCastingScript' | 'startCastingSoundtrack' | 'startCastingVideo' | 'stepFile'>;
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
    if (!admin(req, res)) return;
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
    return res.json({ script: done.result, taskId: done.id });
  });

  return router;
}
