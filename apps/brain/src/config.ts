// apps/brain — typed config parsed from process.env.
//
// Single source of truth for environment-driven settings. `loadConfig`
// returns a fully-typed, validated object; callers never read
// process.env directly. Defaults are spelled out below; required values
// (none today) would throw via Zod.

import { z } from 'zod';

import { accountsFromEnv, type AccountsConfig } from './auth/accounts.js';
import { c64BridgeFromEnv, type C64BridgeConfig } from './auth/c64Bridge.js';

const ConfigSchema = z.object({
  port: z.coerce.number().int().positive().default(16500),
  host: z.string().default('127.0.0.1'),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // SQLite catalog path; defaults to a per-app data dir under the cwd
  // until @teamsuzie/db-sqlite wiring lands.
  catalogPath: z.string().default('./data/catalog.sqlite'),
  // Slice songs store. `':memory:'` is a valid value (used by tests).
  songsDbPath: z.string().default('./data/songs.sqlite'),
  // Local dev render artifact path. The native engine-spike harness drops
  // a multi-segment Drums+Bass+Keys+Pad WAV here (see docs/53z / docs/54c).
  // The /api/renders/latest endpoint surfaces metadata + bytes from this
  // single file. Browser-triggered native rendering is intentionally NOT
  // wired through the brain yet — this is a dev/local bridge only.
  renderArtifactPath: z.string().default('../engine-spike/out/brain-roundtrip/out.wav'),
  // --- Auth (OIDC client) ---
  sessionSecret: z.string().default(''),
  /** Fake sign-in with one fixed demo account (src/auth/demoAuth.ts) instead of OIDC: '1' for anyone, 'gateway' only
   *  for visitors the gateway names as signed in (X-Gateway-Login), so the site itself can be public. */
  demoLogin: z
    .enum(['0', '1', 'gateway'])
    .default('0')
    .transform((v) => (v === '0' ? false : v === '1' ? ('open' as const) : ('gateway' as const))),
  /** Trust the login a gateway in front names (X-Gateway-Login) instead of OIDC (src/auth/gatewayAuth.ts): '1' only
   *  for Casperaki 64 on one computer, behind its stand-in gateway. */
  gatewayLogin: z
    .enum(['0', '1'])
    .default('0')
    .transform((v) => v === '1'),
  authDbPath: z.string().default('./data/auth.sqlite'),
  webOrigin: z.string().default('http://localhost:5173'),
  oidcIssuerUrl: z.string().optional(),
  oidcClientId: z.string().optional(),
  oidcClientSecret: z.string().optional(),
  oidcRedirectUri: z.string().default('http://localhost:16500/api/auth/callback'),
  oidcResource: z.string().default('http://localhost:16500'),
  // Where /login sends the user when no (valid, same-origin) return_to is
  // given. Falls back to `${webOrigin}/` in the route when unset.
  postLoginDefault: z.string().optional(),
  // --- Per-song server-side rendering (see src/render/renderService.ts) ---
  // Rendering is enabled only when the sample library root is set; every
  // other path has a repo-relative default (cwd = apps/brain).
  rendersDir: z.string().default('./data/renders'),
  renderEmitScript: z.string().default('../engine-spike/scripts/emit-brain-roundtrip.mjs'),
  renderBin: z.string().default('../web/wasm/engine/build/casperaki_render'),
  /** The singers (the vocals service's voices folder, with singers.json). */
  singersDir: z.string().default('../models/services/vocals/voices'),
  /** Add a singer: where the singers users add from their own recordings are kept, outside git
   *  (<dir>/<owner>/singers.json and a folder per singer; src/singers/userSingers.ts). Required to add singers, with
   *  VOCALS_SERVICE_URL and BRAIN_TASK_FILES_DIR; unset → Add a singer answers 503 naming the settings and only the
   *  built-in singers are listed. */
  singersDataDir: z.string().min(1).optional(),
  /** Avatars: the Character Studio part packs (a folder per pack with its manifest.json; outside git, the packs'
   *  licence is unknown). Avatars need it and BRAIN_SINGERS_DATA_DIR (where each user's avatars are kept); unset →
   *  the avatar routes answer 503 naming it. */
  avatarPacksDir: z.string().min(1).optional(),
  /** Avatar videos: a folder of Mixamo dance clips (FBX; outside git, Adobe's terms forbid passing the files on) the
   *  dancers mix in with the built-in moves. Unset → only the built-in moves. */
  danceClipsDir: z.string().min(1).optional(),
  actingClipsDir: z.string().min(1).optional(),
  /** Casting soundtracks' music: "Poised and Ready.mp3" and "The Grand Entrance.mp3". */
  castingMusicDir: z.string().min(1).optional(),
  /** Showcase's press downloads (the music videos), served at /api/showcase/files/<name>. */
  showcaseDir: z.string().min(1).optional(),
  /** Casting videos: the casting clips (a folder of Mixamo FBX files per kind: walk, sitting-talking, ...), the sets'
   *  Poly Haven furniture and HDRI, and the four judges' people (<id>.vrm). All three (with BRAIN_TASK_FILES_DIR,
   *  BRAIN_SINGERS_DATA_DIR and BRAIN_AVATAR_PACKS_DIR) or casting videos answer 503. */
  castingClipsDir: z.string().min(1).optional(),
  castingAssetsDir: z.string().min(1).optional(),
  judgesVrmDir: z.string().min(1).optional(),
  renderStubSamplesDir: z.string().default('../engine-spike/samples'),
  sampleLibraryRoot: z.string().optional(),
  renderMix: z.enum(['0', '1']).default('1').transform((v) => v === '1'),
  ffmpegBin: z.string().default('ffmpeg'),
  /** The engine's mastering CLI (casperaki_master, the JUCE-free port of the legacy
   *  mastering; docs/67 #1) that masters exports. */
  masteringBin: z.string().default('../web/wasm/engine/build/casperaki_master'),
  /** Genre recipes' mastering references (<name>.json, in the repo). */
  masteringReferencesDir: z.string().default('./data/mastering-references'),
  // --- In-browser playback (docs/60) ---
  playbackDir: z.string().default('./data/playback'),
  sampleCacheDir: z.string().default('./data/sample-cache'),
  /** Edits of the melody library's entries (Melodies page), a JSON file outside the repo; required in production. */
  melodyEditsPath: z.string().default('./data/melody-edits.json'),
  /** casperaki_engine/config/mix-config.json; required for in-browser playback. */
  mixConfigPath: z.string().optional(),
  /** Playback from another brain (src/render/remotePlayback.ts): that brain's base URL (e.g. datigator's brain). Set
   *  with BRAIN_PLAYBACK_KEY and without CASPERAKI_SAMPLE_LIBRARY_ROOT, this brain forwards the in-browser playback
   *  routes there. Unset: playback is this brain's own (or off without a sample library). */
  playbackFrom: z.string().url().optional(),
  /** The key between two brains for playback (X-Casperaki-Playback-Key). With BRAIN_PLAYBACK_FROM: the key this brain
   *  sends. Alone (on the brain with the sample library): the key other brains must send to get POST /api/playback,
   *  samples and stubs without a sign-in. Kept in brain.env, never in git. */
  playbackKey: z.string().min(32, 'BRAIN_PLAYBACK_KEY must be at least 32 characters (a long random key)').optional(),
  // --- Music videos (src/video/) ---
  /** Python of the Beat This! environment (hum lab beat tracking). */
  beatThisPython: z.string().min(1).optional(),
  /** Where the hum lab keeps recordings sent with a meant tempo (test data for apps/models/hum-beats). */
  humLabDir: z.string().min(1).optional(),
  /** Hum to song: the transcription service ("hum": POST /transcribe) and the melody completion service ("amt":
   *  POST /complete), as base URLs. Unset → /api/hum answers 503 naming the setting. */
  humServiceUrl: z.string().url().optional(),
  amtServiceUrl: z.string().url().optional(),
  /** The directory audio clips on vocal tracks (sung takes) are read from by the lowering. */
  vocalTakesDir: z.string().min(1).optional(),
  /** Sing: the vocals service (svc-vocals on the serving harness) as a base URL, and the directory the brain keeps
   *  each task's step files in (<dir>/<task id>/). Unset → Sing answers 503 naming the setting. */
  vocalsServiceUrl: z.string().url().optional(),
  /** Singers' speaking voices (and casting's speech): the speech service (svc-speech, Breeze TTS 2) as a base URL.
   *  Unset → making speaking voices answers 503 naming it, and Add a singer makes none. */
  speechServiceUrl: z.string().url().optional(),
  /** Realistic avatars: the avatar builder (apps/models/services/avatar-builder) and its curated library. */
  avatarBuilderUrl: z.string().url().optional(),
  avatarLibraryFile: z.string().min(1).optional(),
  taskFilesDir: z.string().min(1).optional(),
  /** ACE layer: the ace service (svc-ace, the ace-layer adapter on the serving harness) as a base URL. Needs
   *  BRAIN_TASK_FILES_DIR, BRAIN_VOCAL_TAKES_DIR and per-song rendering. Unset → ACE layer answers 503. */
  aceServiceUrl: z.string().url().optional(),
  /** The AI songwriter: ACE Music Flash on the Spark, reached through an ssh tunnel (deploy/datigator/start.sh), as a
   *  base URL. Unset → New song's Creativity "AI" answers 503. */
  aceMusicUrl: z.string().url().optional(),
  /** Song artwork: the image service (svc-artwork, small-sd on the serving harness) and the directory the pictures
   *  are kept in. Both or neither (without them songs get no artwork). */
  artworkServiceUrl: z.string().url().optional(),
  /** Music Flamingo, the music-listening model the casting judges hear the song through (on the head Spark,
   *  apps/models/services/music-flamingo). Unset → castings answer 503. */
  musicListeningUrl: z.string().url().optional(),
  artworkDir: z.string().min(1).optional(),
  /** The song assistant's model: an OpenAI-compatible endpoint with tool calling (both or neither). */
  assistantLlmUrl: z.string().url().optional(),
  assistantLlmModel: z.string().min(1).optional(),
  assistantLlmKey: z.string().min(1).optional(),
  /** How the model is asked not to reason first (owner, 2026-12-28: no reasoning in any of the app's model calls, or as
   *  little as the model allows): "deepseek" sends DeepSeek's chat-template switch (thinking: false); "low" sends
   *  reasoning_effort "low" (Mistral on vLLM: it refuses the chat-template switch and has no "off", and "low" is its
   *  least); "none" sends nothing. */
  assistantLlmThinkingSwitch: z.enum(['deepseek', 'low', 'none']).default('deepseek'),
  /** Frames the video renderer draws in parallel (default: the engine's, 8). */
  videoRenderConcurrency: z.coerce.number().int().positive().optional(),
  // --- Production web serving ---
  // When set, the brain serves the built web app (apps/web/dist) at / with
  // an SPA fallback, so one origin carries both the UI and /api.
  webDistDir: z.string().optional(),
  /** Where Casperaki 64's public site is (https://casperaki64.com): /c64 and everything under it go there for good
   *  (owner, 2026-12-28: casperaki64.com is the site's own host). */
  c64Url: z.string().url().optional(),
  // --- Casperaki 64's console (routes/musicCodeConsole.ts) ---
  // The key casperaki code's server sends with a console song (its config's studio.keyFile holds the same text).
  // Unset: console songs answer 503. Kept in brain.env, never in git.
  /** Casperaki 64's parent server (its time limits and on/off switches for MAKE: src/routes/parent.ts), e.g.
   *  http://127.0.0.1:8809 on datigator. Unset: /api/parent/ answers 503 and MAKE's pages stay covered. */
  parentUrl: z.string().url().optional(),
  /** The helper models the household can choose between (owner, 2026-12-28): casperaki code's config.json ("models"),
   *  so MAKE's helper and writing checks use the model the parents chose (src/assistant/helperModels.ts). Required with
   *  BRAIN_PARENT_URL: on Casperaki 64, every helper follows the parents' choice. */
  helperModelsFile: z.string().min(1).optional(),
  /** MAKE's class plays (src/make/classPlays/): the SQLite file the plays are kept in (outside the repository). They
   *  ask Casperaki 64's accounts server (the MAKE bridge's BRAIN_C64_ACCOUNTS_URL) which class a pupil (p.<username>)
   *  or teacher (t.<id>) login is in and who is in a class, so they need the bridge. Required with BRAIN_PARENT_URL (a
   *  brain for Casperaki 64's logins); unset elsewhere, the class-play routes answer 503 naming it. */
  classPlaysDbPath: z.string().min(1).optional(),
  consoleKey: z.string().min(32, 'BRAIN_CONSOLE_KEY must be at least 32 characters (a long random key)').optional(),
  // How long making a console song's sound may take (waiting for other renders included) before it is stopped.
  consoleRenderTimeoutSec: z.coerce.number().int().positive().default(120),
  // --- Admins ---
  // Comma-separated sign-in emails that may browse the sound catalog (it
  // shows the source library / preset names). Unset = nobody.
  adminEmails: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)),
});

export type BrainConfig = z.infer<typeof ConfigSchema> & {
  /** The MAKE bridge for Casperaki 64's app accounts (src/auth/c64Bridge.ts: BRAIN_C64_ACCOUNTS_URL,
   *  BRAIN_C64_BRIDGE_KEY, BRAIN_C64_CLIENT_IP, BRAIN_C64_URL), or null without it. */
  c64Bridge: C64BridgeConfig | null;
  /** casperaki.com's own accounts (src/auth/accounts.ts: BRAIN_ACCOUNTS=1, with the bridge's settings), or null. */
  accounts: AccountsConfig | null;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BrainConfig {
  if (env.NODE_ENV === 'production' && !env.SESSION_SECRET) {
    throw new Error('SESSION_SECRET is required in production');
  }
  if (env.NODE_ENV === 'production' && !env.BRAIN_MELODY_EDITS_PATH) {
    throw new Error('BRAIN_MELODY_EDITS_PATH is required in production (edits of the melody library)');
  }
  if (env.NODE_ENV === 'production' && !env.CASPERAKI_SAMPLE_LIBRARY_ROOT) {
    throw new Error('CASPERAKI_SAMPLE_LIBRARY_ROOT is required in production (per-song rendering)');
  }
  const c64Bridge = c64BridgeFromEnv(env);
  const accounts = accountsFromEnv(env, c64Bridge);
  const parsed = ConfigSchema.parse({
    port: env.BRAIN_PORT,
    host: env.BRAIN_HOST,
    logLevel: env.BRAIN_LOG_LEVEL,
    catalogPath: env.BRAIN_CATALOG_PATH,
    songsDbPath: env.BRAIN_SONGS_DB_PATH,
    renderArtifactPath: env.BRAIN_RENDER_ARTIFACT_PATH,
    sessionSecret: env.SESSION_SECRET,
    authDbPath: env.BRAIN_AUTH_DB_PATH,
    webOrigin: env.WEB_ORIGIN,
    oidcIssuerUrl: env.OIDC_ISSUER_URL,
    oidcClientId: env.OIDC_CLIENT_ID,
    oidcClientSecret: env.OIDC_CLIENT_SECRET,
    oidcRedirectUri: env.OIDC_REDIRECT_URI,
    oidcResource: env.OIDC_RESOURCE,
    postLoginDefault: env.OIDC_POST_LOGIN_DEFAULT,
    rendersDir: env.BRAIN_RENDERS_DIR,
    renderEmitScript: env.BRAIN_RENDER_EMIT_SCRIPT,
    renderBin: env.BRAIN_RENDER_BIN,
    singersDir: env.BRAIN_SINGERS_DIR,
    singersDataDir: env.BRAIN_SINGERS_DATA_DIR || undefined,
    avatarPacksDir: env.BRAIN_AVATAR_PACKS_DIR || undefined,
    danceClipsDir: env.BRAIN_DANCE_CLIPS_DIR || undefined,
    actingClipsDir: env.BRAIN_ACTING_CLIPS_DIR || undefined,
    castingMusicDir: env.BRAIN_CASTING_MUSIC_DIR || undefined,
    showcaseDir: env.BRAIN_SHOWCASE_DIR || undefined,
    castingClipsDir: env.BRAIN_CASTING_CLIPS_DIR || undefined,
    castingAssetsDir: env.BRAIN_CASTING_ASSETS_DIR || undefined,
    judgesVrmDir: env.BRAIN_JUDGES_VRM_DIR || undefined,
    renderStubSamplesDir: env.BRAIN_RENDER_STUB_SAMPLES_DIR,
    sampleLibraryRoot: env.CASPERAKI_SAMPLE_LIBRARY_ROOT,
    renderMix: env.BRAIN_RENDER_MIX,
    ffmpegBin: env.FFMPEG_BIN,
    masteringBin: env.BRAIN_MASTERING_BIN,
    masteringReferencesDir: env.BRAIN_MASTERING_REFERENCES_DIR,
    playbackDir: env.BRAIN_PLAYBACK_DIR,
    sampleCacheDir: env.BRAIN_SAMPLE_CACHE_DIR,
    melodyEditsPath: env.BRAIN_MELODY_EDITS_PATH,
    mixConfigPath: env.CASPERAKI_MIX_CONFIG,
    playbackFrom: env.BRAIN_PLAYBACK_FROM || undefined,
    playbackKey: env.BRAIN_PLAYBACK_KEY || undefined,
    webDistDir: env.BRAIN_WEB_DIST_DIR,
    c64Url: env.BRAIN_C64_URL || undefined,
    beatThisPython: env.BEAT_THIS_PYTHON || undefined,
    humLabDir: env.BRAIN_HUM_LAB_DIR || undefined,
    humServiceUrl: env.HUM_SERVICE_URL || undefined,
    amtServiceUrl: env.AMT_SERVICE_URL || undefined,
    vocalTakesDir: env.BRAIN_VOCAL_TAKES_DIR || undefined,
    vocalsServiceUrl: env.VOCALS_SERVICE_URL || undefined,
    speechServiceUrl: env.SPEECH_SERVICE_URL || undefined,
    avatarBuilderUrl: env.AVATAR_BUILDER_URL || undefined,
    avatarLibraryFile: env.AVATAR_LIBRARY_FILE || undefined,
    taskFilesDir: env.BRAIN_TASK_FILES_DIR || undefined,
    aceServiceUrl: env.ACE_SERVICE_URL || undefined,
    aceMusicUrl: env.ACE_MUSIC_URL || undefined,
    artworkServiceUrl: env.ARTWORK_SERVICE_URL || undefined,
    musicListeningUrl: env.MUSIC_LISTENING_URL || undefined,
    artworkDir: env.BRAIN_ARTWORK_DIR || undefined,
    assistantLlmUrl: env.ASSISTANT_LLM_URL || undefined,
    assistantLlmModel: env.ASSISTANT_LLM_MODEL || undefined,
    assistantLlmKey: env.ASSISTANT_LLM_KEY || undefined,
    assistantLlmThinkingSwitch: env.ASSISTANT_LLM_THINKING_SWITCH || undefined,
    videoRenderConcurrency: env.VIDEO_RENDER_CONCURRENCY || undefined,
    parentUrl: env.BRAIN_PARENT_URL || undefined,
    helperModelsFile: env.BRAIN_HELPER_MODELS || undefined,
    classPlaysDbPath: env.BRAIN_CLASS_PLAYS_DB || undefined,
    consoleKey: env.BRAIN_CONSOLE_KEY || undefined,
    consoleRenderTimeoutSec: env.BRAIN_CONSOLE_RENDER_TIMEOUT_SEC || undefined,
    adminEmails: env.BRAIN_ADMIN_EMAILS,
    demoLogin: env.BRAIN_DEMO_LOGIN || undefined,
    gatewayLogin: env.BRAIN_GATEWAY_LOGIN || undefined,
  });
  return { ...parsed, c64Bridge, accounts };
}

/** OIDC is "configured" only when issuer + client id/secret are all present. */
export function oidcConfigured(c: BrainConfig): boolean {
  return Boolean(c.oidcIssuerUrl && c.oidcClientId && c.oidcClientSecret);
}
