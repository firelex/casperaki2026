// Music videos told shot by shot (docs/superpowers/specs/2026-11-29-music-video-shot-list-design.md), admins only:
//   POST /api/songs/:id/music-video/shot-list { dancers: 0-4 } → 202 { task } (kind musicVideoShotList: DeepSeek writes
//        the treatment and the choruses' shots; 400 naming a missing precondition, 409 while one runs)
//   POST /api/songs/:id/music-video/render { shotListTaskId, span: { fromBar, toBar }, dancerIds, rapperId?, quality: 'full' | 'preview' }
//        → 202 { task } (kind musicVideoRender: those bars filmed into <videos>/<songId>/shots-landscape-<quality>.mp4)

import { Router, type Request, type Response } from 'express';

import type { SongsStore } from '../store.js';
import { TaskError, type BackgroundTasks } from '../tasks/tasks.js';
import { taskJson } from './tasks.js';

export interface MusicVideoRouterDeps {
  readonly store: SongsStore;
  readonly tasks: Pick<BackgroundTasks, 'startMusicVideoShotList' | 'startMusicVideoRender'>;
  readonly isAdminRequest: (req: Request) => boolean;
  readonly ownerOf: (req: Request) => string;
}

export function createMusicVideoRouter(deps: MusicVideoRouterDeps): Router {
  const router = Router();
  const admin = (req: Request, res: Response) => {
    if (deps.isAdminRequest(req)) return true;
    res.status(403).json({ error: 'admin_only', message: 'Music videos are limited to admins for now.' });
    return false;
  };
  const answer = (res: Response, start: () => ReturnType<BackgroundTasks['startMusicVideoShotList']>) => {
    try {
      return res.status(202).json({ task: taskJson(start(), '') });
    } catch (err) {
      if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  };
  router.post('/api/songs/:id/music-video/shot-list', (req, res) => {
    if (!admin(req, res)) return;
    const body = (req.body ?? {}) as { dancers?: unknown };
    return answer(res, () => deps.tasks.startMusicVideoShotList(deps.ownerOf(req), req.params.id, { dancers: body.dancers }));
  });
  router.post('/api/songs/:id/music-video/render', (req, res) => {
    if (!admin(req, res)) return;
    const body = (req.body ?? {}) as { shotListTaskId?: unknown; span?: unknown; dancerIds?: unknown; rapperId?: unknown; loveInterestId?: unknown; quality?: unknown };
    return answer(res, () =>
      deps.tasks.startMusicVideoRender(deps.ownerOf(req), req.params.id, { shotListTaskId: body.shotListTaskId, span: body.span, dancerIds: body.dancerIds, rapperId: body.rapperId, loveInterestId: body.loveInterestId, quality: body.quality }),
    );
  });
  return router;
}
