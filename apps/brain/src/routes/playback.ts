// In-browser playback endpoints (docs/60). The browser's WASM engine plays the
// song in real time; these hand it the lowered song and the sample slices.
//
//   GET  /api/songs/:id/playback          a saved song the caller owns
//   POST /api/playback  { song, dry? }    any song (e.g. the editor's unsaved edits)
//     -> { songId, song, insts[], samples[{key, kind, url, index?, count?}], stubs[], dryVocals, vocalSwitches }
//   (GET ...?dry=1 or dry: true: the vocals with no effects, the Dry switch; listening only)
//   GET  /api/playback/samples/:id.ogg    one sample slice (immutable)
//   GET  /api/playback/stubs/:name        the engine's five fallback samples
//
// Playback from another brain (render/remotePlayback.ts): with BRAIN_PLAYBACK_FROM set this brain has no sample
// library and forwards these routes to that brain; with BRAIN_PLAYBACK_KEY alone it answers other brains that send
// the key on POST /api/playback, samples and stubs, without a sign-in (createPlaybackServiceRouter).

import { createHash } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';

import { applyMixOverrides, canonicalStringifySong, dryVocals, MixOverridesSchema, parseSong, vocalSwitchesAvailable, type MixOverrides, type Song } from '@casperaki/song-schema';

import { wordlessMelodyAsPiano } from '@casperaki/arrangement';

import { masteringReferenceData } from '../render/playbackService.js';
import { STUB_SAMPLES, type PlaybackService } from '../render/playbackService.js';
import { playbackKeyMatches, type RemotePlayback } from '../render/remotePlayback.js';
import { songVersionKey } from '../render/songVersion.js';
import type { SongsStore } from '../store.js';

export interface PlaybackRouterDeps {
  readonly store: SongsStore;
  readonly playback: PlaybackService | undefined;
  /** BRAIN_PLAYBACK_FROM: forward playback to that brain (never together with `playback`). */
  readonly remote?: RemotePlayback;
  /** The caller's owner id (signed-in user, or the dev owner with auth off). */
  readonly ownerOf: (req: Request) => string;
}

// mixOverrides: the editor's Pro-mode mix for a song not saved yet (a saved song's comes from its project).
const PlayBodySchema = z.object({ song: z.unknown(), mixOverrides: MixOverridesSchema.optional(), dry: z.boolean().optional() }).strict();

/** Lower a song and list its samples: the body of every playback response. `played`: what the engine plays when it
 *  is not the song itself (a melody without lyrics on the piano); the version key is always the song's. */
export async function playbackPayload(service: PlaybackService, songId: string, canonical: string, mixOverrides?: MixOverrides | null, played: string = canonical) {
  const env = await service.envelope(songId, played);
  const mixConfig = mixOverrides ? applyMixOverrides(service.mixConfig, mixOverrides, parseSong(JSON.parse(canonical))) : service.mixConfig;
  const samples = service.plan(songId).map((e) => ({
    key: e.key,
    kind: e.kind,
    url: `/api/playback/samples/${e.sampleId}.ogg`,
    ...(e.index !== undefined ? { index: e.index, count: e.count } : {}),
  }));
  return {
    songId,
    song: env.song,
    insts: env.insts,
    samples,
    stubs: STUB_SAMPLES.map((n) => `/api/playback/stubs/${n}`),
    // The song's Pro-mode mix applied to the standard config (the same rule the export and renders use).
    mixConfig,
    /** The version these levels and sounds belong to (render/songVersion.ts). */
    versionKey: songVersionKey(canonical, mixConfig),
    /** The standard mix's FX bus chains (the editor's Pro mode marks and resets changes against them). */
    standardRackChains: (JSON.parse(service.mixConfig) as { rackChains?: unknown }).rackChains ?? [],
    /** A genre recipe's mastering reference (Casperaki Pop): the browser engine masters towards it. */
    ...(() => {
      const reference = masteringReferenceData(canonical, service.masteringReferencesDir);
      return reference === undefined ? {} : { masteringReference: reference };
    })(),
  };
}

/** The engine's input for a song; the playback id is that input's hash. */
const forEngine = (song: Song) => {
  const canonical = canonicalStringifySong(song, 2);
  return { id: createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16), canonical };
};

const notConfigured = (res: Response) =>
  res.status(503).json({
    error: 'playback_not_configured',
    message: 'In-browser playback is off: CASPERAKI_SAMPLE_LIBRARY_ROOT is not set on the brain.',
  });

const SAMPLE_FILE = /^([0-9a-f]{24})\.ogg$/u;
const isStub = (name: string) => (STUB_SAMPLES as readonly string[]).includes(name);

// A melody without lyrics plays on the preview piano with the rest of the song (owner 2026-11-28); in-browser
// playback only: exports and renders play the song as it is.
const respond = async (res: Response, service: PlaybackService, songId: string, canonical: string, mixOverrides?: MixOverrides | null, dry = false) => {
  const song = parseSong(JSON.parse(canonical));
  const vocalSwitches = vocalSwitchesAvailable(song);
  // The Dry switch (docs/superpowers/specs/2026-12-05-vocal-render-design.md): the dry song is its own engine input,
  // with its own id and version, so the browser never mixes it up with the song as produced.
  const heard = dry ? forEngine(dryVocals(song)) : { id: songId, canonical };
  const heardSong = dry ? parseSong(JSON.parse(heard.canonical)) : song;
  const played = wordlessMelodyAsPiano(heardSong);
  const payload = await playbackPayload(service, heard.id, heard.canonical, mixOverrides, played === heardSong ? heard.canonical : canonicalStringifySong(played, 2));
  res.json({ ...payload, dryVocals: dry, vocalSwitches });
};

/** POST /api/playback with this brain's sample library: any song, given in the body (no owner involved). */
async function playBody(service: PlaybackService, req: Request, res: Response) {
  const body = PlayBodySchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'invalid_body' });
  let canonical: string;
  let id: string;
  try {
    ({ id, canonical } = forEngine(parseSong(body.data.song)));
  } catch (err) {
    return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
  }
  try {
    await respond(res, service, id, canonical, body.data.mixOverrides, body.data.dry === true);
  } catch (err) {
    res.status(500).json({ error: 'playback_failed', message: err instanceof Error ? err.message : String(err) });
  }
}

async function sendSample(service: PlaybackService, file: string, res: Response) {
  const m = SAMPLE_FILE.exec(file);
  if (!m || !service.knowsSample(m[1]!)) return res.status(404).json({ error: 'not_found' });
  try {
    const path = await service.sampleFile(m[1]!);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.type('audio/ogg').sendFile(path);
  } catch (err) {
    res.status(500).json({ error: 'sample_failed', message: err instanceof Error ? err.message : String(err) });
  }
}

function sendStub(service: PlaybackService, name: string, res: Response) {
  if (!isStub(name)) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type('audio/ogg').sendFile(service.stubFile(name));
}

export function createPlaybackRouter({ store, playback, remote, ownerOf }: PlaybackRouterDeps): Router {
  if (playback && remote) throw new Error('In-browser playback is either this brain\'s (a sample library) or forwarded (BRAIN_PLAYBACK_FROM), not both.');
  const router = Router();

  router.get('/api/songs/:id/playback', async (req, res) => {
    if (!playback && !remote) return notConfigured(res);
    const id = req.params.id;
    const project = store.getProject(ownerOf(req), id);
    if (!project) return res.status(404).json({ error: 'not_found', id });
    const stored = store.get(id);
    if (!stored) return res.status(404).json({ error: 'not_found', id });
    const dry = req.query['dry'] === '1';
    // The remote plays the saved song as any song: its id is the hash of the same canonical text, so it is the same.
    if (remote) {
      return remote.play(res, { song: JSON.parse(stored.canonical) as unknown, ...(project.mixOverrides ? { mixOverrides: project.mixOverrides } : {}), ...(dry ? { dry: true } : {}) });
    }
    try {
      await respond(res, playback!, id, stored.canonical, project.mixOverrides, dry);
    } catch (err) {
      res.status(500).json({ error: 'playback_failed', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/api/playback', async (req, res) => {
    if (remote) return remote.play(res, req.body);
    if (!playback) return notConfigured(res);
    await playBody(playback, req, res);
  });

  router.get('/api/playback/samples/:file', async (req, res) => {
    if (remote) {
      if (!SAMPLE_FILE.test(req.params.file)) return res.status(404).json({ error: 'not_found' });
      return remote.file(req, res, `/api/playback/samples/${req.params.file}`);
    }
    if (!playback) return notConfigured(res);
    await sendSample(playback, req.params.file, res);
  });

  router.get('/api/playback/stubs/:name', async (req, res) => {
    if (remote) {
      if (!isStub(req.params.name)) return res.status(404).json({ error: 'not_found' });
      return remote.file(req, res, `/api/playback/stubs/${req.params.name}`);
    }
    if (!playback) return notConfigured(res);
    sendStub(playback, req.params.name, res);
  });

  return router;
}

export interface PlaybackServiceRouterDeps {
  /** BRAIN_PLAYBACK_KEY: the key other brains send (X-Casperaki-Playback-Key). */
  readonly key: string;
  /** This brain's playback service, asked for at each request (the router is mounted before the brain makes it). */
  readonly playback: () => PlaybackService | undefined;
}

/** Playback for other brains (BRAIN_PLAYBACK_KEY, render/remotePlayback.ts), mounted before the sign-in check: a
 *  request to exactly POST /api/playback, GET /api/playback/samples/:file or GET /api/playback/stubs/:name that
 *  carries the key is answered here, as a service caller with no owner. Any other request, and one with a wrong
 *  key, goes on as if this router were not there (so to the sign-in check, which answers 401). */
export function createPlaybackServiceRouter({ key, playback }: PlaybackServiceRouterDeps): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const withKey: RequestHandler = (req, _res, next) => next(playbackKeyMatches(req, key) ? undefined : 'router');
  const service = (res: Response) => {
    const s = playback();
    if (!s) notConfigured(res);
    return s;
  };

  router.post('/api/playback', withKey, async (req, res) => {
    const s = service(res);
    if (s) await playBody(s, req, res);
  });
  router.get('/api/playback/samples/:file', withKey, async (req, res) => {
    const s = service(res);
    if (s) await sendSample(s, req.params.file, res);
  });
  router.get('/api/playback/stubs/:name', withKey, (req, res) => {
    const s = service(res);
    if (s) sendStub(s, req.params.name, res);
  });
  return router;
}
