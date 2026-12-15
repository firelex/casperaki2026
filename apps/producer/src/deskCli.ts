// The desk from the command line (apps/producer/package.json):
//
//   pnpm -C apps/producer desk start --slug <slug> --song <songId> --brief "<text>"
//       makes a new episode folder under PRODUCER_OUT_DIR, opens the Studio on the starting song, starts the recording
//       and the desk (port 16590), prints the folder; runs until the producer calls finish
//   pnpm -C apps/producer desk start --slug <slug> --route <route.json> --brief "<text>"
//       the same, following a route (from the route CLI; test brain only): copies the route into the episode folder,
//       clears the test brain's earlier rehearsal and episode projects and the route's template, opens an empty song
//       in the finished song's style, key and tempo, and starts the desk on it; the route's first step is New song
//   pnpm -C apps/producer desk resume <episodeDir>
//       reopens the log's song in a new Studio, records into a new recording folder and goes on with the log (and the
//       episode's route, if it has one); prints the mutes and solos the reload lost
//   pnpm -C apps/producer desk tools | persona | status | route
//       prints what the desk's GET route answers
//   pnpm -C apps/producer do <tool> '<json args>'
//       carries out one tool at the running desk and prints its outcome as JSON; exit 1 when the desk answers an error

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join } from 'node:path';

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';

import { brainClient, cookieOf } from './brainClient.js';
import { loadConfig } from './config.js';
import { installCursor } from './cursor.js';
import { DESK_PORT, startDesk } from './desk.js';
import { newEpisodeDir } from './episode.js';
import { performTool } from './perform.js';
import { perform } from './player.js';
import { allowDownloads, EXPORT_DIR, waitForExport } from './exportFile.js';
import { startRecording } from './recorder.js';
import { pageCall, pageTaskMessages, prepareStart, recordProject, requireTestBrain } from './route/rehearse.js';
import { EPISODE_ROUTE_FILE, episodeRoute, loadRoute, type DeskRoute } from './route/session.js';
import { lastFinishedStep, logFile } from './sessionLog.js';
import { openStudio, type Studio } from './studio.js';

const BRIEF_FILE = 'brief.txt';
/** The route an episode follows, copied into its folder (with the finished song beside it) so a resume has it. */
const ROUTE_FILE = EPISODE_ROUTE_FILE;
const FINISHED_FILE = 'finished-song.json';
const SETTLE_MS = 60_000;
const CONNECT_TIMEOUT_MS = 5000;

function usage(): never {
  throw new Error(
    'Usage: desk start --slug <slug> (--song <songId> | --route <route.json>) --brief "<text>" | desk resume <episodeDir> | desk tools|persona|status|route | do <tool> \'<json args>\'',
  );
}

function flag(argv: readonly string[], name: string): string {
  const i = argv.indexOf(`--${name}`);
  const v = i < 0 ? undefined : argv[i + 1];
  if (v === undefined || v.trim() === '') throw new Error(`desk: --${name} is required`);
  return v;
}

/** One request to the running desk, with no time limit (a tool such as wait_for_jobs can take many minutes). */
function deskRequest(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      { host: '127.0.0.1', port: DESK_PORT, method, path, headers: data === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      },
    );
    // Only the connection has a time limit (here, a port nobody listens on can hang instead of being refused).
    req.on('socket', (socket) => {
      const timer = setTimeout(() => req.destroy(new Error(`no connection within ${CONNECT_TIMEOUT_MS} ms`)), CONNECT_TIMEOUT_MS);
      socket.once('connect', () => clearTimeout(timer));
    });
    req.on('error', (err) => reject(new Error(`The desk at 127.0.0.1:${DESK_PORT} did not answer (is it started?): ${err.message}`, { cause: err })));
    if (data !== undefined) req.write(data);
    req.end();
  });
}

/** The next free recording folder of an episode: recording-1, recording-2, … (one per desk run). */
function nextRecordingDir(episodeDir: string): string {
  for (let n = 1; ; n++) {
    const dir = join(episodeDir, `recording-${n}`);
    if (!existsSync(dir)) return dir;
  }
}

/** The page's song as saved: its project, song and mix (what finish compares with the route's finished song). */
async function savedSong(studio: Studio): Promise<{ projectId: string; song: Song; mix: MixOverrides | null }> {
  const { songId } = await studio.snapshot();
  const saved = await pageCall<{ song: Song; project: { projectId: string; mixOverrides: MixOverrides | null } }>(studio, 'GET', `/api/projects/${encodeURIComponent(songId)}`);
  return { projectId: saved.project.projectId, song: saved.song, mix: saved.project.mixOverrides };
}

/**
 * Opens the Studio (on `start.songId` for a new session; on an empty song ready for the route's New song for a new
 * session with a route), runs the desk on the episode folder until finish, then closes.
 */
async function runDesk(episodeDir: string, brief: string, start: { songId?: string; newRoute?: true }, route: DeskRoute | undefined): Promise<void> {
  const cfg = loadConfig();
  const studio = await openStudio(cfg, { headless: true });
  try {
    // tsx compiles this program with esbuild's keepNames, which wraps named functions in a call to a `__name` helper;
    // functions sent to the page (the cursor's) carry those calls, so the page gets the same helper.
    const nameHelper = "globalThis.__name = (fn, value) => Object.defineProperty(fn, 'name', { value, configurable: true });";
    await studio.page.evaluateOnNewDocument(nameHelper);
    await studio.page.evaluate(nameHelper);
    await installCursor(studio.page);
    // A route is followed on the test brain only: New song and the saved songs make and change projects there.
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    if (route !== undefined) requireTestBrain((await brain.songsDb()).path);
    if (start.newRoute === true) {
      if (route === undefined) throw new Error('runDesk: a new route session needs its route');
      await prepareStart(studio, brain, { final: route.finished.song, templateProjectId: route.templateProjectId, finishedProjectId: route.projectId, title: `Episode start ${new Date().toISOString()}` });
    } else if (start.songId !== undefined) {
      await studio.openSong(start.songId);
      await studio.waitSettled(SETTLE_MS);
    }
    const recordingDir = nextRecordingDir(episodeDir);
    // export_audio downloads the mix here (the episode's media, never committed).
    const exportDir = join(episodeDir, EXPORT_DIR);
    mkdirSync(exportDir, { recursive: true });
    await allowDownloads(studio, exportDir);
    const desk = await startDesk(
      {
        studio,
        brain,
        // The project New song makes is recorded on the test brain, so the next rehearsal or episode clears it.
        perform: async (deps, name, args) => {
          const outcome = await performTool(deps, name, args);
          if (route !== undefined && name === 'new_song' && outcome.kind === 'done') recordProject((await savedSong(studio)).projectId);
          return outcome;
        },
        savedSong: () => savedSong(studio),
        exportedFile: (sinceMs) => waitForExport(exportDir, sinceMs),
        taskMessages: () => pageTaskMessages(studio),
        player: perform,
        now: () => Date.now(),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        startRecording: async () => {
          const rec = await startRecording(studio, recordingDir);
          return { dir: recordingDir, stop: () => rec.stop(), audioProblem: () => rec.audioProblem() };
        },
      },
      { episodeDir, brief, port: DESK_PORT, ...(route === undefined ? {} : { route }) },
    );
    console.log(`episode folder: ${episodeDir}`);
    console.log(`desk: ${desk.url} (recording into ${recordingDir})`);
    if (route !== undefined) console.log(`route: ${route.steps.length} steps to the finished project ${route.projectId} (desk route)`);
    await desk.finished;
    await desk.close();
    console.log(`finished: ${episodeDir}`);
  } finally {
    await studio.close();
  }
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === 'start') {
    const brief = flag(rest, 'brief');
    const slug = flag(rest, 'slug');
    const hasRoute = rest.includes('--route');
    if (hasRoute === rest.includes('--song')) throw new Error('desk start: give either --song <songId> or --route <route.json>');
    const routeFile = hasRoute ? flag(rest, 'route') : undefined;
    // Read (and checked) before the episode folder is made.
    const route = routeFile === undefined ? undefined : loadRoute(routeFile);
    const cfg = loadConfig();
    const episodeDir = newEpisodeDir(cfg.outRoot, new Date(), slug);
    writeFileSync(join(episodeDir, BRIEF_FILE), brief);
    if (routeFile !== undefined) {
      copyFileSync(routeFile, join(episodeDir, ROUTE_FILE));
      copyFileSync(join(dirname(routeFile), FINISHED_FILE), join(episodeDir, FINISHED_FILE));
      await runDesk(episodeDir, brief, { newRoute: true }, route);
    } else {
      await runDesk(episodeDir, brief, { songId: flag(rest, 'song') }, undefined);
    }
  } else if (command === 'resume') {
    const episodeDir = rest[0] ?? usage();
    if (!existsSync(logFile(episodeDir))) throw new Error(`desk resume: ${episodeDir} has no session log`);
    const brief = readFileSync(join(episodeDir, BRIEF_FILE), 'utf8');
    const last = lastFinishedStep(episodeDir);
    console.log(`resuming after step ${last === undefined ? 'none' : `${last.index + 1} (${JSON.stringify(last.entry)})`}`);
    // The desk reopens the log's song itself.
    await runDesk(episodeDir, brief, {}, episodeRoute(episodeDir));
  } else if (command === 'tools' || command === 'persona' || command === 'status' || command === 'route') {
    const { status, text } = await deskRequest('GET', `/${command}`);
    const json = JSON.parse(text) as { prompt?: string };
    console.log(command === 'persona' && status === 200 ? json.prompt : JSON.stringify(json, null, 2));
    if (status !== 200) process.exitCode = 1;
  } else if (command === 'do') {
    const [tool, json] = rest;
    if (tool === undefined || json === undefined) usage();
    const { status, text } = await deskRequest('POST', '/tool', { name: tool, args: JSON.parse(json) as unknown });
    console.log(text);
    if (status !== 200) process.exitCode = 1;
  } else {
    usage();
  }
}

// `pnpm desk -- start …` hands the script a literal "--": it separates pnpm's arguments from the script's.
main(process.argv.slice(2).filter((a) => a !== '--')).catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
