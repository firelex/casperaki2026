// Vertical-slice songs router.
//
// Endpoints lifted directly off @casperaki/arrangement.orchestrate; no model
// calls in generation, no engine calls, no sample-library downloads. The
// `params` payload validates with Zod before the orchestrator sees it,
// and the storage layer holds the same canonical bytes the replay
// endpoint hashes against — see `apps/brain/src/store.ts`.

import { SingError, sungNotesOf } from '../sing/plan.js';
import { createHash, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { emptySong, freshGenerateParams, generatorParams, metresOfGenre, orchestrate, storedMetreOf, VOCAL_MELODY_PARAM, type FreshChoice, type GenerateParams } from '@casperaki/arrangement';
import { songLaneNames } from '../songLanes.js';
import { checkRequestMetre, RequestTimeSignatureSchema } from '../songMetre.js';
import { applyMixOverrides, canonicalStringifySong, FOUR_FOUR, formatGenreTempoRange, genreLabel, GenreSchema, isBpmInGenreTempoRange, isEmptyMixOverrides, MixOverridesSchema, type LaneMixOverride, parseSong, SongGenreSchema, startingMix, TIME_SIGNATURES, withVocalTrackLanes, type TimeSignature } from '@casperaki/song-schema';
import type { Song } from '@casperaki/song-schema';

import type { RenderService, RenderStatus } from '../render/renderService.js';
import { songMixConfig } from '../render/songVersion.js';
import type { ProjectRow, SongsStore } from '../store.js';
import type { ArtworkTasks } from '../artwork/tasks.js';
import { readRenderPeaks } from './renders.js';

// `genre` is validated against the canonical brain vocabulary (8 styles,
// see GenreSchema). Legacy strings — notably the Phase-3-slice placeholder
// `'pop'` — are rejected at this boundary. There is NO compatibility alias:
// callers must send a canonical style key. See docs/53o-step4-per-style-
// structures.md for the rationale.
const GenerateBodySchema = z
  .object({
    genre: SongGenreSchema,
    key: z.string().min(1),
    bpm: z.number().int().positive(),
    seed: z.union([z.string().min(1), z.number().int()]),
    params: z.record(z.string(), z.unknown()).optional(),
    // The song's metre, one of the genre's (metresOfGenre). Absent: the genre's recipe draws it (common time for a genre
    // without metres). Common time named is common time with nothing drawn.
    timeSignature: RequestTimeSignatureSchema,
  })
  .strict()
  .superRefine((body, ctx) => {
    checkRequestMetre(body.genre, body.timeSignature, ctx);
    if (isBpmInGenreTempoRange(body.genre, body.bpm)) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['bpm'],
      message: `bpm must be in the ${genreLabel(body.genre)} tempo range (${formatGenreTempoRange(body.genre)})`,
    });
  });

// Display titles. Optional at generate time; the brain names untitled songs
// after their style and key.
const TitleSchema = z.string().trim().min(1).max(120);

const EmptyBodySchema = z
  // Any style in any of the three metres (an empty song generates nothing); absent is common time.
  .object({ genre: SongGenreSchema, key: z.string().min(1), bpm: z.number().int().min(40).max(240), title: TitleSchema.optional(), timeSignature: z.enum(TIME_SIGNATURES).optional() })
  .strict();


/** Whether two lane changes hold the same values, whatever the order of their fields (a lane change is flat). */
function sameLaneChange(a: LaneMixOverride | undefined, b: LaneMixOverride | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const canonical = (o: LaneMixOverride) => JSON.stringify(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return canonical(a) === canonical(b);
}

const MixBodySchema = z.object({ mixOverrides: MixOverridesSchema.nullable() }).strict();

const BackBodySchema = z.object({ songId: z.string().regex(/^[0-9a-f]{16}$/u) }).strict();

const SaveBodySchema = z
  .object({
    song: z.unknown(),
    title: TitleSchema.optional(),
  })
  .strict();

const RenameBodySchema = z.object({ title: TitleSchema }).strict();

export interface SongsRouterDeps {
  readonly store: SongsStore;
  /** Per-song render jobs. Absent when the sample library is not configured;
   *  render endpoints then answer 503 render_not_configured. */
  readonly renders?: RenderService;
  /** The standard mix config (mix-config.json text), to check and apply Pro-mode
   *  mixes. Absent without in-browser playback; saving a mix then answers 503. */
  readonly mixConfig?: () => string;
  /** Hook for tests to inject a deterministic timestamp. */
  readonly now?: () => string;
  /** Told about every newly generated song that got the placeholder title
   *  (no title given); the brain names it afterwards, outside this router. */
  readonly onPlaceholderTitle?: (song: { ownerId: string; songId: string; song: Song; placeholderTitle: string }) => Promise<void> | void;
  /** Draws new songs' artwork in the background, after their title. Absent: songs get no artwork. */
  readonly artwork?: ArtworkTasks;
}

/** The id that owns projects. Every /api route sits behind the session gate
 *  when auth is configured; without auth (dev mode) everything belongs to
 *  one local owner. */
export const DEV_OWNER_ID = 'local-dev';
export function ownerOf(req: Request): string {
  return req.user?.id ?? DEV_OWNER_ID;
}

export interface GeneratedProject {
  readonly id: string;
  readonly song: Song;
  readonly hash: string;
}

/**
 * Generate a song and keep it as one of the owner's projects (POST /api/songs/generate; hum to song uses it too).
 * Its words are the lyric phrase bank's (or those recorded in the generator params).
 * Untitled songs get the style-and-key placeholder and are named afterwards. Generator errors are thrown.
 */
export async function generateProject(
  deps: { readonly store: SongsStore; readonly clock: () => string; readonly onPlaceholderTitle?: SongsRouterDeps['onPlaceholderTitle']; readonly artwork?: ArtworkTasks },
  owner: string,
  params: FreshChoice,
  title: string | undefined,
  /** The song to save (an empty song); generated from `params` when not given. */
  made?: Song,
): Promise<GeneratedProject> {
  const { store, clock, onPlaceholderTitle, artwork } = deps;
  // A fresh song of a genre with its own base recipe (EDM) is marked as made under it (freshGenerateParams).
  const song = made ?? orchestrate(freshGenerateParams(params));
  const canonical = canonicalStringifySong(song, 2);
  const hash = hashCanonical(canonical);
  const id = hash.slice(0, 16);
  const at = clock();
  store.put({ id, song, canonical, hash, createdAt: at });
  const existing = store.getProject(owner, id);
  // Named after the song's own genre, the one users see and Write lyrics checks against (a Bright Pop request may
  // draw Casperaki Pop: named after the request, the lyric writer took "Bright pop in C" for a real title).
  const own = generatorParams(song);
  const placeholder = title === undefined && !existing ? defaultTitle(own.genre, own.key) : undefined;
  store.upsertProject({
    ownerId: owner,
    songId: id,
    title: title ?? existing?.title ?? placeholder!,
    createdAt: existing?.createdAt ?? at,
    updatedAt: at,
  });
  // A new song starts with its genre's mix on the tracks it has (Casperaki Pop: harder drums; the EDM family: its
  // build rolls 4 dB up).
  const mix = existing ? undefined : startingMix(params.genre, songLaneNames(song));
  if (mix) store.setProjectMix({ ownerId: owner, songId: id, mixOverrides: mix, updatedAt: at });
  const naming = placeholder !== undefined ? onPlaceholderTitle?.({ ownerId: owner, songId: id, song, placeholderTitle: placeholder }) : undefined;
  // The artwork is drawn for the song's title, so it starts once naming is over.
  artwork?.start(owner, id, naming ?? Promise.resolve());
  return { id, song, hash };
}

export function createSongsRouter({ store, renders, mixConfig, now, onPlaceholderTitle, artwork }: SongsRouterDeps): Router {
  const router = Router();
  const clock = now ?? (() => new Date().toISOString());

  // The genres a song can be made in, with their labels and the metres their songs can be in (the New song dialog's
  // metre choice; a genre without metres in its recipe lists common time alone).
  router.get('/api/genres', (_req, res) => {
    res.json({ genres: SongGenreSchema.options.map((genre) => ({ genre, label: genreLabel(genre), metres: metresOfGenre(genre) })) });
  });

  router.get('/api/songs', (req, res) => {
    const owner = ownerOf(req);
    const projects = store.listProjects(owner).map((p) => projectJson(p, renders));
    res.json({ projects });
  });

  router.post('/api/songs/generate', async (req, res) => {
    // `title` is project metadata, not a generator input: split it off
    // before the strict generator-params schema sees the body.
    // `melody` (New song's "Casperaki (backing track and melody)", 2026-12-19): the vocal tracks show the melody at
    // once; absent or false, they start empty as before.
    const { title: rawTitle, melody: rawMelody, ...generatorBody } = (req.body ?? {}) as Record<string, unknown>;
    const title = TitleSchema.optional().safeParse(rawTitle);
    const melody = z.boolean().optional().safeParse(rawMelody);
    const parsed = GenerateBodySchema.safeParse(generatorBody);
    if (!title.success || !parsed.success || !melody.success) {
      const issues = [
        ...(title.success ? [] : title.error.issues.map((i) => ({ path: 'title', message: i.message }))),
        ...(melody.success ? [] : melody.error.issues.map((i) => ({ path: 'melody', message: i.message }))),
        ...(parsed.success ? [] : parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))),
      ];
      return res.status(400).json({ error: 'invalid_body', issues });
    }
    let made: GeneratedProject;
    try {
      // A new song's vocal tracks start empty unless asked for the melody: Write melody on the Vocal track shows it
      // (docs/superpowers/specs/2026-11-25-vocal-tasks-design.md).
      const params = melody.data === true ? parsed.data : { ...parsed.data, params: { ...(parsed.data.params ?? {}), [VOCAL_MELODY_PARAM]: false } };
      made = await generateProject({ store, clock, onPlaceholderTitle, ...(artwork ? { artwork } : {}) }, ownerOf(req), params, title.data);
    } catch (err) {
      return generateError(res, err);
    }
    const { id, song, hash } = made;
    const owner = ownerOf(req);
    return res.status(201).json({ id, song, hash, project: projectJson(store.getProject(owner, id)!, renders) });
  });

  // An empty song (no generated tracks, for uploading and recording your own): its style, key and tempo (40-240 bpm,
  // any style). A new one each time (a fresh seed), saved as a project like a generated song.
  router.post('/api/songs/empty', async (req, res) => {
    const parsed = EmptyBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'invalid_body', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    const { title, timeSignature, ...o } = parsed.data;
    const seed = randomUUID();
    // The request boundary is a reader like the song file: a request without a metre is common time, the documented request contract.
    const metre: TimeSignature = timeSignature === undefined ? FOUR_FOUR : timeSignature;
    let made: GeneratedProject;
    try {
      made = await generateProject({ store, clock, onPlaceholderTitle, ...(artwork ? { artwork } : {}) }, ownerOf(req), { ...o, seed }, title, emptySong({ ...o, seed, timeSignature: metre }));
    } catch (err) {
      return generateError(res, err);
    }
    const { id, song, hash } = made;
    return res.status(201).json({ id, song, hash, project: projectJson(store.getProject(ownerOf(req), id)!, renders) });
  });

  // The song at its address (owner 2026-12-11): a project id, or a version id the project is or was on (an old
  // address), gives the project's current version.
  router.get('/api/projects/:key', (req, res) => {
    const project = store.findProject(ownerOf(req), req.params.key);
    const stored = project ? store.get(project.songId) : undefined;
    if (!project || !stored) return res.status(404).json({ error: 'not_found', id: req.params.key });
    return res.json({ id: stored.id, song: stored.song, hash: stored.hash, project: projectJson(project, renders) });
  });

  // The project's kept versions, newest first (the History tab).
  router.get('/api/projects/:key/versions', (req, res) => {
    const project = store.findProject(ownerOf(req), req.params.key);
    if (!project) return res.status(404).json({ error: 'not_found', id: req.params.key });
    return res.json({ current: project.songId, versions: store.listVersions(project.id) });
  });

  // Back to a kept version: it becomes the newest version (so going back is itself in the history).
  router.post('/api/projects/:key/back', (req, res) => {
    const body = BackBodySchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message ?? 'invalid body' });
    const owner = ownerOf(req);
    const project = store.findProject(owner, req.params.key);
    if (!project) return res.status(404).json({ error: 'not_found', id: req.params.key });
    const version = store.listVersions(project.id).find((v) => v.songId === body.data.songId);
    if (!version) return res.status(404).json({ error: 'no_version', message: 'The song does not keep that version.' });
    if (version.songId === project.songId) return res.status(409).json({ error: 'current', message: 'The song is on that version already.' });
    store.moveProject({ ownerId: owner, fromSongId: project.songId, toSongId: version.songId, updatedAt: clock(), label: `back:${version.at}` });
    const stored = store.get(version.songId)!;
    return res.json({ id: stored.id, song: stored.song, hash: stored.hash, project: projectJson(store.getProject(owner, version.songId)!, renders) });
  });

  router.get('/api/songs/:id', (req, res) => {
    const project = store.getProject(ownerOf(req), req.params.id);
    const stored = project ? store.get(req.params.id) : undefined;
    if (!project || !stored) return res.status(404).json({ error: 'not_found', id: req.params.id });
    return res.json({ id: stored.id, song: stored.song, hash: stored.hash, project: projectJson(project, renders) });
  });

  // Save an edited song. Songs are content-addressed, so the edit gets a new
  // id; the project moves to it (keeping its title and created date) and the
  // response carries the new id for the editor to navigate to.
  router.put('/api/songs/:id', (req, res) => {
    const owner = ownerOf(req);
    if (!store.getProject(owner, req.params.id)) {
      // A version the song was on: it has been changed since, elsewhere (another page, or by hand). The save is refused
      // so as not to undo that change; the page reloads the song.
      const moved = store.findProject(owner, req.params.id);
      if (moved) return res.status(409).json({ error: 'song_changed', message: 'This song was changed elsewhere since this page opened it (another tab, or by hand). Reload the page to open it as it is now; edits made here since then are not saved.' });
      return res.status(404).json({ error: 'not_found', id: req.params.id });
    }
    const body = SaveBodySchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        error: 'invalid_body',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    let song;
    let laneNames;
    try {
      song = parseSong(body.data.song);
      // Worked out before anything is stored: a song whose lanes cannot be told (an unknown genre) is refused whole.
      laneNames = songLaneNames(song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    }
    const canonical = canonicalStringifySong(song, 2);
    const hash = hashCanonical(canonical);
    const id = hash.slice(0, 16);
    const at = clock();
    store.put({ id, song, canonical, hash, createdAt: at });
    store.moveProject({ ownerId: owner, fromSongId: req.params.id, toSongId: id, updatedAt: at });
    // The Pro-mode mix moves with the project, and a save never removes a change from it (owner's ruling 2026-11-29:
    // the editor saves every edit by itself, so a track removed a moment ago must get its mix back with an undo). A
    // change for a lane the song does not have now simply does not apply (pruneMixOverrides; the engine has no such
    // lane). A vocal track's change follows its takes onto the wet lanes they play on now (a genre or section change
    // can move a take between the wet and a lifted wet lane): its resolution over the lanes the song has is added.
    const moved = store.getProject(owner, id)!;
    if (moved.mixOverrides) {
      const own = moved.mixOverrides.lanes;
      const has = new Set(laneNames);
      const added = Object.entries(withVocalTrackLanes(own, song)).filter(([lane]) => !(lane in own) && has.has(lane));
      if (added.length) {
        store.setProjectMix({ ownerId: owner, songId: id, mixOverrides: { ...moved.mixOverrides, lanes: { ...own, ...Object.fromEntries(added) } }, updatedAt: moved.mixUpdatedAt ?? at });
      }
    }
    if (body.data.title) store.renameProject({ ownerId: owner, songId: id, title: body.data.title, updatedAt: at });
    return res.json({ id, song, hash, project: projectJson(store.getProject(owner, id)!, renders) });
  });

  router.patch('/api/songs/:id', (req, res) => {
    const body = RenameBodySchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        error: 'invalid_body',
        issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const owner = ownerOf(req);
    const ok = store.renameProject({ ownerId: owner, songId: req.params.id, title: body.data.title, updatedAt: clock() });
    if (!ok) return res.status(404).json({ error: 'not_found', id: req.params.id });
    return res.json({ project: projectJson(store.getProject(owner, req.params.id)!, renders) });
  });

  // The song's artwork (a PNG), once drawn.
  // The lead's notes in a section as the singer gets them (the Studio's As sung view; sing/plan.ts sungNotesOf).
  router.get('/api/songs/:id/sections/:section/as-sung', (req, res) => {
    const project = store.getProject(ownerOf(req), req.params.id);
    const stored = project ? store.get(req.params.id) : undefined;
    if (!project || !stored) return res.status(404).json({ error: 'not_found', id: req.params.id });
    if (!stored.song.arrangement[req.params.section]) return res.status(404).json({ error: `The song has no section ${req.params.section}` });
    try {
      return res.json(sungNotesOf(stored.song, req.params.section));
    } catch (err) {
      if (err instanceof SingError) return res.status(409).json({ error: err.message });
      throw err;
    }
  });

  router.get('/api/songs/:id/artwork', (req, res) => {
    const project = store.getProject(ownerOf(req), req.params.id);
    if (!project) return res.status(404).json({ error: 'not_found', id: req.params.id });
    if (project.artwork?.state !== 'done' || !artwork) return res.status(404).json({ error: 'no_artwork', message: 'This song has no artwork (yet).' });
    res.setHeader('cache-control', 'private, max-age=31536000, immutable');
    return res.sendFile(artwork.fileOf(project.artwork.file));
  });

  router.delete('/api/songs/:id', (req, res) => {
    const gone = store.getProject(ownerOf(req), req.params.id);
    const ok = store.deleteProject(ownerOf(req), req.params.id);
    if (ok && gone?.artwork?.state === 'done') artwork?.removeFile(gone.artwork.file);
    if (!ok) return res.status(404).json({ error: 'not_found', id: req.params.id });
    return res.status(204).end();
  });

  router.post('/api/songs/:id/replay', (req, res) => {
    const stored = store.getProject(ownerOf(req), req.params.id) ? store.get(req.params.id) : undefined;
    if (!stored) return res.status(404).json({ error: 'not_found', id: req.params.id });
    const params = paramsFromStored(stored.song);
    if (!params) {
      return res.status(409).json({
        error: 'replay_missing_params',
        message: 'stored song has no generator block — cannot replay',
        id: req.params.id,
      });
    }
    let replaySong;
    try {
      replaySong = orchestrate(params);
    } catch (err) {
      return generateError(res, err);
    }
    const replayCanonical = canonicalStringifySong(replaySong, 2);
    const replayHash = hashCanonical(replayCanonical);
    return res.json({
      id: stored.id,
      ok: replayHash === stored.hash,
      hash: stored.hash,
      replayHash,
    });
  });

  // --- Rendering ---------------------------------------------------------

  // Pro mode: save the owner's mix changes for this song (null or an empty mix = the standard mix).
  router.put('/api/songs/:id/mix', (req, res) => {
    const owner = ownerOf(req);
    const project = store.getProject(owner, req.params.id);
    const stored = project ? store.get(req.params.id) : undefined;
    if (!project || !stored) return res.status(404).json({ error: 'not_found', id: req.params.id });
    const body = MixBodySchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({ error: 'invalid_body', issues: body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    const mix = body.data.mixOverrides;
    if (mix && !isEmptyMixOverrides(mix)) {
      if (!mixConfig) return res.status(503).json({ error: 'mix_not_configured', message: 'The brain has no mix config (CASPERAKI_MIX_CONFIG).' });
      // A new change needs a lane the song has; one the project already holds as it is (for a track an edit removed:
      // kept, not applying, so an undo brings it back) comes along unchanged with the rest of the mix.
      const lanes = new Set(songLaneNames(stored.song));
      const held = project.mixOverrides?.lanes ?? {};
      const unknown = Object.keys(mix.lanes).filter((l) => !lanes.has(l) && !sameLaneChange(held[l], mix.lanes[l]));
      if (unknown.length) return res.status(400).json({ error: 'unknown_lanes', message: `This song has no track ${unknown.map((l) => `"${l}"`).join(', ')}.` });
      try {
        applyMixOverrides(mixConfig(), mix, stored.song);
      } catch (err) {
        return res.status(400).json({ error: 'invalid_mix', message: err instanceof Error ? err.message : String(err) });
      }
    }
    store.setProjectMix({ ownerId: owner, songId: req.params.id, mixOverrides: mix && !isEmptyMixOverrides(mix) ? mix : null, updatedAt: clock() });
    return res.json({ project: projectJson(store.getProject(owner, req.params.id)!, renders) });
  });

  router.post('/api/songs/:id/render', (req, res) => {
    if (!renders) return renderNotConfigured(res);
    const stored = store.getProject(ownerOf(req), req.params.id) ? store.get(req.params.id) : undefined;
    if (!stored) return res.status(404).json({ error: 'not_found', id: req.params.id });
    const project = store.getProject(ownerOf(req), req.params.id)!;
    let songMix: string | undefined;
    try {
      songMix = songMixConfig(project, stored.song, mixConfig);
    } catch (err) {
      return res.status(503).json({ error: 'mix_not_configured', message: err instanceof Error ? err.message : String(err) });
    }
    try {
      renders.enqueue(stored.id, stored.canonical, songMix);
    } catch (err) {
      return res.status(409).json({ error: 'render_busy', message: err instanceof Error ? err.message : String(err) });
    }
    return res.status(202).json(renderJson(stored.id, renders));
  });

  // The status answers on every brain (the editor asks it of each song it opens): "unavailable" where renders are off.
  router.get('/api/songs/:id/render', (req, res) => {
    if (!store.getProject(ownerOf(req), req.params.id)) return res.status(404).json({ error: 'not_found', id: req.params.id });
    return res.json(renderJson(req.params.id, renders));
  });

  // render.{wav,mp3} = mastered; render-unmastered.{wav,mp3} = the raw mix.
  for (const version of ['mastered', 'unmastered'] as const)
  for (const format of ['wav', 'mp3'] as const) {
    const route = version === 'mastered' ? `render.${format}` : `render-unmastered.${format}`;
    router.get(`/api/songs/:id/${route}`, (req, res) => {
      if (!renders) return renderNotConfigured(res);
      const project = store.getProject(ownerOf(req), req.params.id);
      if (!project) return res.status(404).json({ error: 'not_found', id: req.params.id });
      if (renders.status(req.params.id)?.state !== 'done') {
        return res.status(404).json({ error: 'not_rendered', id: req.params.id });
      }
      if (version === 'unmastered' && !renders.hasVersion(req.params.id, 'unmastered')) {
        return res.status(404).json({ error: 'no_unmastered_render', id: req.params.id });
      }
      const file = format === 'wav' ? renders.wavPath(req.params.id, version) : renders.mp3Path(req.params.id, version);
      if (req.query.download === '1') {
        const suffix = version === 'unmastered' ? ' (unmastered)' : '';
        res.attachment(`${safeFileName(project.title)}${suffix}.${format}`);
      }
      res.setHeader('cache-control', 'private, max-age=31536000, immutable');
      return res.sendFile(file);
    });
  }

  router.get('/api/songs/:id/render/peaks', async (req, res) => {
    if (!renders) return renderNotConfigured(res);
    if (!store.getProject(ownerOf(req), req.params.id)) return res.status(404).json({ error: 'not_found', id: req.params.id });
    if (renders.status(req.params.id)?.state !== 'done') {
      return res.status(404).json({ error: 'not_rendered', id: req.params.id });
    }
    const bins = Math.min(4096, Math.max(16, Number(req.query.bins) || 512));
    return res.json(await readRenderPeaks(renders.wavPath(req.params.id), bins));
  });

  return router;
}

/** The placeholder title a new song has until it is named ("Bright Pop in C"). */
export function defaultTitle(genre: string, key: string): string {
  // The genre as users see it ("Dance in C", "Casperaki Pop in A").
  return `${genreLabel(genre)} in ${key}`;
}

function safeFileName(title: string): string {
  return title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'casperaki-song';
}

function renderNotConfigured(res: Response): Response {
  return res.status(503).json({
    error: 'render_not_configured',
    message: 'Server-side rendering is off: CASPERAKI_SAMPLE_LIBRARY_ROOT is not set on the brain.',
  });
}

export interface RenderJson {
  /** unavailable: this brain makes no server renders (no sample library); `message` says why. */
  readonly state: 'none' | 'unavailable' | RenderStatus['state'];
  readonly message?: string;
  readonly step?: RenderStatus['step'];
  readonly queuePosition?: number;
  readonly error?: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly mp3Url?: string;
  readonly wavUrl?: string;
  readonly unmasteredMp3Url?: string;
  readonly unmasteredWavUrl?: string;
}

/** What a song's render status says on a brain that makes no server renders (the Mac's, playing from datigator). */
const RENDERS_OFF = 'Exports (WAV and MP3) are made on the server, and this one has no sample library (CASPERAKI_SAMPLE_LIBRARY_ROOT is not set).';

function renderJson(songId: string, renders: RenderService | undefined): RenderJson {
  if (!renders) return { state: 'unavailable', message: RENDERS_OFF };
  const st = renders.status(songId);
  if (!st) return { state: 'none' };
  const base = `/api/songs/${songId}/render`;
  return {
    state: st.state,
    ...(st.step && st.state === 'running' ? { step: st.step } : {}),
    ...(st.state === 'queued' ? { queuePosition: renders.queuePosition(songId) } : {}),
    ...(st.error ? { error: st.error } : {}),
    ...(st.startedAt ? { startedAt: st.startedAt } : {}),
    ...(st.finishedAt ? { finishedAt: st.finishedAt } : {}),
    ...(st.state === 'done' ? { mp3Url: `${base}.mp3`, wavUrl: `${base}.wav` } : {}),
    ...(st.state === 'done' && renders.hasVersion(songId, 'unmastered')
      ? { unmasteredMp3Url: `${base}-unmastered.mp3`, unmasteredWavUrl: `${base}-unmastered.wav` }
      : {}),
  };
}

/** The project of `songId` as the API answers it (for routes outside this router that save songs, e.g. music programs). */
export function projectJsonOf(store: SongsStore, owner: string, songId: string, renders: RenderService | undefined) {
  const p = store.getProject(owner, songId);
  if (!p) throw new Error(`no project of ${owner} is on song ${songId}`);
  return projectJson(p, renders);
}

function projectJson(p: ProjectRow, renders: RenderService | undefined) {
  return {
    id: p.songId,
    projectId: p.id,
    title: p.title,
    genre: p.genre,
    key: p.key,
    bpm: p.bpm,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    sections: p.sections,
    mixOverrides: p.mixOverrides,
    mixUpdatedAt: p.mixUpdatedAt,
    lyricsAbout: p.lyricsAbout,
    // The metre as the song file has it: written for three-four and six-eight only, so a common-time project is as it was.
    ...(p.timeSignature === FOUR_FOUR ? {} : { timeSignature: p.timeSignature }),
    artwork:
      p.artwork === null
        ? null
        : p.artwork.state === 'done'
          ? { state: 'done', url: `/api/songs/${p.songId}/artwork?v=${p.artwork.task}` }
          : p.artwork.state === 'failed'
            ? { state: 'failed', message: p.artwork.message }
            : { state: 'drawing' },
    render: renderJson(p.songId, renders),
  };
}

export function paramsFromStored(song: unknown): GenerateParams | undefined {
  const generator = (song as { generator?: { seed?: unknown; params?: unknown } }).generator;
  if (!generator || !generator.params) return undefined;
  const block = generator.params as Record<string, unknown>;
  if (typeof block.genre !== 'string' || typeof block.key !== 'string' || typeof block.bpm !== 'number')
    return undefined;
  const seedRaw = generator.seed;
  // Replay must not silently substitute an empty seed — return undefined
  // so the route surfaces the documented 409 `replay_missing_params`.
  if (typeof seedRaw !== 'string' && typeof seedRaw !== 'number') return undefined;
  return {
    genre: block.genre,
    key: block.key,
    bpm: block.bpm,
    seed: seedRaw,
    ...(storedMetreOf(block) !== undefined ? { timeSignature: storedMetreOf(block)! } : {}),
    ...(typeof block.params === 'object' && block.params !== null
      ? { params: block.params as Record<string, unknown> }
      : {}),
  };
}

export function hashCanonical(canonical: string): string {
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function generateError(res: Response, err: unknown): Response {
  const message = err instanceof Error ? err.message : String(err);
  // Generator-level rejections (unsupported genre, missing precedent
  // entry, chord-vocab miss) surface here; treat them as 400s (bad input)
  // rather than 500s. The Zod body schema already catches non-canonical
  // genres at the API boundary — these messages cover the secondary
  // gates inside the chord / selection / vocals generators.
  if (/unsupported genre|melody style|only "brightPop"|unknown roman numeral|cannot parse|makes [^ ]+(?:, [^ ]+)* songs only/iu.test(message)) {
    return res.status(400).json({ error: 'orchestrate_failed', message });
  }
  return res.status(500).json({ error: 'orchestrate_failed', message });
}

// Exposed for tests that want to introspect parsed bodies without
// duplicating the schema.
export { GenerateBodySchema };
