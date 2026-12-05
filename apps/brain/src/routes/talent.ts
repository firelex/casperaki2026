// 1 in 360 (docs/superpowers/specs/2026-12-05-talent-submit-design.md, "The brain's API for 1 in 360"), for every
// signed-in user:
//   GET  /api/talent/singers → { singers: [{ id, name, style, portraitUrl, singerId, voiceName, backstory }] } the
//                              user's avatars with their singer's voice (voiceName null: no voice, or the voice was
//                              deleted) and their backstory (null: none written)
//   GET  /api/talent/songs?avatarId=<id> → { songs: [{ songId, title, hasRap, rapInPerformance }] } the user's songs
//                              this avatar can perform: sung by its voice, with a chorus (400 no avatarId, 404 unknown)
//   POST /api/talent/castings { songId, avatarId, backstory?, rapperId? } → 202 { casting }: draws the verdict and
//                              starts the script; the soundtrack starts by itself when it is written. 400 naming the
//                              reason (not sung by this voice, no chorus, a rapper needed or not, name clash, …),
//                              404 unknown song, 409 one under way for the song, 503 not set up
//   GET  /api/talent/castings → { castings: TalentCasting[] } newest first (src/casting/talent.ts)

import { Router, type Request, type Response } from 'express';

import type { UserAvatars } from '../avatars/userAvatars.js';
import { songSinger, songSingers } from '../avatars/videoAvatars.js';
import { performanceCut, isChorusSection } from '../casting/performanceCut.js';
import { drawVerdict, talentCastings } from '../casting/talent.js';
import { performedRap, rapParts } from '../casting/video.js';
import type { SongsStore } from '../store.js';
import { TaskError, type BackgroundTasks } from '../tasks/tasks.js';
import { songTiming } from '../video/videoInput.js';
import { portraitUrl } from './avatars.js';

export interface TalentRouterDeps {
  readonly store: SongsStore;
  readonly tasks: Pick<BackgroundTasks, 'startCastingScript'>;
  /** The users' avatars (BRAIN_SINGERS_DATA_DIR); without them, 1 in 360 answers 503. */
  readonly avatars?: UserAvatars;
  /** The name of one of the owner's singers (a voice), or null when there is no such singer (deleted). */
  readonly voiceName: (ownerId: string, singerId: string) => string | null;
  /** Draws the show's verdict (verdictRandom; tests pass a seeded one). */
  readonly random: () => number;
  readonly ownerOf: (req: Request) => string;
}

export function createTalentRouter(deps: TalentRouterDeps): Router {
  const router = Router();
  const avatarsOf = (res: Response): UserAvatars | undefined => {
    if (!deps.avatars) res.status(503).json({ error: 'not_configured', message: '1 in 360 is not set up: BRAIN_SINGERS_DATA_DIR is not set.' });
    return deps.avatars;
  };
  const failed = (res: Response, err: unknown) => {
    if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
    throw err;
  };

  router.get('/api/talent/singers', (req, res) => {
    const avatars = avatarsOf(res);
    if (!avatars) return;
    const owner = deps.ownerOf(req);
    const singers = avatars.list(owner).map((a) => ({
      id: a.id,
      name: a.name,
      style: a.style,
      portraitUrl: portraitUrl(a),
      singerId: a.singerId,
      voiceName: a.singerId === null ? null : deps.voiceName(owner, a.singerId),
      backstory: a.backstory ?? null,
    }));
    return res.json({ singers });
  });

  router.get('/api/talent/songs', (req, res) => {
    const avatars = avatarsOf(res);
    if (!avatars) return;
    const owner = deps.ownerOf(req);
    const avatarId = req.query.avatarId;
    if (typeof avatarId !== 'string' || avatarId.length === 0) return res.status(400).json({ error: 'invalid_query', message: 'Say which singer: ?avatarId=<id>.' });
    const avatar = avatars.get(owner, avatarId);
    if (!avatar) return res.status(404).json({ error: 'not_found', message: `You have no singer "${avatarId}".` });
    if (avatar.singerId === null) return res.json({ songs: [] });
    const singers = songSingers(deps.store.listTasks(owner, ''));
    const songs = deps.store.listProjects(owner).flatMap((p) => {
      if (singers.get(p.songId) !== avatar.singerId) return [];
      const stored = deps.store.get(p.songId);
      if (!stored) throw new Error(`the project "${p.title}" points at song ${p.songId}, which is not stored`);
      const song = stored.song;
      const sections = songTiming(song).sections;
      if (!sections.some((s) => isChorusSection(s.name))) return [];
      return [{ songId: p.songId, title: p.title, hasRap: rapParts(song, Number.POSITIVE_INFINITY).length > 0, rapInPerformance: performedRap(song, performanceCut(sections)).length > 0 }];
    });
    return res.json({ songs });
  });

  router.post('/api/talent/castings', (req, res) => {
    if (!avatarsOf(res)) return;
    const owner = deps.ownerOf(req);
    const body = (req.body ?? {}) as { songId?: unknown; avatarId?: unknown; backstory?: unknown; rapperId?: unknown };
    if (typeof body.songId !== 'string' || body.songId.length === 0) return res.status(400).json({ error: 'invalid_body', message: 'Choose the song (songId).' });
    if (typeof body.avatarId !== 'string' || body.avatarId.length === 0) return res.status(400).json({ error: 'invalid_body', message: 'Choose the singer (avatarId).' });
    try {
      deps.tasks.startCastingScript(owner, body.songId, {
        avatarId: body.avatarId,
        outcome: drawVerdict(deps.random),
        ...(body.backstory !== undefined ? { backstory: body.backstory } : {}),
        ...(body.rapperId !== undefined ? { rapperId: body.rapperId } : {}),
        thenSoundtrack: true,
      });
    } catch (err) {
      return failed(res, err);
    }
    const casting = talentCastings(deps.store.listTasks(owner, '')).find((c) => c.songId === body.songId);
    if (!casting) throw new Error(`the casting of song ${body.songId} was started but is not among the owner's castings`);
    return res.status(202).json({ casting });
  });

  router.get('/api/talent/castings', (req, res) => {
    return res.json({ castings: talentCastings(deps.store.listTasks(deps.ownerOf(req), '')) });
  });

  return router;
}
