// Avatars (docs/superpowers/specs/2026-11-27-avatars-design.md): the part packs they are dressed from and the
// user's own avatars, each a recipe with an optional voice (one of the user's singers).
//
//   GET    /api/avatar-packs                -> { packs: [{ name, title, thumbnailUrl, manifest }] }
//   GET    /api/avatar-packs/:pack/<path>   -> a pack file (VRM, PNG); for the designer, a .vrm/.glb/.png/.jpg of
//                                           SMALL_PACK_FILE or more is sent shrunk (textures at most 1024 pixels,
//                                           browserFiles.ts), made once and kept by the original's hash in
//                                           <BRAIN_TASK_FILES_DIR>/live/optimized (503 without that setting). Only the
//                                           designer reads this route: the video renderer and the live casting copy
//                                           pack files from disk, and realistic avatars are served elsewhere.
//   GET    /api/avatars                     -> { avatars: AvatarJson[] }
//   POST   /api/avatars                     body { name, recipe, singerId: string | null, portrait: PNG data URL,
//                                           backstory?: at most 1200 characters (blank or absent: none) }
//                                           -> 201 { avatar }   (400 for a bad recipe, unknown singer, portrait or backstory)
//   PUT    /api/avatars/:id                 same body -> { avatar } (replaces it: a backstory left out is removed)
//   POST   /api/avatars/backstory/draft     body { name, singerId: string | null, style: 'anime', recipe }
//                                           or { name, singerId, style: 'realistic', design } (admins)
//                                           -> { backstory } a short backstory (3 to 5 sentences) written by the
//                                           language model from the name, the voice's description and the look. It
//                                           takes what the designer shows, so a singer not saved yet can have one too.
//   POST   /api/avatars/backstory/polish    body { name, text } -> { backstory } the text improved by the model
//                                           (both: 400 bad body, 502 the model failed or gave an empty or too long
//                                           answer, 503 ASSISTANT_LLM_URL not set)
//   DELETE /api/avatars/:id                 -> { deleted: id }
//   GET    /api/avatars/:id/portrait        -> the portrait (PNG)
//   GET    /api/avatars/:id/vrm             -> a realistic avatar's built person (VRM)
//
// Realistic avatars (docs/superpowers/specs/2026-11-28-realistic-avatars-design.md; admins only, 403 admin_only):
//   GET    /api/avatars/realistic/library             -> { library } (the curated assets, no file paths)
//   POST   /api/avatars/realistic/builds              body { design } -> 202 { task } (kind avatarBuild)
//   GET    /api/avatars/realistic/builds/:taskId/vrm  -> the built person of a finished build
//   POST   /api/avatars/realistic                     body { name, singerId, buildTaskId, portrait, backstory? } -> 201 { avatar }
//   PUT    /api/avatars/realistic/:id                 same body -> { avatar }
//
// AvatarJson: { id, style, name, recipe | design, singerId, portraitUrl, vrmUrl (realistic), createdAt, updatedAt }.
// Without BRAIN_AVATAR_PACKS_DIR or BRAIN_SINGERS_DATA_DIR every route answers 503 naming the setting; realistic
// routes also need the avatar builder (AVATAR_BUILDER_URL, AVATAR_LIBRARY_FILE).

import { existsSync, statSync } from 'node:fs';
import { extname } from 'node:path';

import { Router, type Request, type Response } from 'express';

import { AvatarRecipeSchema, checkRecipe, type AvatarRecipe } from '@casperaki/video/avatar';
import { z } from 'zod';

import type { AvatarPacks } from '../avatars/avatarPacks.js';
import { builtVrm, type AvatarBuildResult } from '../avatars/avatarBuildTask.js';
import { animeLook, BACKSTORY_MAX, draftBackstory, polishBackstory, realisticLook } from '../avatars/backstory.js';
import { checkDesign, publicLibrary, RealisticDesignSchema, type RealisticDesign, type RealisticLibrary } from '../avatars/realisticDesign.js';
import { browserCopy, EMBEDDED_MAX, SHRUNK_EXTENSIONS } from '../casting/browserFiles.js';
import type { ChatModel } from '../llm/chatModel.js';
import { AVATAR_BUILD_NOT_SET_UP, TaskError, type BackgroundTasks } from '../tasks/tasks.js';
import type { TaskRow } from '../store.js';
import { taskJson } from './tasks.js';
import { MAX_PORTRAIT_BYTES, type UserAvatar, type UserAvatars } from '../avatars/userAvatars.js';
import { ownerOf } from './songs.js';

export interface AvatarsRouterDeps {
  readonly packs?: AvatarPacks;
  readonly avatars?: UserAvatars;
  /** Throws for a singer the owner cannot sing with (routes/singers.ts singerVoice). */
  readonly checkSinger: (ownerId: string, singerId: string) => void;
  /** A singer's (voice's) name and description, for drafting backstories; throws for an unknown singer. */
  readonly findVoice: (ownerId: string, singerId: string) => { name: string; description: string | null };
  /** The language model that drafts and polishes backstories (ASSISTANT_LLM_URL); without it those routes answer 503. */
  readonly chat?: ChatModel;
  /** Where the designer's shrunk pack files are kept and the ffmpeg that shrinks them (BRAIN_TASK_FILES_DIR). */
  readonly browserFiles?: { readonly cacheDir: string; readonly ffmpegBin: string };
  readonly now?: () => string;
  /** Whether the request is an admin's (realistic avatars are admins only for now). */
  readonly isAdminRequest: (req: Request) => boolean;
  /** Realistic avatars: the curated library, the tasks that build them and where builds keep their files. */
  readonly realistic?: {
    readonly library: RealisticLibrary;
    readonly tasks: { startAvatarBuild: BackgroundTasks['startAvatarBuild']; get: (ownerId: string, id: string) => TaskRow | undefined };
    readonly buildsDir: string;
  };
}

/** Pack files smaller than this are sent as they are (shrinking would save little). */
export const SMALL_PACK_FILE = 256 * 1024;

const backstoryField = z.string().trim().max(BACKSTORY_MAX, `the backstory is at most ${BACKSTORY_MAX} characters`).optional();
/** The stored form of a backstory field: none when blank or absent. */
const backstoryOf = (b: string | undefined) => (b ? { backstory: b } : {});

const RealisticBodySchema = z
  .object({
    name: z.string().trim().min(1, 'give the avatar a name').max(60),
    singerId: z.string().min(1).nullable(),
    buildTaskId: z.string().uuid('buildTaskId is a build task id'),
    portrait: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/u, 'the portrait must be a PNG data URL'),
    backstory: backstoryField,
  })
  .strict();

const BodySchema = z
  .object({
    name: z.string().trim().min(1, 'give the avatar a name').max(60),
    recipe: z.unknown(),
    singerId: z.string().min(1).nullable(),
    portrait: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/u, 'the portrait must be a PNG data URL'),
    backstory: backstoryField,
  })
  .strict();

const DraftCommon = { name: z.string().trim().min(1, 'give the singer a name first').max(60), singerId: z.string().min(1).nullable() };
const DraftSchema = z.discriminatedUnion('style', [
  z.object({ style: z.literal('anime'), recipe: z.unknown(), ...DraftCommon }).strict(),
  z.object({ style: z.literal('realistic'), design: RealisticDesignSchema, ...DraftCommon }).strict(),
]);
const PolishSchema = z
  .object({
    name: z.string().trim().min(1, 'give the singer a name first').max(60),
    text: z.string().trim().min(1, 'write a backstory to polish first').max(BACKSTORY_MAX, `the backstory is at most ${BACKSTORY_MAX} characters`),
  })
  .strict();

/** An avatar's portrait's address, with its version (a changed avatar gets a new one). */
export const portraitUrl = (a: Pick<UserAvatar, 'id' | 'updatedAt'>): string => `/api/avatars/${a.id}/portrait?v=${encodeURIComponent(a.updatedAt)}`;

function avatarJson(a: UserAvatar) {
  const v = encodeURIComponent(a.updatedAt);
  return { ...a, portraitUrl: portraitUrl(a), ...(a.style === 'realistic' ? { vrmUrl: `/api/avatars/${a.id}/vrm?v=${v}` } : {}) };
}

export function createAvatarsRouter(deps: AvatarsRouterDeps): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date().toISOString());
  /** Each pack file's shrunk copy, by its path, change time and size. */
  const shrunkPackFiles = new Map<string, string>();

  const notSetUp = (res: Response) => {
    const missing = [!deps.packs && 'BRAIN_AVATAR_PACKS_DIR', !deps.avatars && 'BRAIN_SINGERS_DATA_DIR'].filter(Boolean).join(' and ');
    if (!missing) return false;
    res.status(503).json({ error: 'not_configured', message: `Avatars are not set up: ${missing} is not set.` });
    return true;
  };

  router.get('/api/avatar-packs', (_req, res) => {
    if (notSetUp(res)) return;
    res.json({ packs: deps.packs!.list().map((p) => ({ name: p.name, title: p.title, thumbnailUrl: `/api/avatar-packs/${p.name}/${p.thumbnail}`, manifest: p.raw })) });
  });

  router.get(/^\/api\/avatar-packs\/([a-z0-9_-]+)\/(.+)$/u, (req, res) => {
    if (notSetUp(res)) return;
    const params = req.params as unknown as Record<string, string>;
    // Express has already decoded the path.
    const file = deps.packs!.file(params[0]!, params[1]!);
    if (!file) return res.status(404).json({ error: 'not_found', message: `There is no file ${params[1]} in the avatar pack "${params[0]}".` });
    const stat = statSync(file);
    const shrinkable = SHRUNK_EXTENSIONS.includes(extname(file).toLowerCase()) && stat.size >= SMALL_PACK_FILE;
    if (shrinkable && !deps.browserFiles) {
      return res.status(503).json({ error: 'not_configured', message: 'Avatar pack files are not set up: BRAIN_TASK_FILES_DIR is not set (the shrunk copies are kept there).' });
    }
    res.setHeader('cache-control', 'private, max-age=86400');
    if (!shrinkable) return res.sendFile(file);
    // The shrunk copy, made the first time it is asked for; later the hash of an unchanged file is remembered.
    const key = `${file}\0${stat.mtimeMs}\0${stat.size}`;
    let copy = shrunkPackFiles.get(key);
    if (!copy) {
      copy = browserCopy(file, deps.browserFiles!.cacheDir, deps.browserFiles!.ffmpegBin, EMBEDDED_MAX);
      shrunkPackFiles.set(key, copy);
    }
    res.type(extname(file));
    return res.sendFile(copy);
  });

  router.get('/api/avatars', (req, res) => {
    if (notSetUp(res)) return;
    res.json({ avatars: deps.avatars!.list(ownerOf(req)).map(avatarJson) });
  });

  const save = (req: Request, res: Response, id?: string) => {
    if (notSetUp(res)) return;
    const owner = ownerOf(req);
    const body = BodySchema.safeParse(req.body);
    if (!body.success) {
      const i = body.error.issues[0]!;
      return res.status(400).json({ error: 'invalid_body', message: `${i.path.join('.') || 'body'}: ${i.message}` });
    }
    const { name, singerId, portrait, backstory } = body.data;
    // The video engine's schema (its own zod version).
    const parsedRecipe = AvatarRecipeSchema.safeParse(body.data.recipe);
    if (!parsedRecipe.success) {
      const i = parsedRecipe.error.issues[0]!;
      return res.status(400).json({ error: 'invalid_recipe', message: `recipe.${i.path.join('.')}: ${i.message}` });
    }
    const recipe = parsedRecipe.data;
    const pack = deps.packs!.get(recipe.pack);
    if (!pack) return res.status(400).json({ error: 'invalid_recipe', message: `There is no avatar pack "${recipe.pack}".` });
    try {
      checkRecipe(recipe, pack.manifest);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_recipe', message: (err as Error).message });
    }
    if (singerId !== null) {
      try {
        deps.checkSinger(owner, singerId);
      } catch (err) {
        return res.status(400).json({ error: 'unknown_singer', message: (err as Error).message });
      }
    }
    const png = Buffer.from(portrait.slice(portrait.indexOf(',') + 1), 'base64');
    if (png.length > MAX_PORTRAIT_BYTES) return res.status(400).json({ error: 'invalid_portrait', message: 'The portrait is larger than 2 MB.' });
    if (id && !deps.avatars!.get(owner, id)) return res.status(404).json({ error: 'not_found', message: `You have no avatar "${id}".` });
    let avatar: UserAvatar;
    try {
      if (id && deps.avatars!.get(owner, id)?.style !== 'anime') return res.status(400).json({ error: 'wrong_style', message: 'That avatar is realistic: change it in the realistic dressing room.' });
      avatar = deps.avatars!.save(owner, { style: 'anime', name, recipe, singerId, ...backstoryOf(backstory) }, png, now(), id);
    } catch (err) {
      if ((err as Error).message.startsWith('avatars: the portrait')) return res.status(400).json({ error: 'invalid_portrait', message: 'The portrait is not a PNG.' });
      throw err;
    }
    return res.status(id ? 200 : 201).json({ avatar: avatarJson(avatar) });
  };

  // ---- realistic avatars (admins only)
  const realisticReady = (req: Request, res: Response) => {
    if (!deps.isAdminRequest(req)) {
      res.status(403).json({ error: 'admin_only', message: 'Realistic avatars are limited to admins for now.' });
      return false;
    }
    if (notSetUp(res)) return false;
    if (!deps.realistic) {
      res.status(503).json({ error: 'not_configured', message: AVATAR_BUILD_NOT_SET_UP });
      return false;
    }
    return true;
  };
  const taskAnswer = (res: Response, err: unknown) => {
    if (err instanceof TaskError) return res.status(err.status).json({ error: err.code, message: err.message });
    throw err;
  };
  /** The built person of the owner's finished build task, or an answer saying why there is none. */
  const finishedBuild = (owner: string, taskId: string, res: Response): string | undefined => {
    const task = deps.realistic!.tasks.get(owner, taskId);
    if (!task || task.kind !== 'avatarBuild') {
      res.status(404).json({ error: 'not_found', message: `You have no avatar build "${taskId}".` });
      return undefined;
    }
    if (task.state !== 'done') {
      res.status(400).json({ error: 'build_not_done', message: `The build has not finished (it is ${task.state}).` });
      return undefined;
    }
    const file = builtVrm(deps.realistic!.buildsDir, taskId);
    if (!existsSync(file)) {
      res.status(410).json({ error: 'build_gone', message: 'The build is gone (builds are kept for a day): press Update again.' });
      return undefined;
    }
    return file;
  };

  router.get('/api/avatars/realistic/library', (req, res) => {
    if (!realisticReady(req, res)) return;
    res.json({ library: publicLibrary(deps.realistic!.library) });
  });

  router.post('/api/avatars/realistic/builds', (req, res) => {
    if (!realisticReady(req, res)) return;
    const design = (req.body as { design?: unknown } | undefined)?.design;
    try {
      const task = deps.realistic!.tasks.startAvatarBuild(ownerOf(req), design);
      return res.status(202).json({ task: taskJson(task, '') });
    } catch (err) {
      return taskAnswer(res, err);
    }
  });

  router.get('/api/avatars/realistic/builds/:taskId/vrm', (req, res) => {
    if (!realisticReady(req, res)) return;
    const file = finishedBuild(ownerOf(req), req.params.taskId, res);
    if (!file) return;
    res.setHeader('cache-control', 'private, max-age=3600');
    return res.sendFile(file);
  });

  const saveRealistic = (req: Request, res: Response, id?: string) => {
    if (!realisticReady(req, res)) return;
    const owner = ownerOf(req);
    const body = RealisticBodySchema.safeParse(req.body);
    if (!body.success) {
      const i = body.error.issues[0]!;
      return res.status(400).json({ error: 'invalid_body', message: `${i.path.join('.') || 'body'}: ${i.message}` });
    }
    const { name, singerId, buildTaskId, portrait, backstory } = body.data;
    if (id && deps.avatars!.get(owner, id)?.style !== 'realistic') return res.status(404).json({ error: 'not_found', message: `You have no realistic avatar "${id}".` });
    const file = finishedBuild(owner, buildTaskId, res);
    if (!file) return;
    if (singerId !== null) {
      try {
        deps.checkSinger(owner, singerId);
      } catch (err) {
        return res.status(400).json({ error: 'unknown_singer', message: (err as Error).message });
      }
    }
    const built = deps.realistic!.tasks.get(owner, buildTaskId)!;
    const design = (built.options as { design: RealisticDesign }).design;
    const credits = (built.result as AvatarBuildResult).credits.filter((c) => c.licence === 'CC-BY');
    const png = Buffer.from(portrait.slice(portrait.indexOf(',') + 1), 'base64');
    if (png.length > MAX_PORTRAIT_BYTES) return res.status(400).json({ error: 'invalid_portrait', message: 'The portrait is larger than 2 MB.' });
    let avatar: UserAvatar;
    try {
      avatar = deps.avatars!.saveRealistic(owner, { name, design, credits, singerId, ...backstoryOf(backstory) }, file, png, now(), id);
    } catch (err) {
      if ((err as Error).message.startsWith('avatars: the portrait')) return res.status(400).json({ error: 'invalid_portrait', message: 'The portrait is not a PNG.' });
      throw err;
    }
    return res.status(id ? 200 : 201).json({ avatar: avatarJson(avatar) });
  };
  router.post('/api/avatars/realistic', (req, res) => saveRealistic(req, res));
  router.put('/api/avatars/realistic/:id', (req, res) => saveRealistic(req, res, String(req.params.id)));

  router.get('/api/avatars/:id/vrm', (req, res) => {
    if (notSetUp(res)) return;
    const owner = ownerOf(req);
    const a = /^a-[0-9a-f]{12}$/u.test(req.params.id) ? deps.avatars!.get(owner, req.params.id) : undefined;
    if (!a || a.style !== 'realistic') return res.status(404).json({ error: 'not_found', message: `You have no realistic avatar "${req.params.id}".` });
    res.setHeader('cache-control', 'private, max-age=86400');
    return res.sendFile(deps.avatars!.vrmPath(owner, a.id));
  });

  // ---- backstories: drafted from what the designer shows, or the user's text polished
  const chatReady = (res: Response): ChatModel | undefined => {
    if (!deps.chat) res.status(503).json({ error: 'not_configured', message: 'Writing backstories is not set up: ASSISTANT_LLM_URL is not set.' });
    return deps.chat;
  };
  const badBody = (res: Response, issues: readonly { path: PropertyKey[]; message: string }[]) => {
    const i = issues[0]!;
    return res.status(400).json({ error: 'invalid_body', message: `${i.path.map(String).join('.') || 'body'}: ${i.message}` });
  };
  const modelFailed = (res: Response, err: unknown) => res.status(502).json({ error: 'model_failed', message: `The backstory could not be written: ${(err as Error).message}` });

  router.post('/api/avatars/backstory/draft', async (req, res) => {
    if (notSetUp(res)) return;
    const chat = chatReady(res);
    if (!chat) return;
    const body = DraftSchema.safeParse(req.body);
    if (!body.success) return badBody(res, body.error.issues);
    const owner = ownerOf(req);
    let look: string;
    if (body.data.style === 'anime') {
      const parsedRecipe = AvatarRecipeSchema.safeParse(body.data.recipe);
      if (!parsedRecipe.success) {
        const i = parsedRecipe.error.issues[0]!;
        return res.status(400).json({ error: 'invalid_recipe', message: `recipe.${i.path.join('.')}: ${i.message}` });
      }
      const recipe: AvatarRecipe = parsedRecipe.data;
      const pack = deps.packs!.get(recipe.pack);
      if (!pack) return res.status(400).json({ error: 'invalid_recipe', message: `There is no avatar pack "${recipe.pack}".` });
      try {
        checkRecipe(recipe, pack.manifest);
      } catch (err) {
        return res.status(400).json({ error: 'invalid_recipe', message: (err as Error).message });
      }
      look = animeLook(recipe, pack.title, pack.manifest);
    } else {
      if (!realisticReady(req, res)) return;
      try {
        checkDesign(body.data.design, deps.realistic!.library);
      } catch (err) {
        return res.status(400).json({ error: 'invalid_design', message: (err as Error).message });
      }
      look = realisticLook(body.data.design, deps.realistic!.library);
    }
    let voice: { name: string; description: string | null } | null = null;
    if (body.data.singerId !== null) {
      try {
        voice = deps.findVoice(owner, body.data.singerId);
      } catch (err) {
        return res.status(400).json({ error: 'unknown_singer', message: (err as Error).message });
      }
    }
    try {
      return res.json({ backstory: await draftBackstory(chat, { name: body.data.name, voice, look }) });
    } catch (err) {
      return modelFailed(res, err);
    }
  });

  router.post('/api/avatars/backstory/polish', async (req, res) => {
    if (notSetUp(res)) return;
    const chat = chatReady(res);
    if (!chat) return;
    const body = PolishSchema.safeParse(req.body);
    if (!body.success) return badBody(res, body.error.issues);
    try {
      return res.json({ backstory: await polishBackstory(chat, body.data.name, body.data.text) });
    } catch (err) {
      return modelFailed(res, err);
    }
  });

  // Bodies are parsed by the app's JSON parser (bootstrap.ts, 16 MB).
  router.post('/api/avatars', (req, res) => save(req, res));
  router.put('/api/avatars/:id', (req, res) => save(req, res, String(req.params.id)));

  router.delete('/api/avatars/:id', (req, res) => {
    if (notSetUp(res)) return;
    if (!/^a-[0-9a-f]{12}$/u.test(req.params.id) || !deps.avatars!.remove(ownerOf(req), req.params.id)) {
      return res.status(404).json({ error: 'not_found', message: `You have no avatar "${req.params.id}".` });
    }
    return res.json({ deleted: req.params.id });
  });

  router.get('/api/avatars/:id/portrait', (req, res) => {
    if (notSetUp(res)) return;
    const owner = ownerOf(req);
    if (!/^a-[0-9a-f]{12}$/u.test(req.params.id) || !deps.avatars!.get(owner, req.params.id)) {
      return res.status(404).json({ error: 'not_found', message: `You have no avatar "${req.params.id}".` });
    }
    res.setHeader('cache-control', 'private, max-age=86400');
    return res.sendFile(deps.avatars!.portraitPath(owner, req.params.id));
  });

  return router;
}
