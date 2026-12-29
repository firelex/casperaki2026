// apps/brain — process bootstrap.
//
// Loads .env, builds the typed config, constructs the Express app, and
// starts listening. Kept separate from src/index.ts so tests can build
// an app without taking a port. Mirrors the convention used by
// apps/models.

import 'express-async-errors';
import 'dotenv/config';

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import express, { type Express } from 'express';

import { loadConfig, oidcConfigured, type BrainConfig } from './config.js';
import { createCatalogRouter } from './routes/catalog.js';
import { createRendersRouter } from './routes/renders.js';
import { createLoudnessRouter } from './routes/loudness.js';
import { LoudnessChecks } from './render/loudnessCheck.js';
import { createSongsRouter, generateProject, hashCanonical, ownerOf } from './routes/songs.js';
import { aceMusicClient } from './aiSong/aceMusicClient.js';
import { createTasksRouter } from './routes/tasks.js';
import { BackgroundTasks, ENGINE_KEY, type AceDeps } from './tasks/tasks.js';
import { StorageRetention } from './retention.js';
import { applyMixOverrides, canonicalStringifySong, isEmptyMixOverrides, type Song } from '@casperaki/song-schema';
import { VocalsClient } from './sing/vocalsClient.js';
import { EventHub } from './events.js';
import { ArtworkTasks, HarnessImageService, type ImageService } from './artwork/tasks.js';
import { SongTitler } from './titles/songTitler.js';
import { OpenAiChatModel, type ChatModel } from './llm/chatModel.js';
import { MusicFlamingoListener } from './casting/listening.js';
import { createDawExportRouter } from './routes/dawExport.js';
import { DawExportService } from './export/dawExportService.js';
import { createPlaybackRouter, createPlaybackServiceRouter } from './routes/playback.js';
import { RemotePlayback } from './render/remotePlayback.js';
import { songMixConfig } from './render/songVersion.js';
import { createPatternsRouter } from './routes/patterns.js';
import { createSuggestionsRouter } from './routes/suggestions.js';
import { createSchoolsRouter } from './routes/schools.js';
import { BRAIN_DATA_DIR, installSchoolTakes } from './schools/lessonSongs.js';
import { createTracksRouter } from './routes/tracks.js';
import { createMusicCodeRouter } from './routes/musicCode.js';
import { createMusicCodeConsoleRouter, type ConsoleSongRenderer } from './routes/musicCodeConsole.js';
import { playableRanges, type PlayableRange } from './sounds/playableRanges.js';
import { createUploadsRouter } from './routes/uploads.js';
import { createSoundsRouter } from './routes/sounds.js';
import { createSingersRouter, readSingers, singersOf, singerVoice, speakingSinger, singerNameOf } from './routes/singers.js';
import { SpeakingVoices } from './singers/speakingVoice.js';
import { UserSingers } from './singers/userSingers.js';
import { createAdlibsRouter } from './routes/adlibs.js';
import { createAvatarsRouter } from './routes/avatars.js';
import { createCastingRouter } from './routes/casting.js';
import { createTalentRouter } from './routes/talent.js';
import { createMusicVideoRouter } from './routes/musicVideo.js';
import { wavLevels } from './routes/renders.js';
import { AvatarPacks } from './avatars/avatarPacks.js';
import { UserAvatars } from './avatars/userAvatars.js';
import { sweepOldBuilds } from './avatars/avatarBuildTask.js';
import { loadRealisticLibrary } from './avatars/realisticDesign.js';
import { createMelodyLibraryRouter } from './routes/melodyLibrary.js';
import { MelodyLibrary } from './melodies/melodyLibrary.js';
import { MelodyEdits } from './melodies/melodyEdits.js';
import { exportApprovedPatterns, generatorParams, PATTERN_LIBRARY_DIRS, setPrecedentEdits, type PatternLibraryDirs } from '@casperaki/arrangement';
import { commitAndPush, type Committer } from './git.js';
import { PlaybackService } from './render/playbackService.js';
import { openSongsStore, type SongsStore } from './store.js';
import { openAuthDb } from './auth/authDb.js';
import { SessionBundleRepo } from './auth/SessionBundleRepo.js';
import { OidcClient } from './auth/OidcClient.js';
import { attachSession, requireSession } from './auth/middleware.js';
import { RenderService } from './render/renderService.js';
import { planCastingVideo, renderAvatarVideo, renderCastingVideo, stageLiveFiles, type CastingRenderRequest } from '@casperaki/video';
import { videoAvatars } from './avatars/videoAvatars.js';
import { createVideoRouter } from './routes/video.js';
import { createVocalFxRouter } from './routes/vocalFx.js';
import { createLabRouter } from './routes/lab.js';
import { createHumRouter } from './routes/hum.js';
import { OpenAiCompatibleLlm, type AssistantLlm, type LlmEndpoint } from './assistant/llm.js';
import { createAssistantRouter } from './assistant/route.js';
import { createLyricsRouter } from './routes/lyrics.js';
import { isolatedPage } from './web/isolation.js';
import { createSchoolAssistantRouter } from './assistant/schoolRoute.js';
import { createMakeAssistantRouter } from './assistant/makeRoute.js';
import { createRhymeRouter } from './make/rhymeRoute.js';
import { createSyllableRouter } from './make/syllableRoute.js';
import { createMakeCheckRouter } from './make/checkRoute.js';
import { householdLlm, readHelperModels } from './assistant/helperModels.js';
import { attachGatewayUser, gatewayAuthRouter } from './auth/gatewayAuth.js';
import { createC64Bridge } from './auth/c64Bridge.js';
import { accountsAuthRouter, attachAccountSession, attachAccountUser, createAccountsForward, requireSubscription, SessionAnswers } from './auth/accounts.js';
import { VideoService } from './video/videoService.js';
import { authRouter } from './routes/auth.js';
import { attachDemoSession, demoAuthRouter, demoReturnPath, gatewayLogin } from './auth/demoAuth.js';
import { optimizeForBrowser } from './casting/browserFiles.js';
import { createShowcaseRouter } from './routes/showcase.js';
import { createParentRouter } from './routes/parent.js';
import { accountsAt, type Accounts } from './make/classPlays/accounts.js';
import { createClassPlaysRouter } from './make/classPlays/route.js';
import { ClassPlays } from './make/classPlays/service.js';
import { ClassPlayStore, openClassPlaysDb } from './make/classPlays/store.js';
import { createPiecesRouter } from './make/pieces/route.js';
import { PieceStore } from './make/pieces/store.js';
import { createSchoolWorkRouter } from './make/schoolWork/internal.js';

/** How often the brain polls a running vocals-service job (ms). */
const SING_POLL_MS = 2000;

export interface CreateAppDeps {
  /** Tests: the folder holding school-songs/ and school-takes/ (default: apps/brain/data). */
  readonly schoolsDataDir?: string;
  /** Optional injected store. Tests pass an in-memory store; bootstrap
   *  uses the configured songsDbPath when no store is provided. */
  readonly store?: SongsStore;
  readonly auth?: { sessions: SessionBundleRepo; oidc: OidcClient };
  /** Optional injected render service (tests). Bootstrap builds one when
   *  CASPERAKI_SAMPLE_LIBRARY_ROOT is configured. */
  readonly renders?: RenderService;
  /** Renders Casperaki 64's console songs (default: the render service). */
  readonly consoleSongs?: ConsoleSongRenderer;
  /** Tests: stands in for Casperaki 64's parent server (src/routes/parent.ts). */
  readonly parentFetch?: typeof fetch;
  /** Tests: the DAW export jobs. */
  readonly dawExports?: DawExportService;
  /** The notes each sound can play (tests); by default read from the sound library, when one is set up. */
  readonly soundRange?: (soundId: string) => PlayableRange | undefined;
  /** Music videos (tests inject one with a fake planner / renderer). */
  readonly videos?: VideoService;
  /** The casting videos' renderer (tests inject a fake; default: the engine's renderCastingVideo). */
  readonly renderCastingVideo?: (request: CastingRenderRequest) => Promise<string>;
  readonly playback?: PlaybackService;
  /** The song assistant's model (tests inject a scripted fake). */
  readonly assistantLlm?: AssistantLlm;
  /** Names new songs (tests inject a fake; production uses the assistant model). */
  readonly songTitler?: SongTitler;
  /** For tests: draws song artwork instead of the image service. */
  readonly imageService?: ImageService;
  /** Tests: how often a running vocals-service job is polled (ms; production 2000). */
  readonly singPollMs?: number;
  /** The language model artwork briefs are written with (tests inject a fake). */
  readonly chatModel?: ChatModel;
  /** The language model lyrics are written with (tests inject a fake; production: the chat model). */
  readonly lyricModel?: ChatModel;
  /** The melody library's precedent bank directory (tests point it at fixtures). */
  readonly melodyLibraryDir?: string;
  /**
   * Records the data people change in the app in git: approved patterns (exported into the
   * pattern library) and melody edits. The server passes commitAndPush; tests leave it out, and
   * then pattern decisions stay in the database only and melody edits are not committed.
   */
  readonly commit?: Committer;
  /** Where approved patterns are exported (tests point it at a copy). */
  readonly patternLibraryDirs?: PatternLibraryDirs;
  /** Tests: stands in for Casperaki 64's accounts server (MAKE's class plays: make/classPlays/accounts.ts). */
  readonly c64Accounts?: Accounts;
}

/** A stable dev session secret persisted next to the auth DB. Regenerating
 *  it per process (the old behaviour) silently invalidated every on-disk
 *  session on restart — decrypt then threw for all of them. Persisting it
 *  keeps dev sessions valid across restarts. */
function resolveDevSessionSecret(authDbPath: string): string {
  if (authDbPath === ':memory:') return 'casperaki-dev-ephemeral-secret';
  const dir = dirname(isAbsolute(authDbPath) ? authDbPath : resolve(process.cwd(), authDbPath));
  const secretPath = join(dir, '.dev-session-secret');
  try {
    const existing = readFileSync(secretPath, 'utf8').trim();
    if (existing) return existing;
  } catch { /* not written yet — create below */ }
  const secret = randomBytes(32).toString('hex');
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(secretPath, secret, { mode: 0o600 });
  } catch { /* non-fatal: fall back to the in-memory value for this process */ }
  return secret;
}

export function createApp(config: BrainConfig, deps: CreateAppDeps = {}): Express {
  const app = express();
  // casperaki.com's own accounts (src/auth/accounts.ts): /api/accounts/ goes to Casperaki 64's accounts server with
  // the visitor's body untouched, so before the JSON body parser.
  const accountAnswers = new SessionAnswers();
  if (config.accounts) {
    app.use(createAccountsForward(config.accounts, { answers: accountAnswers }));
    console.log(`[brain] casperaki.com's own accounts are on (BRAIN_ACCOUNTS=1, accounts server ${config.accounts.accountsUrl}).`);
  } else console.warn("[brain] BRAIN_ACCOUNTS not set to 1 — casperaki.com's own accounts are off (no sign-up, /api/accounts/ is not forwarded).");
  // Songs are sent whole on save (PUT /api/songs/:id); a long song's JSON runs to
  // several hundred kB compact, so leave generous headroom.
  app.use(express.json({ limit: '16mb' }));

  // Cleanup hooks for resources createApp itself owns (never for injected
  // deps — tests own those). Invoked by startServer().stop().
  const disposers: Array<() => void> = [];

  let store = deps.store;
  if (!store) {
    store = openSongsStore({ path: config.songsDbPath });
    const owned = store;
    disposers.push(() => { try { owned.close(); } catch { /* best effort */ } });
  }

  // Build auth deps if not injected and OIDC is configured.
  let auth = deps.auth ?? null;
  if (config.demoLogin && auth) throw new Error('BRAIN_DEMO_LOGIN cannot be combined with injected OIDC auth');
  if (!auth && !config.demoLogin && oidcConfigured(config)) {
    const authDb = openAuthDb(config.authDbPath);
    disposers.push(() => { try { authDb.close(); } catch { /* best effort */ } });
    auth = {
      sessions: new SessionBundleRepo(
        authDb,
        config.sessionSecret || resolveDevSessionSecret(config.authDbPath),
      ),
      oidc: new OidcClient({
        issuerUrl: config.oidcIssuerUrl!,
        clientId: config.oidcClientId!,
        clientSecret: config.oidcClientSecret!,
        redirectUri: config.oidcRedirectUri,
        resource: config.oidcResource,
      }),
    };
  }

  // Showcase's press downloads are public (Showcase is): mounted before the /api session check.
  if (!config.showcaseDir) console.warn('[brain] BRAIN_SHOWCASE_DIR not set — Showcase downloads answer 503.');
  app.use(createShowcaseRouter({ showcaseDir: config.showcaseDir }));
  // Casperaki 64's app accounts (pupils, teachers, families) reach MAKE through the bridge's one-time handoff and this
  // brain's own cookie for their login (src/auth/c64Bridge.ts): before the parent settings, the helpers and the session
  // check, which all take that login as they take the gateway's.
  if (config.c64Bridge) {
    const bridge = createC64Bridge(config.c64Bridge);
    app.use(bridge.router);
    app.use('/api', bridge.attach);
    // casperaki.com's accounts session, after the bridge (whose login comes first: accounts.ts).
    if (config.accounts) app.use('/api', attachAccountSession(config.accounts, { answers: accountAnswers }));
    console.log(`[brain] The MAKE bridge for Casperaki 64's app accounts is on (accounts server ${config.c64Bridge.accountsUrl}).`);
  } else console.warn('[brain] BRAIN_C64_ACCOUNTS_URL not set — Casperaki 64\'s app accounts cannot open MAKE here (no MAKE bridge).');
  // MAKE's parent settings: by the gateway's login, not a Casperaki session, so before the session check.
  if (!config.parentUrl) console.warn('[brain] BRAIN_PARENT_URL not set — /api/parent/ answers 503, and MAKE stays covered.');
  app.use(createParentRouter({ parentUrl: config.parentUrl, fetch: deps.parentFetch }));
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, service: '@casperaki/brain' });
  });

  // Casperaki 64's console songs: casperaki code's server calls this with its own key, for a child who has no
  // Casperaki account (decision D8), so it sits before the session check. The renderer is made further down.
  let consoleSongs: ConsoleSongRenderer | undefined = deps.consoleSongs;
  app.use(
    createMusicCodeConsoleRouter({
      key: config.consoleKey,
      renders: () => consoleSongs,
      scratchDir: join(dirname(resolve(config.rendersDir)), 'console-songs'),
      timeoutMs: config.consoleRenderTimeoutSec * 1000,
    }),
  );
  if (!config.consoleKey) console.warn('[brain] BRAIN_CONSOLE_KEY not set — songs from Casperaki 64\'s console answer 503.');

  // In-browser playback from another brain, or for other brains (src/render/remotePlayback.ts). Playback for other
  // brains is by their key, not a Casperaki session, so before the session check; `playback` is made further down.
  const remotePlayback = playbackRemote(config, deps);
  if (remotePlayback) console.log(`[brain] In-browser playback is forwarded to ${remotePlayback.from} (BRAIN_PLAYBACK_FROM).`);
  if (config.playbackKey && !remotePlayback) {
    console.log('[brain] BRAIN_PLAYBACK_KEY set: other brains that send it get in-browser playback (POST /api/playback, samples, stubs).');
    app.use(createPlaybackServiceRouter({ key: config.playbackKey, playback: () => playback }));
  }

  const admins = new Set(config.adminEmails);
  const isAdmin = (email: string) => admins.has(email.toLowerCase());
  const demoSecret = config.demoLogin ? config.sessionSecret || resolveDevSessionSecret(config.authDbPath) : null;
  if (config.gatewayLogin && config.demoLogin) throw new Error('BRAIN_GATEWAY_LOGIN and BRAIN_DEMO_LOGIN are both set: choose one way of signing in');
  if (config.accounts && !config.gatewayLogin && !demoSecret) throw new Error("BRAIN_ACCOUNTS=1 works with BRAIN_GATEWAY_LOGIN=1 or BRAIN_DEMO_LOGIN, not with OIDC sign-in or none");
  /** The sign-in page's ways for this visitor: the demo account (when offered) and casperaki.com's own accounts. */
  const ways = (demo: boolean) => (_req: express.Request, res: express.Response) => res.json({ demo, accounts: Boolean(config.accounts) });
  if (config.gatewayLogin) {
    console.warn('[brain] BRAIN_GATEWAY_LOGIN=1: the login the gateway names (X-Gateway-Login) is trusted, OIDC is not used.');
    app.use(attachGatewayUser());
    app.get('/api/auth/ways', ways(false));
    if (config.accounts || config.c64Bridge) app.use('/api/auth', accountsAuthRouter(config.accounts, { isAdmin, returnPath: demoReturnPath }));
    app.use('/api/auth', gatewayAuthRouter({ isAdmin }));
    app.use('/api', requireSession());
  } else if (demoSecret) {
    const needsGateway = config.demoLogin === 'gateway';
    console.warn(`[brain] BRAIN_DEMO_LOGIN=${needsGateway ? 'gateway' : '1'}: fake demo sign-in (demo@example.com)${needsGateway ? ' for gateway logins only' : ''}, OIDC is not used.`);
    app.use(attachDemoSession(demoSecret, needsGateway));
    // App accounts (the MAKE bridge's logins and casperaki.com's accounts sessions) are their own users, gateway:<login>.
    if (config.accounts || config.c64Bridge) {
      app.use(attachAccountUser());
      app.use('/api/auth', accountsAuthRouter(config.accounts, { isAdmin, returnPath: demoReturnPath }));
    }
    app.get('/api/auth/ways', (req, res) => ways(!needsGateway || gatewayLogin(req) !== null)(req, res));
    app.use('/api/auth', demoAuthRouter({ secret: demoSecret, needsGateway }));
    app.use('/api', requireSession());
  } else if (auth) {
    if (admins.size === 0) console.warn('[brain] BRAIN_ADMIN_EMAILS is empty — nobody can browse the sound catalog.');
    // Session resolution runs on every request; never rejects.
    app.use(attachSession(auth.sessions, auth.oidc));
    // Auth endpoints mounted BEFORE the gate so login/callback/me/logout
    // are reachable unauthenticated.
    app.get('/api/auth/ways', ways(false));
    app.use('/api/auth', authRouter({
      sessions: auth.sessions,
      oidc: auth.oidc,
      webOrigin: config.webOrigin,
      postLoginDefault: config.postLoginDefault,
      isAdmin,
    }));
    // Everything else under /api requires a valid session.
    app.use('/api', requireSession());
    // Sweep expired sessions hourly.
    const purgeTimer = setInterval(() => auth!.sessions.purgeExpired(), 60 * 60 * 1000);
    purgeTimer.unref();
    disposers.push(() => clearInterval(purgeTimer));
  } else {
    console.warn('[brain] OIDC not configured — auth routes and gate are DISABLED (dev mode).');
    app.get('/api/auth/ways', ways(false));
  }
  // An app account (the bridge's or casperaki.com's own) without a subscription that covers MAKE: 402 for the rest of
  // /api (src/auth/accounts.ts). A gateway login is never asked.
  if (config.accounts || config.c64Bridge) app.use('/api', requireSubscription());

  const renders =
    deps.renders ??
    (config.sampleLibraryRoot
      ? new RenderService({
          rendersDir: resolve(config.rendersDir),
          emitScript: resolve(config.renderEmitScript),
          renderBin: resolve(config.renderBin),
          stubSamplesDir: resolve(config.renderStubSamplesDir),
          sampleLibraryRoot: config.sampleLibraryRoot,
          mix: config.renderMix,
          ffmpegBin: config.ffmpegBin,
          nodeBin: process.execPath,
          masteringBin: resolve(config.masteringBin),
          masteringReferencesDir: resolve(config.masteringReferencesDir),
          ...(config.vocalTakesDir ? { vocalTakesDir: config.vocalTakesDir } : {}),
        })
      : undefined);
  consoleSongs ??= renders;
  // A version a song no longer keeps takes its render with it.
  if (renders) store.onSongsDropped((ids) => ids.forEach((id) => renders.forget(id)));
  // DAW exports (stems / REAPER / Logic) next to the renders: <rendersDir>/../daw-exports.
  const dawExports = deps.dawExports ?? (config.sampleLibraryRoot
    ? new DawExportService({
        exportsDir: join(dirname(resolve(config.rendersDir)), 'daw-exports'),
        emitScript: resolve(config.renderEmitScript),
        renderBin: resolve(config.renderBin),
        stubSamplesDir: resolve(config.renderStubSamplesDir),
        sampleLibraryRoot: config.sampleLibraryRoot,
        nodeBin: process.execPath,
        ...(config.vocalTakesDir ? { vocalTakesDir: config.vocalTakesDir } : {}),
      })
    : undefined);
  // Avatars: dressed from the part packs (BRAIN_AVATAR_PACKS_DIR), kept per user next to their singers.
  const avatarPacks = config.avatarPacksDir ? new AvatarPacks(config.avatarPacksDir) : undefined;
  avatarPacks?.list(); // fail at startup, naming the pack, if a manifest is broken
  const userAvatars = config.singersDataDir ? new UserAvatars(config.singersDataDir) : undefined;
  // Music videos next to the renders: <rendersDir>/../videos.
  const videos =
    deps.videos ??
    (renders
      ? new VideoService({
          config: { videosDir: join(dirname(resolve(config.rendersDir)), 'videos'), ffmpegBin: config.ffmpegBin, renderConcurrency: config.videoRenderConcurrency },
          store,
          renders,
          renderAvatarVideo,
          ...(avatarPacks && userAvatars
            ? { avatars: { packsDir: avatarPacks.root, ...(config.danceClipsDir ? { clipsDir: config.danceClipsDir } : {}), resolve: (ownerId: string, songId: string, ids: readonly string[]) => videoAvatars(store, userAvatars, ownerId, songId, ids) } }
            : {}),
          // `playback` (the mix config) is set up below; these run per video, after start-up.
          songMix: (ownerId, songId) => {
            const project = store.getProject(ownerId, songId);
            if (!project) throw new Error(`song ${songId} is not a project of this owner`);
            const stored = store.get(songId);
            if (!stored) throw new Error(`song ${songId} is not stored`);
            return songMixConfig(project, stored.song, playback ? () => playback.mixConfig : undefined);
          },
          standardMixConfig: () => {
            if (!playback) throw new Error('Music videos need the mix config (CASPERAKI_MIX_CONFIG) to know which version of a song they show.');
            return playback.mixConfig;
          },
        })
      : undefined);
  if (!renders) {
    console.warn('[brain] CASPERAKI_SAMPLE_LIBRARY_ROOT not set — per-song rendering is DISABLED (render routes answer 503).');
  }

  const playback =
    deps.playback ??
    (config.sampleLibraryRoot
      ? new PlaybackService({
          playbackDir: resolve(config.playbackDir),
          sampleCacheDir: resolve(config.sampleCacheDir),
          emitScript: resolve(config.renderEmitScript),
          nodeBin: process.execPath,
          sampleLibraryRoot: config.sampleLibraryRoot,
          ffmpegBin: config.ffmpegBin,
          stubSamplesDir: resolve(config.renderStubSamplesDir),
          mixConfigPath: requireMixConfig(config.mixConfigPath),
          ...(config.vocalTakesDir ? { vocalTakesDir: config.vocalTakesDir } : {}),
          masteringReferencesDir: resolve(config.masteringReferencesDir),
        })
      : undefined);

  // New songs are created under a placeholder title and named by the language
  // model afterwards (src/titles), so generation itself stays deterministic.
  const titleEp = assistantEndpoint(config);
  const titler = deps.songTitler ?? (titleEp ? new SongTitler(titleEp, store) : undefined);
  if (!titler) console.warn('[brain] ASSISTANT_LLM_URL not set — new songs keep their placeholder titles.');
  const chatModel = deps.chatModel ?? (titleEp ? new OpenAiChatModel(titleEp) : undefined);
  // Events for the user's open pages (GET /api/events), e.g. artwork drawn in the background.
  const events = new EventHub();
  app.use(events.router(ownerOf));
  // Song artwork, drawn after the title (src/artwork/tasks.ts): needs the language model and the image service.
  if (Boolean(config.artworkServiceUrl || deps.imageService) !== Boolean(config.artworkDir)) {
    throw new Error('Set both ARTWORK_SERVICE_URL and BRAIN_ARTWORK_DIR for song artwork, or neither.');
  }
  const artwork =
    chatModel && config.artworkDir && (deps.imageService || config.artworkServiceUrl)
      ? new ArtworkTasks({ store, model: chatModel, images: deps.imageService ?? new HarnessImageService(config.artworkServiceUrl!), events, dir: resolve(config.artworkDir) })
      : undefined;
  if (!artwork) console.warn('[brain] ARTWORK_SERVICE_URL / BRAIN_ARTWORK_DIR not set — new songs get no artwork.');
  (app.locals as { artworkTasks?: ArtworkTasks }).artworkTasks = artwork;
  app.use(createSongsRouter({ store, renders, ...(playback ? { mixConfig: () => playback.mixConfig } : {}), ...(titler ? { onPlaceholderTitle: (u) => titler.name(u) } : {}), ...(artwork ? { artwork } : {}) }));
  // Songs made from music programs ("Make song" in the Script panel, docs/music-code-studio.md).
  app.use(createMusicCodeRouter({ store, renders, ...(titler ? { onPlaceholderTitle: (u) => titler.name(u) } : {}), ...(artwork ? { artwork } : {}) }));
  app.use(createDawExportRouter({ store, exports: dawExports, ownerOf }));
  app.use(createPlaybackRouter({ store, playback, ...(remotePlayback ? { remote: remotePlayback } : {}), ownerOf }));
  // Background tasks on songs (src/tasks/tasks.ts): writing lyrics needs the language model; singing the vocals service,
  // a folder for each task's step files and the takes folder.
  const lyricModel = deps.lyricModel ?? chatModel;
  if (!lyricModel) console.warn('[brain] ASSISTANT_LLM_URL not set — Write lyrics answers 503.');
  const singSettings = { VOCALS_SERVICE_URL: config.vocalsServiceUrl, BRAIN_TASK_FILES_DIR: config.taskFilesDir, BRAIN_VOCAL_TAKES_DIR: config.vocalTakesDir };
  const singMissing = Object.entries(singSettings).filter(([, v]) => v === undefined).map(([k]) => k);
  if (config.vocalsServiceUrl && singMissing.length > 0) throw new Error(`VOCALS_SERVICE_URL is set, so Sing also needs ${singMissing.join(' and ')}.`);
  if (!config.vocalsServiceUrl) console.warn('[brain] VOCALS_SERVICE_URL not set — Sing answers 503.');
  // Add a singer: the users' own singers (BRAIN_SINGERS_DATA_DIR), made by the vocals service's add_singer stage.
  const userSingers = config.singersDataDir ? new UserSingers(config.singersDataDir) : undefined;
  if (config.singersDataDir && !(config.vocalsServiceUrl && config.taskFilesDir)) {
    throw new Error('BRAIN_SINGERS_DATA_DIR is set, so Add a singer also needs VOCALS_SERVICE_URL and BRAIN_TASK_FILES_DIR.');
  }
  if (!config.singersDataDir) console.warn('[brain] BRAIN_SINGERS_DATA_DIR not set — Add a singer answers 503.');
  const sing = config.vocalsServiceUrl
    ? {
        client: new VocalsClient(config.vocalsServiceUrl),
        filesDir: config.taskFilesDir!,
        takesDir: config.vocalTakesDir!,
        ffmpegBin: config.ffmpegBin,
        pollMs: deps.singPollMs ?? SING_POLL_MS,
        singerVoice: (ownerId: string, singerId: string) => singerVoice(config.singersDir, userSingers, ownerId, singerId),
      }
    : undefined;
  // Transcribe melody: the recording is kept in BRAIN_TASK_FILES_DIR; the vocals service reads sections with written
  // lyrics (or with music behind the voice), the hum service sections without.
  const transcribe = {
    filesDir: config.taskFilesDir,
    client: sing?.client,
    humServiceUrl: config.humServiceUrl,
    ffmpegBin: config.ffmpegBin,
    pollMs: deps.singPollMs ?? SING_POLL_MS,
    // an uploaded vocal's take (transcribeTrack)
    takesDir: config.vocalTakesDir,
  };
  // ACE layer: renders the working song (with the project's Pro-mode mix) into the task's folder, then the ace service
  // plays one instrument part over it; the clips are stored with the sung takes.
  let ace: AceDeps | undefined;
  if (config.aceServiceUrl) {
    const aceMissing = Object.entries({ BRAIN_TASK_FILES_DIR: config.taskFilesDir, BRAIN_VOCAL_TAKES_DIR: config.vocalTakesDir, CASPERAKI_SAMPLE_LIBRARY_ROOT: renders }).filter(([, v]) => v === undefined).map(([k]) => k);
    if (aceMissing.length > 0) throw new Error(`ACE_SERVICE_URL is set, so ACE layers also need ${aceMissing.join(' and ')}.`);
    const aceRenders = renders!;
    const taskFilesDir = config.taskFilesDir!;
    ace = {
      client: new VocalsClient(config.aceServiceUrl),
      filesDir: taskFilesDir,
      takesDir: config.vocalTakesDir!,
      ffmpegBin: config.ffmpegBin,
      pollMs: deps.singPollMs ?? SING_POLL_MS,
      renderWav: (ownerId, songId, song, taskId) => {
        const mix = store.getProject(ownerId, songId)?.mixOverrides;
        if (mix && !playback) throw new Error('This song has a Pro-mode mix, but the brain has no mix config (CASPERAKI_MIX_CONFIG).');
        const mixConfig = mix ? applyMixOverrides(playback!.mixConfig, mix, song) : undefined;
        return aceRenders.renderMix(join(resolve(taskFilesDir), taskId, 'render'), canonicalStringifySong(song, 2), mixConfig);
      },
    };
  } else {
    console.warn('[brain] ACE_SERVICE_URL not set — Add ACE layer answers 503.');
  }
  // Singers' speaking voices (src/singers/speakingVoice.ts): the speech service, the language model that describes
  // the voice, and the singers' data folder (where the voices are kept) and task files.
  const speakingVoices = config.singersDataDir ? new SpeakingVoices(config.singersDataDir) : undefined;
  const speaking =
    config.speechServiceUrl && lyricModel && speakingVoices && config.taskFilesDir
      ? { client: new VocalsClient(config.speechServiceUrl, 'speech service'), voices: speakingVoices, chat: lyricModel, filesDir: config.taskFilesDir, pollMs: deps.singPollMs ?? SING_POLL_MS }
      : undefined;
  if (!speaking) console.warn('[brain] SPEECH_SERVICE_URL (with ASSISTANT_LLM_URL, BRAIN_SINGERS_DATA_DIR, BRAIN_TASK_FILES_DIR) not set — speaking voices answer 503.');
  const addSinger =
    userSingers && sing
      ? { client: sing.client, filesDir: config.taskFilesDir!, singers: userSingers, ffmpegBin: config.ffmpegBin, pollMs: deps.singPollMs ?? SING_POLL_MS, ...(speaking ? { speaking } : {}) }
      : undefined;
  const speakingVoice = speaking ? { ...speaking, findSinger: (ownerId: string, singerId: string) => speakingSinger(config.singersDir, userSingers, ownerId, singerId) } : undefined;
  // Realistic avatars (src/avatars/avatarBuildTask.ts): the avatar builder and its curated library (read now: a bad
  // library stops the brain), builds kept a day in <BRAIN_TASK_FILES_DIR>/avatar-builds.
  const avatarBuild =
    config.avatarBuilderUrl && config.avatarLibraryFile && config.taskFilesDir && userAvatars
      ? { client: new VocalsClient(config.avatarBuilderUrl, 'avatar builder'), library: loadRealisticLibrary(config.avatarLibraryFile), filesDir: join(config.taskFilesDir, 'avatar-builds'), pollMs: deps.singPollMs ?? SING_POLL_MS }
      : undefined;
  if (!avatarBuild) console.warn('[brain] AVATAR_BUILDER_URL and AVATAR_LIBRARY_FILE (with BRAIN_TASK_FILES_DIR, BRAIN_SINGERS_DATA_DIR) not set — realistic avatars answer 503.');
  if (avatarBuild) {
    const sweep = () => sweepOldBuilds(avatarBuild.filesDir, Date.now());
    sweep();
    setInterval(sweep, 60 * 60 * 1000).unref();
  }
  // Casting scripts (src/casting): the assistant's language model writes them; the performer is one of the user's avatars.
  const casting =
    lyricModel && userAvatars && config.musicListeningUrl && config.taskFilesDir && videos
      ? {
          chat: lyricModel,
          avatars: userAvatars,
          listening: {
            listener: new MusicFlamingoListener(config.musicListeningUrl),
            cacheDir: join(resolve(config.taskFilesDir), 'listening'),
            exportSong: (ownerId: string, songId: string) => videos.exportSong(ownerId, songId),
          },
          findSinger: (ownerId: string, singerId: string) => {
            const s = speakingSinger(config.singersDir, userSingers, ownerId, singerId);
            return { name: s.name, description: s.description.trim() ? s.description : null };
          },
        }
      : undefined;
  if (!casting) console.warn('[brain] ASSISTANT_LLM_URL, MUSIC_LISTENING_URL (with BRAIN_SINGERS_DATA_DIR, BRAIN_TASK_FILES_DIR, rendering) not set — casting scripts answer 503.');
  // Casting soundtracks (src/casting): the speech service speaks the script, the song's export and the music are mixed.
  const castingSoundtrack =
    config.speechServiceUrl && config.castingMusicDir && config.taskFilesDir && userAvatars && speakingVoices && videos
      ? {
          client: new VocalsClient(config.speechServiceUrl, 'speech service'),
          filesDir: config.taskFilesDir,
          pollMs: deps.singPollMs ?? SING_POLL_MS,
          ffmpegBin: config.ffmpegBin,
          musicDir: config.castingMusicDir,
          avatars: userAvatars,
          singerVoice: (ownerId: string, singerId: string) => {
            const s = speakingSinger(config.singersDir, userSingers, ownerId, singerId);
            const v = speakingVoices.get(ownerId, singerId, s.builtIn);
            return v ? { description: v.description, seed: v.seed, ...(v.line ? { line: v.line } : {}) } : undefined;
          },
          exportSong: (ownerId: string, songId: string) => videos.exportSong(ownerId, songId),
        }
      : undefined;
  if (!castingSoundtrack) console.warn('[brain] SPEECH_SERVICE_URL, BRAIN_CASTING_MUSIC_DIR (with BRAIN_TASK_FILES_DIR, BRAIN_SINGERS_DATA_DIR, rendering) not set — casting soundtracks answer 503.');
  // Casting videos (src/casting/video.ts): the video engine renders the latest soundtrack with the singer and the judges.
  const castingVideo =
    config.taskFilesDir && userAvatars && avatarPacks && config.castingClipsDir && config.castingAssetsDir && config.judgesVrmDir && config.danceClipsDir && config.vocalTakesDir
      ? {
          filesDir: config.taskFilesDir,
          avatars: userAvatars,
          packsDir: avatarPacks.root,
          clipsDir: resolve(config.castingClipsDir),
          assetsDir: resolve(config.castingAssetsDir),
          judgesVrmDir: resolve(config.judgesVrmDir),
          danceClipsDir: resolve(config.danceClipsDir),
          vocalTakesDir: resolve(config.vocalTakesDir),
          ffmpegBin: config.ffmpegBin,
          renderConcurrency: config.videoRenderConcurrency,
          renderCastingVideo: deps.renderCastingVideo ?? renderCastingVideo,
          planCastingVideo,
          stageLiveFiles,
          optimizeForBrowser,
        }
      : undefined;
  if (!castingVideo) console.warn('[brain] BRAIN_CASTING_CLIPS_DIR, BRAIN_CASTING_ASSETS_DIR, BRAIN_JUDGES_VRM_DIR, BRAIN_DANCE_CLIPS_DIR, BRAIN_VOCAL_TAKES_DIR (with BRAIN_TASK_FILES_DIR, BRAIN_SINGERS_DATA_DIR, BRAIN_AVATAR_PACKS_DIR) not set — casting videos answer 503.');
  // Music videos told shot by shot (src/musicVideo): the assistant's language model writes the shot lists.
  const musicVideoRender =
    renders && videos && userAvatars && avatarPacks && config.danceClipsDir && config.actingClipsDir && config.vocalTakesDir
      ? {
          avatars: userAvatars,
          packsDir: avatarPacks.root,
          danceClipsDir: resolve(config.danceClipsDir),
          actingClipsDir: resolve(config.actingClipsDir),
          vocalTakesDir: resolve(config.vocalTakesDir),
          ffmpegBin: config.ffmpegBin,
          videosDir: join(dirname(resolve(config.rendersDir)), 'videos'),
          exportSong: (ownerId: string, songId: string) => videos.exportSong(ownerId, songId),
          masterLevels: (songId: string, binSeconds: number) => wavLevels(renders.wavPath(songId), binSeconds),
          renderVideo: renderAvatarVideo,
          renderConcurrency: config.videoRenderConcurrency,
        }
      : undefined;
  if (!musicVideoRender) console.warn('[brain] rendering, BRAIN_AVATAR_PACKS_DIR, BRAIN_DANCE_CLIPS_DIR, BRAIN_ACTING_CLIPS_DIR and BRAIN_VOCAL_TAKES_DIR (with BRAIN_SINGERS_DATA_DIR) not set — music video renders answer 503.');
  const musicVideo = lyricModel && config.taskFilesDir ? { chat: lyricModel, filesDir: resolve(config.taskFilesDir), ...(musicVideoRender ? { render: musicVideoRender } : {}) } : undefined;
  if (!musicVideo) console.warn('[brain] ASSISTANT_LLM_URL and BRAIN_TASK_FILES_DIR not set — music video shot lists answer 503.');
  // New songs written with the AI (src/aiSong): ACE Music Flash writes the form, chords and melody.
  const aiSong =
    config.aceMusicUrl && titler
      ? {
          aceMusic: aceMusicClient(config.aceMusicUrl),
          titleFor: (ownerId: string, song: Song) => titler.titleFor(ownerId, song),
          save: async (ownerId: string, song: Song, title: string) =>
            (await generateProject({ store, clock: () => new Date().toISOString(), ...(artwork ? { artwork } : {}) }, ownerId, generatorParams(song), title, song)).id,
        }
      : undefined;
  if (!aiSong) console.warn('[brain] ACE_MUSIC_URL (or ASSISTANT_LLM_URL) not set — New song cannot write songs with the AI.');
  const tasks = new BackgroundTasks({ store, events, ...(aiSong ? { aiSong } : {}), ...(titler ? { naming: (owner: string, songId: string) => titler.naming(owner, songId) } : {}), ...(musicVideo ? { musicVideo } : {}), ...(lyricModel ? { lyricModel } : {}), ...(sing ? { sing } : {}), ...(ace ? { ace } : {}), ...(addSinger ? { addSinger } : {}), ...(speakingVoice ? { speakingVoice } : {}), ...(avatarBuild ? { avatarBuild } : {}), ...(casting ? { casting } : {}), ...(castingSoundtrack ? { castingSoundtrack } : {}), ...(castingVideo ? { castingVideo } : {}), transcribe, hash: hashCanonical, clock: () => new Date().toISOString() });
  app.use(createAdlibsRouter(lyricModel ? { chat: lyricModel } : {}));
  app.use(createSchoolsRouter(deps.schoolsDataDir ?? BRAIN_DATA_DIR));
  const soundRange = deps.soundRange ?? (config.sampleLibraryRoot ? playableRanges(config.sampleLibraryRoot) : undefined);
  app.use(createTracksRouter({ sectionsBeingSung: (owner, songId) => tasks.sectionsBeingSung(owner, songId), adlibRange: (owner, singerId) => tasks.adlibRange(owner, singerId), ...(soundRange ? { soundRange } : {}) }));
  app.use(createUploadsRouter({ takesDir: config.vocalTakesDir, ffmpegBin: config.ffmpegBin }));
  (app.locals as { tasks?: BackgroundTasks }).tasks = tasks;
  // The storage clean-up (src/retention.ts): started by startServer, not here (tests make apps on their own folders).
  (app.locals as { retention?: StorageRetention }).retention = new StorageRetention({
    store,
    taskFilesDir: config.taskFilesDir,
    vocalTakesDir: config.vocalTakesDir,
    schoolTakesDir: join(deps.schoolsDataDir ?? BRAIN_DATA_DIR, 'school-takes'),
    renders,
    playback,
    dawExports,
    liveEngineKey: ENGINE_KEY,
    now: () => Date.now(),
  });
  app.use(createTasksRouter({ store, tasks, now: () => new Date(), ffmpegBin: config.ffmpegBin }));
  app.use(createVocalFxRouter({ store, ownerOf, takesDir: config.vocalTakesDir, ffmpegBin: config.ffmpegBin }));
  app.use(createMusicVideoRouter({ store, tasks, ownerOf, isAdminRequest: (req) => (demoSecret ? Boolean(req.user) : auth ? Boolean(req.user && isAdmin(req.user.email)) : true) }));
  app.use(createTalentRouter({ store, tasks, ...(userAvatars ? { avatars: userAvatars } : {}), voiceName: (ownerId, singerId) => singerNameOf(config.singersDir, userSingers, ownerId, singerId), ownerOf }));
  app.use(createCastingRouter({ store, tasks, ownerOf, isAdminRequest: (req) => (demoSecret ? Boolean(req.user) : auth ? Boolean(req.user && isAdmin(req.user.email)) : true) }));
  app.use(createLabRouter({ ffmpegBin: config.ffmpegBin, beatThisPython: config.beatThisPython, humLabDir: config.humLabDir }));
  app.use(
    createHumRouter({
      humServiceUrl: config.humServiceUrl,
      amtServiceUrl: config.amtServiceUrl,
      humLabDir: config.humLabDir,
      store,
      ...(titler ? { onPlaceholderTitle: (u: Parameters<SongTitler['name']>[0]) => titler.name(u) } : {}),
      ...(artwork ? { artwork } : {}),
    }),
  );
  app.use(createSoundsRouter({ playback, ...(soundRange ? { soundRange } : {}) }));
  readSingers(config.singersDir); // fail at startup, naming the file, if the singers list is broken
  app.use(createSingersRouter({ dir: config.singersDir, ...(userSingers ? { users: userSingers } : {}), tasks, ...(speakingVoices ? { voices: speakingVoices } : {}) }));
  if (!config.avatarPacksDir) console.warn('[brain] BRAIN_AVATAR_PACKS_DIR not set — Avatars answer 503.');
  if (config.avatarPacksDir && !config.danceClipsDir) console.warn('[brain] BRAIN_DANCE_CLIPS_DIR not set — avatar videos use only the built-in dance moves.');
  app.use(
    createAvatarsRouter({
      ...(avatarPacks ? { packs: avatarPacks } : {}),
      ...(userAvatars ? { avatars: userAvatars } : {}),
      checkSinger: (ownerId, singerId) => void singerVoice(config.singersDir, userSingers, ownerId, singerId),
      findVoice: (ownerId, singerId) => {
        const s = speakingSinger(config.singersDir, userSingers, ownerId, singerId);
        return { name: s.name, description: s.description.trim() ? s.description : null };
      },
      // The casting writer's language model drafts and polishes the singers' backstories.
      ...(lyricModel ? { chat: lyricModel } : {}),
      ...(config.taskFilesDir ? { browserFiles: { cacheDir: join(resolve(config.taskFilesDir), 'live', 'optimized'), ffmpegBin: config.ffmpegBin } } : {}),
      isAdminRequest: (req) => (demoSecret ? Boolean(req.user) : auth ? Boolean(req.user && isAdmin(req.user.email)) : true),
      ...(avatarBuild
        ? { realistic: { library: avatarBuild.library, buildsDir: avatarBuild.filesDir, tasks: { startAvatarBuild: (o: string, d: unknown) => tasks.startAvatarBuild(o, d), get: (o: string, id: string) => store.getTask(o, id) } } }
        : {}),
    }),
  );
  // Melody library edits: loaded now and handed to the generator, so songs use them (a bad file stops the brain).
  const commit = deps.commit;
  const melodyEdits = new MelodyEdits(
    config.melodyEditsPath,
    (edits) => setPrecedentEdits(Object.fromEntries(edits)),
    commit ? (path, message) => commit([path], message) : undefined,
  );
  app.use(createMelodyLibraryRouter({ library: new MelodyLibrary(melodyEdits, deps.melodyLibraryDir) }));
  // Loudness checks (render/loudnessCheck.ts): the song rendered and mastered as export makes it, measured per section.
  const loudnessChecks = renders
    ? new LoudnessChecks({
        renders,
        ffmpegBin: config.ffmpegBin,
        workDir: join(resolve(config.rendersDir), '_checks'),
        mixConfigFor: (overrides, song) => {
          if (!overrides || isEmptyMixOverrides(overrides)) return undefined;
          if (!playback) throw new Error('This song has a Pro-mode mix, but the brain has no mix config (CASPERAKI_MIX_CONFIG).');
          return applyMixOverrides(playback.mixConfig, overrides, song);
        },
        clock: () => new Date().toISOString(),
      })
    : undefined;
  app.use(createLoudnessRouter({ store, ownerOf, checks: loudnessChecks }));
  const assistantEp = assistantEndpoint(config);
  const assistantLlm = deps.assistantLlm ?? (assistantEp ? new OpenAiCompatibleLlm(assistantEp) : undefined);
  app.use(createAssistantRouter({ store, ownerOf, llm: assistantLlm, jobs: { tasks, singers: (owner) => singersOf(config.singersDir, userSingers, owner) }, loudness: loudnessChecks }));
  app.use(createLyricsRouter({ store, ownerOf, model: lyricModel }));
  app.use(createSchoolAssistantRouter({ dataDir: deps.schoolsDataDir ?? BRAIN_DATA_DIR, llm: assistantLlm }));
  // MAKE's helper and writing checks use the model the household chose on Casperaki 64's parent page.
  if (config.parentUrl && !config.helperModelsFile) throw new Error('BRAIN_HELPER_MODELS is not set: with BRAIN_PARENT_URL, MAKE\'s helpers use the household\'s model, from casperaki code\'s config.json (its "models")');
  const makeLlmFor = config.parentUrl && config.helperModelsFile
    ? householdLlm({ models: readHelperModels(config.helperModelsFile), parentUrl: config.parentUrl, own: assistantLlm, fetch: deps.parentFetch })
    : undefined;
  app.use(createMakeAssistantRouter({ llm: assistantLlm, llmFor: makeLlmFor }));
  // MAKE's class plays: a class writes one play together (make/classPlays/). For Casperaki 64's logins (with
  // BRAIN_PARENT_URL) the accounts server and the plays' own database are required.
  if (config.parentUrl && !config.classPlaysDbPath) throw new Error("BRAIN_CLASS_PLAYS_DB is not set: with BRAIN_PARENT_URL, MAKE's class plays are kept in that SQLite file (outside the repository)");
  if (config.classPlaysDbPath && !config.c64Bridge) throw new Error("BRAIN_CLASS_PLAYS_DB needs the MAKE bridge (BRAIN_C64_ACCOUNTS_URL and the rest): class plays ask Casperaki 64's accounts server who is in which class");
  let classPlays: ClassPlays | undefined;
  let pieces: PieceStore | undefined;
  if (config.c64Bridge && config.classPlaysDbPath) {
    const playStore = new ClassPlayStore(openClassPlaysDb(config.classPlaysDbPath));
    // make·words's pieces of app logins and the take-home copies are kept in the same file (make/pieces/store.ts).
    pieces = new PieceStore(playStore.db);
    // From school to home: Casperaki 64's accounts server asks for a pupil's work, copies it into a family's child and
    // shows what a teacher chose, on 127.0.0.1 with the bridge's key (make/schoolWork/internal.ts).
    app.use(createSchoolWorkRouter({ key: config.c64Bridge.key, songs: store, pieces, plays: playStore, renders, artwork }));
    disposers.push(() => { try { playStore.close(); } catch { /* best effort */ } });
    const plays = new ClassPlays(playStore, deps.c64Accounts ?? accountsAt(config.c64Bridge.accountsUrl));
    classPlays = plays;
    // A deleted class takes its plays with it: checked a minute after start (the accounts server may start after this
    // brain) and then every day.
    const sweep = () => plays.sweepDeletedClasses().then(
      (n) => n && console.log(`[class-plays] deleted the plays of ${n} deleted class${n === 1 ? '' : 'es'}`),
      (e: Error) => console.error('[class-plays] could not check for deleted classes:', e.message),
    );
    const firstSweep = setTimeout(sweep, 60_000);
    const sweepTimer = setInterval(sweep, 24 * 60 * 60 * 1000);
    firstSweep.unref();
    sweepTimer.unref();
    disposers.push(() => { clearTimeout(firstSweep); clearInterval(sweepTimer); });
  } else console.warn('[brain] BRAIN_CLASS_PLAYS_DB (with the MAKE bridge) not set — class plays answer 503.');
  app.use(createClassPlaysRouter({ plays: classPlays, llmFor: makeLlmFor ?? (async () => assistantLlm) }));
  app.use(createPiecesRouter({ pieces }));
  app.use(createRhymeRouter());
  app.use(createSyllableRouter());
  app.use(createMakeCheckRouter({ llm: assistantLlm, llmFor: makeLlmFor }));
  app.use(createVideoRouter({ store, videos, ownerOf }));
  app.use(
    createPatternsRouter({
      store,
      playback,
      isAdminRequest: (req) => (demoSecret ? Boolean(req.user) : auth ? Boolean(req.user && isAdmin(req.user.email)) : true),
      reviewerOf: (req) => req.user?.email ?? 'local-dev',
      ...(commit
        ? {
            publishLibrary: (approved: ReadonlySet<string>, message: string) => {
              const dirs = deps.patternLibraryDirs ?? PATTERN_LIBRARY_DIRS;
              const changes = exportApprovedPatterns(approved, { dirs });
              commit([dirs.drums, dirs.bass, dirs.authored], changes.length ? `${message}\n\n${changes.join('\n')}` : message);
              return changes;
            },
          }
        : {}),
    }),
  );
  app.use(
    createSuggestionsRouter({
      store,
      mixConfig: playback,
      isAdminRequest: (req) => (demoSecret ? Boolean(req.user) : auth ? Boolean(req.user && isAdmin(req.user.email)) : true),
      authorOf: (req) => req.user?.email ?? 'local-dev',
    }),
  );
  app.use(createRendersRouter({ artifactPath: config.renderArtifactPath }));
  // Browsing the catalog is for admins (it lists source library / preset
  // names). Single-entry lookups stay open: the editor needs them.
  app.use(
    createCatalogRouter({
      canBrowse: (req) => (demoSecret ? Boolean(req.user) : auth ? Boolean(req.user && isAdmin(req.user.email)) : true),
    }),
  );

  // Unknown /api routes answer JSON 404 rather than falling into the SPA.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  // Casperaki 64's public site moved to its own host (casperaki64.com, owner 2026-12-28): /c64 and everything under it
  // go there for good, keeping the rest of the address.
  if (process.env.BRAIN_C64_DIST_DIR) throw new Error('BRAIN_C64_DIST_DIR is no longer used: Casperaki 64\'s site is served on its own host. Set BRAIN_C64_URL (https://casperaki64.com) instead.');
  if (config.c64Url) {
    const to = config.c64Url.replace(/\/$/u, '');
    app.use('/c64', (req, res) => {
      const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      res.redirect(301, `${to}${req.path}${query}`);
    });
  }

  if (config.webDistDir) {
    const dist = resolve(config.webDistDir);
    const indexHtml = join(dist, 'index.html');
    readFileSync(indexHtml); // fail at startup, naming the path, if the web build is missing
    // Same cross-origin isolation headers the Vite dev/preview servers send
    // (the in-browser WASM engine pages need SharedArrayBuffer).
    app.use((req, res, next) => {
      if (isolatedPage(req.path)) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
      }
      next();
    });
    // Vite's /assets/ files carry a content hash in their names: cache them for
    // good. Everything else (the engine .wasm, worklet, workers, engine driver,
    // images) keeps its name across builds: revalidate every time (ETag), or a
    // browser runs a stale engine against new code.
    app.use(
      express.static(dist, {
        index: false,
        setHeaders: (res, path) => {
          res.setHeader('cache-control', path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('cache-control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  // Expose owned-resource cleanup so startServer().stop() can dispose the
  // sqlite handles (checkpointing WAL) and the purge interval on shutdown.
  (app.locals as { dispose?: () => void }).dispose = () => {
    for (const d of disposers.splice(0)) d();
  };

  return app;
}

export function startServer(): { stop: () => Promise<void> } {
  const config = loadConfig();
  // The lesson songs' sung takes must be in the takes folder before anyone plays a lesson.
  installSchoolTakes(BRAIN_DATA_DIR, config.vocalTakesDir);
  const app = createApp(config, { commit: commitAndPush });
  const server = app.listen(config.port, config.host, () => {
    console.log(`[brain] listening on http://${config.host}:${config.port}`);
  });
  (app.locals as { artworkTasks?: ArtworkTasks }).artworkTasks?.resumeAll();
  (app.locals as { tasks?: BackgroundTasks }).tasks?.resumeAll();
  // After resumeAll: the tasks it starts again are running, so their folders and takes stay.
  const retention = (app.locals as { retention?: StorageRetention }).retention!;
  const swept = retention.start();
  console.log(`[retention] start-up sweep deleted: ${Object.entries(swept).filter(([k]) => k !== 'walBusy').map(([k, v]) => `${k} ${String(v)}`).join(', ')}`);
  return {
    stop: () =>
      new Promise<void>((resolvePromise, reject) => {
        server.close((err) => {
          retention.stop();
          (app.locals as { dispose?: () => void }).dispose?.();
          if (err) reject(err);
          else resolvePromise();
        });
      }),
  };
}

/** Playback forwarded to another brain (BRAIN_PLAYBACK_FROM with BRAIN_PLAYBACK_KEY), when set; refuses settings
 *  that do not go together. */
function playbackRemote(config: BrainConfig, deps: CreateAppDeps): RemotePlayback | undefined {
  const { playbackFrom: from, playbackKey: key } = config;
  if (from && !key) throw new Error('BRAIN_PLAYBACK_FROM needs BRAIN_PLAYBACK_KEY (the key the brain at that address accepts): set both or neither.');
  if (!from) {
    if (key && !config.sampleLibraryRoot && !deps.playback) {
      throw new Error('BRAIN_PLAYBACK_KEY without BRAIN_PLAYBACK_FROM serves playback to other brains, which needs this brain\'s sample library (CASPERAKI_SAMPLE_LIBRARY_ROOT).');
    }
    return undefined;
  }
  if (config.sampleLibraryRoot || deps.playback) {
    throw new Error('BRAIN_PLAYBACK_FROM and CASPERAKI_SAMPLE_LIBRARY_ROOT are both set: playback is either forwarded to another brain or made with this brain\'s sample library, not both.');
  }
  return new RemotePlayback({ baseUrl: from, key: key! });
}

function requireMixConfig(path: string | undefined): string {
  if (!path) throw new Error('CASPERAKI_MIX_CONFIG is required for in-browser playback (path to casperaki_engine/config/mix-config.json)');
  return resolve(path);
}

/** The assistant's endpoint when both its URL and model are set; one without the other is a configuration error. */
function assistantEndpoint(config: BrainConfig): LlmEndpoint | undefined {
  const { assistantLlmUrl: baseUrl, assistantLlmModel: model, assistantLlmKey: apiKey, assistantLlmThinkingSwitch: thinkingSwitch } = config;
  if (!baseUrl && !model) return undefined;
  if (!baseUrl || !model) throw new Error('ASSISTANT_LLM_URL and ASSISTANT_LLM_MODEL must be set together (brain.env).');
  return { baseUrl, model, thinkingSwitch, ...(apiKey ? { apiKey } : {}) };
}

