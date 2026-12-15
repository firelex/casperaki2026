// The producer desk: a small local HTTP server (127.0.0.1 only) that holds the Studio, its one continuous recording and
// the session log. Whoever is the producer (a Claude Code session through deskCli.ts while we test; later Claude through
// the Messages API) calls its tools; the desk carries each one out on the real Studio, logs it, and marks the stretches
// of the recording that show something (the cut, edit.ts, is planned from the log).
//
//   GET  /tools    the tools the producer may use (name, description, inputSchema)
//   GET  /persona  Deejay One's instructions for this session
//   GET  /status   { songId, words, listens, budget, lastStep, lostOnResume, unheard, projectedCutS, offRoute }
//   GET  /route    the route's steps (index, tool, args, group, show, why, done), how many are done, and the next one
//   POST /tool     { name, args } → ToolOutcome; a refusal is 200 { kind: 'refused', error }, a failure 500 { error }.
//                  With a route, a tool that was done also answers route: { onRoute, step?, next }. Once the cut of
//                  the session so far would pass CUT_WARN_S, every answer carries a plain `warning` about the length.
//
// A tool that starts jobs (write_lyrics, sing) answers only when those jobs, and any job their results start (Sing on a
// Dance song starts Add vocal FX), are done and the page shows the song as they left it: nothing else (a listen, Bring
// in) can run while a job is still going. A job that fails makes the tool fail with the brain's message.
//
// Started with a route (route/session.ts), the desk checks each tool that was done against the route's next step and
// logs whether it was that step or off the route (allowed); finish is refused while steps are left or while the saved
// song differs from the finished song.
//
// Started on an episode folder that already has a log, the desk resumes: it reopens the log's song and goes on after
// the last finished step, performing nothing again. Mutes and solos are page state: a reload loses them, and GET
// /status names them (lostOnResume).

import { readFileSync, writeFileSync, existsSync, truncateSync, appendFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { DEFAULT_MAX_S, projectedCutS, wordsOf } from './edit.js';
import { closeJobWindows, waitForPageJobs } from './route/rehearse.js';

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';
import { z } from 'zod';

import { CLICK_PATHS, OFF_SCREEN_TOOLS, PRO_TOOLS } from '../../web/src/producer/clickPaths';
import type { BrainClient } from './brainClient.js';
import { proModeOn, type performTool, type ToolOutcome } from './perform.js';
import { BUDGET, MAX_LINE_WORDS, systemPrompt, type Budget } from './persona.js';
import { routeDifferences, sameStep, type DeskRoute, type SessionStep } from './route/session.js';
import type { perform, StepEvent } from './player.js';
import { recoverRecording, type SegmentFiles } from './recorder.js';
import { appendLog, lastFinishedStep, logFile, readLog, type LogEntry } from './sessionLog.js';
import type { Studio } from './studio.js';

/** The desk's port when run from the CLI. */
export const DESK_PORT = 16590;
/** How often wait_for_jobs looks at the jobs, and how long it waits at most. */
const JOB_POLL_MS = 2000;
const JOB_TIMEOUT_MS = 60 * 60_000;
const SETTLE_MS = 60_000;
/** The tools whose click path queues a job (clickPaths jobQueued): the desk waits for their jobs before answering. */
const JOB_TOOLS: ReadonlySet<string> = new Set(['write_lyrics', 'sing']);
/** Past this projected cut length (seconds) every tool answer warns that the episode is running long (the cap is
 *  DEFAULT_MAX_S). */
export const CUT_WARN_S = 1740;
/** How long the desk waits for the page's autosave after a route step before it records the saved song. */
const AUTOSAVE_WAIT_MS = 30_000;
/** The saved song right after the last route step, kept beside the log so a resume can compare with it. */
export const ROUTE_SNAPSHOT_FILE = 'route-snapshot.json';
/** A recording's frame and audio times (SegmentFiles), in its folder: the cut reads them from there. */
export const RECORDING_FILE = 'recording.json';

/** The one recording of this desk session: its folder, and how to stop it. */
export interface DeskRecording {
  readonly dir: string;
  stop(): Promise<SegmentFiles>;
  /** What is wrong with the recording's audio (recorder.ts Recording.audioProblem), or null. */
  audioProblem(): string | null;
}

export interface DeskDeps {
  readonly studio: Studio;
  readonly brain: BrainClient;
  readonly perform: typeof performTool;
  readonly player: typeof perform;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** Starts the session's one recording; called once the song is open (the recorder needs the Studio loaded). */
  readonly startRecording: () => Promise<DeskRecording>;
  /** The song open in the Studio as it is saved (its project, song and mix): what finish compares with the route's
   *  finished song. */
  readonly savedSong: () => Promise<{ readonly projectId: string; readonly song: Song; readonly mix: MixOverrides | null }>;
  /** The mix export_audio downloaded (its file), once it is there; throws when none came. `sinceMs`: when the export began. */
  readonly exportedFile: (sinceMs: number) => Promise<string>;
  /** The brain's task messages by task id (why a failed job failed). */
  readonly taskMessages: () => Promise<ReadonlyMap<string, string | undefined>>;
}

export interface DeskOpts {
  readonly episodeDir: string;
  readonly brief?: string;
  readonly port: number;
  /** The route the session follows (route/session.ts loadRoute). */
  readonly route?: DeskRoute;
}

/** A route step as the desk shows it. */
type StepView = SessionStep & { readonly index: number };
/** A tool's outcome, with where it stands on the route when the desk follows one. */
type DeskOutcome = ToolOutcome & { readonly route?: { readonly onRoute: boolean; readonly step?: number; readonly next: StepView | null } };


export interface Desk {
  readonly url: string;
  /** Settles once the producer has called finish (the recording is stopped and its files listed). */
  readonly finished: Promise<void>;
  close(): Promise<void>;
}

// The producer's own tools, carried out by the desk itself.
const SayArgs = z.object({ text: z.string().trim().min(1), direction: z.string().trim().min(1).optional() }).strict();
const ListenArgs = z.object({ question: z.string().trim().min(1), fromSection: z.string().min(1).optional(), seconds: z.number().int().min(5).max(60) }).strict();
const NoArgs = z.object({}).strict();

const PRODUCER_TOOLS = [
  {
    name: 'say',
    description: `Say one line of narration (at most ${MAX_LINE_WORDS} words). It is spoken over what happens next on screen. "direction" is an optional hint for the voice, such as "amused" or "quietly".`,
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, direction: { type: 'string' } }, required: ['text'], additionalProperties: false },
  },
  {
    name: 'listen',
    description:
      'Play the song on screen from the start of a section (or from where the player is, without one) for the given number of seconds (5 to 60), then stop, and get a description of that stretch from a model that listens to music, answering your question. The song is saved first.',
    inputSchema: {
      type: 'object',
      properties: { question: { type: 'string' }, fromSection: { type: 'string' }, seconds: { type: 'integer', minimum: 5, maximum: 60 } },
      required: ['question', 'seconds'],
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for_jobs',
    description: 'Wait until every job running on the song (such as singing or writing lyrics) is done. A job that fails is an error.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'finish',
    description: 'End the session: stops the recording. Refused until the song has been exported.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
] as const;

/** The brain tools the producer may use: those with a click path (shown) or that only read (off screen). */
const ALLOWED = new Set([...Object.keys(CLICK_PATHS), ...OFF_SCREEN_TOOLS]);
const PRODUCER = new Set<string>(PRODUCER_TOOLS.map((t) => t.name));

const BrainToolSpec = z.object({ type: z.literal('function'), function: z.object({ name: z.string(), description: z.string(), parameters: z.unknown() }) });
const ToolCall = z.object({ name: z.string().min(1), args: z.unknown() }).strict();

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The saved song right after a route step. */
interface RouteSnapshot {
  readonly step: number;
  readonly song: Song;
  readonly mix: MixOverrides | null;
}
/** GET /status offRoute: the changes since the last route step, or why they are not known. */
type OffRoute = { readonly sinceStep: number; readonly differences: readonly string[]; readonly note?: string } | { readonly unknown: string };

/** A refusal by the desk itself (nothing was done). */
class Refusal extends Error {}

/** What the log says so far: the open song, the words and listens used, whether the song was exported or the session finished. */
interface Counts {
  songId: string | undefined;
  words: number;
  listens: number;
  lines: number;
  exported: boolean;
  finished: boolean;
  /** The failed jobs already raised by wait_for_jobs (the Studio keeps listing them). */
  reportedFailures: Set<string>;
  /** How many route steps are done (they are done in order). */
  routeDone: number;
  /** The tracks the producer muted and soloed (page state, lost on a reload). */
  muted: Set<string>;
  soloed: Set<string>;
  /** The audible tools done since the last listen, in order (rebuilt from the log on a resume). */
  unheard: string[];
  /** The part (tool, track and section) those unheard changes worked on: one edit of one part shares one listen. */
  unheardPart: string | null; // see partOf
}
/** The press of the mixer's PRO button before a Pro tool, logged as a tool of its own (a shown stretch). */
const PRO_MODE_TOOL = 'pro_mode';
/** Clicked tools that do not change the song (an export stays current over them). */
const NOT_EDITING: ReadonlySet<string> = new Set(['play', 'stop', 'loop_section', 'mute_track', 'unmute_track', 'solo_track', 'unsolo_track', 'save', 'export_audio']);
/** Clicked tools that change nothing viewers could hear (the rest of the click paths are audible and call for a listen). */
// Written lyrics are not heard until they are sung.
const NOT_AUDIBLE: ReadonlySet<string> = new Set(['play', 'stop', 'loop_section', 'save', PRO_MODE_TOOL, 'export_audio', 'finish', 'mute_track', 'unmute_track', 'solo_track', 'unsolo_track', 'write_lyrics']);
/** Whether a clicked tool changes what viewers hear, so a listen must follow before the next such change. */
function isAudible(name: string): boolean {
  return name in CLICK_PATHS && !NOT_AUDIBLE.has(name);
}
/**
 * What an unheard change may share its listen with: several moved notes of one part (move_note on the same track and
 * section) are heard together. Every other audible change is a version of its own and gets its own listen, so a
 * sound tried and put back is heard both ways. null: shares with nothing.
 */
function partOf(name: string, args: unknown): string | null {
  if (name !== 'move_note') return null;
  const a = (typeof args === 'object' && args !== null ? args : {}) as { track?: unknown; section?: unknown };
  return JSON.stringify([a.track ?? null, a.section ?? null]);
}
const MIXER_TOOLS: Readonly<Record<string, [list: 'muted' | 'soloed', on: boolean]>> = {
  mute_track: ['muted', true],
  unmute_track: ['muted', false],
  solo_track: ['soloed', true],
  unsolo_track: ['soloed', false],
};
function countsOf(log: readonly LogEntry[]): Counts {
  const c: Counts = { songId: undefined, words: 0, listens: 0, lines: 0, exported: false, finished: false, reportedFailures: new Set(), routeDone: 0, muted: new Set(), soloed: new Set(), unheard: [], unheardPart: null };
  for (const e of log) {
    if (e.t === 'song') c.songId = e.songId;
    else if (e.t === 'say') {
      c.words += wordsOf(e.text);
      c.lines += 1;
    } else if (e.t === 'listen') {
      c.listens += 1;
      c.unheard = [];
      c.unheardPart = null;
    }
    else if (e.t === 'jobFailed') c.reportedFailures.add(e.id);
    else if (e.t === 'route' && e.step !== null) c.routeDone = e.step + 1;
    else if (e.t === 'tool' && e.outcome.kind === 'done') {
      if (e.name === 'export_audio') c.exported = true;
      // an edit after the export leaves the export behind the song
      else if (e.name in CLICK_PATHS && !NOT_EDITING.has(e.name)) c.exported = false;
      if (e.name === 'finish') c.finished = true;
      if (isAudible(e.name)) {
        c.unheard.push(e.name);
        c.unheardPart = partOf(e.name, e.args);
      }
      const mixer = MIXER_TOOLS[e.name];
      if (mixer !== undefined) {
        const track = (e.args as { track?: unknown }).track;
        if (typeof track !== 'string') throw new Error(`The log's ${e.name} has no track: ${JSON.stringify(e.args)}`);
        if (mixer[1]) c[mixer[0]].add(track);
        else c[mixer[0]].delete(track);
      }
    }
  }
  return c;
}

/** A crash can leave the log's last line half-written (no newline): it never finished, so a resume cuts it off. */
function cutUnfinishedLine(dir: string): string | undefined {
  const file = logFile(dir);
  const text = readFileSync(file, 'utf8');
  const end = text.lastIndexOf('\n') + 1;
  if (end === text.length) return undefined;
  truncateSync(file, Buffer.byteLength(text.slice(0, end)));
  return text.slice(end);
}

/** The warning every tool answer carries once the cut so far would pass CUT_WARN_S, or null. */
export function lengthWarning(projectedS: number): string | null {
  if (projectedS <= CUT_WARN_S) return null;
  return `Warning: the video of this session so far would already last about ${Math.round(projectedS)} seconds (${(projectedS / 60).toFixed(1)} minutes), and it may last at most ${DEFAULT_MAX_S} seconds (${DEFAULT_MAX_S / 60} minutes). From now on say only what is needed, in few short lines, and keep your listens to 6 seconds.`;
}

export async function startDesk(deps: DeskDeps, opts: DeskOpts): Promise<Desk> {
  const { studio, brain, now } = deps;
  const dir = opts.episodeDir;
  const budget: Budget = BUDGET;

  const route = opts.route;

  /**
   * The saved song right after the last route step done, on a resume: the one recorded beside the log; else, when no
   * step off the route came after that step, the saved song now (it is the same); else unknown since the resume.
   */
  async function resumedRouteSnapshot(): Promise<RouteSnapshot | { readonly unknown: string } | null> {
    if (counts.routeDone === 0) return null;
    const step = counts.routeDone - 1;
    const file = join(dir, ROUTE_SNAPSHOT_FILE);
    if (existsSync(file)) {
      const snap = JSON.parse(readFileSync(file, 'utf8')) as RouteSnapshot;
      if (snap.step === step) return snap;
    }
    const verdicts = readLog(dir).flatMap((e) => (e.t === 'route' ? [e] : []));
    if (verdicts[verdicts.length - 1]?.step === step) {
      const snap: RouteSnapshot = { step, ...(await savedWhenSettled()) };
      writeFileSync(file, JSON.stringify(snap));
      return snap;
    }
    return { unknown: `The song as it was right after route step ${step} was not kept before the session was restarted, and steps off the route came after it, so what is off the route is unknown since the resume.` };
  }
  // A new session logs the song open in the Studio; a resumed one reopens the log's last song.
  let counts: Counts;
  let lostOnResume: { muted: string[]; soloed: string[]; note: string } | null = null;
  if (existsSync(logFile(dir))) {
    const cut = cutUnfinishedLine(dir);
    if (cut !== undefined) console.error(`[desk] the log's last line was never finished and is dropped: ${cut}`);
    const earlier = readLog(dir);
    counts = countsOf(earlier);
    if (counts.finished) throw new Error(`The session in ${dir} has already finished`);
    // An earlier run that died before finish left its recording without the times file: rebuilt from its index, so the
    // log's segments in it can still be cut.
    // It ends no earlier than the last segment logged in it (a still screen sends no frames).
    const loggedEnds = new Map<string, number>();
    for (const e of earlier) if (e.t === 'segment') loggedEnds.set(e.dir, Math.max(loggedEnds.get(e.dir) ?? e.endMs, e.endMs));
    for (const [recDir, loggedEndMs] of loggedEnds) {
      const times = join(recDir, RECORDING_FILE);
      if (!existsSync(times)) {
        writeFileSync(times, JSON.stringify(recoverRecording(recDir, loggedEndMs)));
        console.error(`[desk] recovered the recording ${recDir} from its index`);
      }
    }
    if (counts.songId === undefined) throw new Error(`The log in ${dir} names no song to reopen`);
    if (route === undefined && earlier.some((e) => e.t === 'route')) throw new Error(`The log in ${dir} shows this session followed a route, but the desk was started without one`);
    if (route !== undefined && counts.routeDone > route.steps.length) throw new Error(`The log in ${dir} has ${counts.routeDone} route steps done, but the route has only ${route.steps.length}`);
    await studio.openSong(counts.songId);
    await studio.waitSettled(SETTLE_MS);
    // Mutes and solos live in the page, not the song: the reload dropped those the producer had set.
    const { mixer } = await studio.snapshot();
    const muted = [...counts.muted].filter((t) => !mixer.muted.includes(t));
    const soloed = [...counts.soloed].filter((t) => !mixer.soloed.includes(t));
    if (muted.length > 0 || soloed.length > 0) {
      const parts = [muted.length > 0 ? `muted: ${muted.join(', ')}` : '', soloed.length > 0 ? `soloed: ${soloed.join(', ')}` : ''].filter((p) => p !== '');
      lostOnResume = {
        muted,
        soloed,
        note: `The session was restarted and the page reloaded, which clears the mixer's mute and solo buttons. These tracks were ${parts.join('; ')}, and are not any more. Mute or solo them again if you still want them.`,
      };
      console.error(`[desk] ${lostOnResume.note}`);
    }
  } else {
    const songId = (await studio.snapshot()).songId;
    appendLog(dir, { t: 'song', songId });
    counts = countsOf(readLog(dir));
  }
  await studio.waitSettled(SETTLE_MS);
  let routeSnapshot: RouteSnapshot | { readonly unknown: string } | null = route === undefined ? null : await resumedRouteSnapshot();
  const recording = await deps.startRecording();

  const stepsFile = join(dir, 'steps.jsonl');
  const performDeps = {
    studio,
    brain,
    player: deps.player,
    now,
    log: (event: StepEvent) => appendFileSync(stepsFile, `${JSON.stringify(event)}\n`),
    failureDir: dir,
  };

  const log = (entry: LogEntry) => {
    appendLog(dir, entry);
    counts = countsOf(readLog(dir));
  };

  const stepView = (index: number): StepView | null => {
    const s = route?.steps[index];
    return s === undefined ? null : { index, ...s };
  };

  /**
   * Runs one brain tool through the click path (or off screen) and logs it; a shown stretch becomes a segment. A Pro
   * tool first turns Pro mode on (the PRO button, shown in the tool's stretch). With a route, a tool that was done is
   * logged as the next route step or as off the route.
   */
  async function brainTool(name: string, args: unknown): Promise<DeskOutcome> {
    if (PRO_TOOLS.includes(name)) {
      // The press is its own shown stretch: Pro mode stays on even when the tool is then refused.
      const proStartMs = now();
      if (await proModeOn({ ...performDeps, sleep: deps.sleep })) {
        const proEndMs = now();
        log({ t: 'tool', name: PRO_MODE_TOOL, args: {}, outcome: { kind: 'done', summary: 'Pro mode is on.', startMs: proStartMs, endMs: proEndMs } });
        log({ t: 'segment', dir: recording.dir, startMs: proStartMs, endMs: proEndMs });
      }
    }
    // the jobs before a job tool: those it starts are the others
    const jobsBefore = JOB_TOOLS.has(name) ? new Set((await studio.snapshot()).jobs.map((j) => j.id)) : undefined;
    let outcome = await deps.perform(performDeps, name, args);
    // An export is done when its file is there: the clicks alone do not prove it (a failed render shows no download).
    if (name === 'export_audio' && outcome.kind === 'done') {
      const file = await deps.exportedFile(outcome.startMs);
      outcome = { ...outcome, summary: `Exported the mastered MP3: ${file}.` };
    }
    log({ t: 'tool', name, args, outcome });
    // Only tools that are clicked (and so may change the song) get a route verdict; one that only reads is neither on
    // nor off the route. Logged before anything below can fail, so a done step is never left unrecorded.
    let verdict: DeskOutcome['route'];
    if (route !== undefined && outcome.kind === 'done' && name in CLICK_PATHS) {
      const next = route.steps[counts.routeDone];
      const onRoute = next !== undefined && sameStep(next, name, args);
      const step = counts.routeDone;
      log({ t: 'route', tool: name, step: onRoute ? step : null });
      verdict = { onRoute, ...(onRoute ? { step } : {}), next: stepView(counts.routeDone) };
    }
    if (outcome.kind === 'done' && name in CLICK_PATHS) {
      log({ t: 'segment', dir: recording.dir, startMs: outcome.startMs, endMs: outcome.endMs });
      const songId = (await studio.snapshot()).songId;
      if (songId !== counts.songId) log({ t: 'song', songId });
    }
    if (jobsBefore !== undefined && outcome.kind === 'done') await waitForStartedJobs(name, jobsBefore);
    if (verdict?.step !== undefined) await recordRouteSnapshot(verdict.step);
    return verdict === undefined ? outcome : { ...outcome, route: verdict };
  }

  /**
   * Waits for the jobs a job tool started (and those their results start) until the page shows the song as they left
   * it, shown as a wait. A failed job is logged as raised (wait_for_jobs does not raise it again) and fails the tool.
   */
  async function waitForStartedJobs(step: string, known: ReadonlySet<string>): Promise<void> {
    const startMs = now();
    let lastJobs: readonly { id: string; label: string; state: string }[] = [];
    const watched = {
      snapshot: async () => {
        const snap = await studio.snapshot();
        lastJobs = snap.jobs;
        return snap;
      },
      waitSettled: (ms: number) => studio.waitSettled(ms),
    };
    let started: { label: string }[];
    try {
      started = await waitForPageJobs({ studio: watched, taskMessages: deps.taskMessages, savedSong: async () => (await deps.savedSong()).song, sleep: deps.sleep, now }, { step, known });
    } catch (err) {
      for (const j of lastJobs) if (j.state === 'failed' && !known.has(j.id) && !counts.reportedFailures.has(j.id)) log({ t: 'jobFailed', id: j.id, label: j.label });
      throw err;
    }
    // a result's own window (Add vocal FX's list) is closed on screen, so the next tool finds a clear page
    await closeJobWindows(started, (steps) => deps.player(studio, steps, performDeps.log, step));
    const endMs = now();
    log({ t: 'wait', startMs, endMs, what: started.map((j) => j.label).join(', ') });
    log({ t: 'segment', dir: recording.dir, startMs, endMs });
  }

  /** The saved song once the page's autosave has caught up (it saves two seconds after a change). */
  async function savedWhenSettled(): Promise<{ song: Song; mix: MixOverrides | null }> {
    const deadline = now() + AUTOSAVE_WAIT_MS;
    while ((await studio.snapshot()).unsaved) {
      if (now() > deadline) throw new Error(`The route step itself was done and is logged as done, but the page still has unsaved edits ${AUTOSAVE_WAIT_MS / 1000} s after it (it saves by itself two seconds after a change), so the song right after the step could not be recorded for offRoute. Do not repeat the step.`);
      await deps.sleep(1000);
    }
    const saved = await deps.savedSong();
    return { song: saved.song, mix: saved.mix };
  }

  /** Records the saved song right after route step `step` (kept beside the log for a resume): what offRoute compares with. */
  async function recordRouteSnapshot(step: number): Promise<void> {
    const snap: RouteSnapshot = { step, ...(await savedWhenSettled()) };
    writeFileSync(join(dir, ROUTE_SNAPSHOT_FILE), JSON.stringify(snap));
    routeSnapshot = snap;
  }

  /** What the saved song now differs in from the saved song right after the last route step, in plain words. */
  async function offRouteStatus(r: DeskRoute): Promise<OffRoute> {
    if (routeSnapshot === null) return { unknown: 'No step of the route is done yet, so there is no song to compare with.' };
    if ('unknown' in routeSnapshot) return routeSnapshot;
    const saved = await deps.savedSong();
    const diff = routeDifferences(saved, { song: routeSnapshot.song, mix: routeSnapshot.mix, standard: r.finished.standard });
    const unsaved = (await studio.snapshot()).unsaved;
    return {
      sinceStep: routeSnapshot.step,
      differences: diff.map((d) => `${d.where}: ${d.what}`),
      ...(unsaved ? { note: 'The page has edits not saved yet, which this list does not include (the song saves by itself two seconds after a change).' } : {}),
    };
  }

  /** Why finish must wait for the route: steps left, unsaved edits, or a saved song that is not the finished one. */
  async function routeRefusal(r: DeskRoute): Promise<string | null> {
    const left = r.steps.length - counts.routeDone;
    if (left > 0) {
      const next = r.steps.slice(counts.routeDone, counts.routeDone + 3).map((s, i) => `${counts.routeDone + i}: ${s.tool} ${JSON.stringify(s.args).slice(0, 120)}`);
      return `finish: ${left} step${left === 1 ? '' : 's'} of the route ${left === 1 ? 'is' : 'are'} left, next ${next.join('; ')}${left > 3 ? '; …' : ''} (see GET /route).`;
    }
    if ((await studio.snapshot()).unsaved) return 'finish: the song has unsaved edits; save it first (the saved song is compared with the finished song).';
    const saved = await deps.savedSong();
    if (saved.projectId === r.projectId) return `finish: the page is on the finished song's own project ${r.projectId}; comparing it with itself proves nothing.`;
    const diff = routeDifferences(saved, r.finished);
    if (diff.length > 0) return `finish: the saved song (project ${saved.projectId}) still differs from the finished song in ${diff.length} place${diff.length === 1 ? '' : 's'}: ${diff.map((d) => `${d.where}: ${d.what}`).join('; ')}`;
    return null;
  }

  /**
   * Whether the producer may make this call now: a reason to refuse, or null. Every call passes here before anything
   * is done (a later route check goes here too).
   */
  function refusalOf(name: string, args: unknown): string | null {
    if (counts.finished) return 'The session has finished.';
    if (!ALLOWED.has(name) && !PRODUCER.has(name)) return `There is no tool "${name}" at this desk (see GET /tools).`;
    if (name === 'say') {
      const a = SayArgs.safeParse(args);
      if (!a.success) return `say: ${a.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}`;
      const n = wordsOf(a.data.text);
      if (n > MAX_LINE_WORDS) return `say: the line has ${n} words; at most ${MAX_LINE_WORDS} words per line.`;
      if (counts.words + n > budget.words) return `say: the line has ${n} words but only ${budget.words - counts.words} of the ${budget.words}-word budget are left.`;
    } else if (name === 'listen') {
      const a = ListenArgs.safeParse(args);
      if (!a.success) return `listen: ${a.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}`;
      if (counts.listens >= budget.listens) return `listen: all ${budget.listens} listens of the budget are used.`;
    } else if (name === 'wait_for_jobs' || name === 'finish') {
      const a = NoArgs.safeParse(args);
      if (!a.success) return `${name} takes no arguments.`;
      if (name === 'finish' && !counts.exported) return 'finish: the song has not been exported yet (export_audio).';
    } else if (isAudible(name) && counts.unheard.length > 0 && (partOf(name, args) === null || partOf(name, args) !== counts.unheardPart)) {
      return `${name}: nothing was clicked, because your last change (${counts.unheard[counts.unheard.length - 1]}) has not been heard yet. Every version viewers could hear gets a listen: listen to it first. Only several moved notes of one part (move_note on the same track and section) may share a listen.`;
    }
    if (name === 'finish' && counts.unheard.length > 0) return `finish: your last change (${counts.unheard[counts.unheard.length - 1]}) has not been heard yet: listen to it first.`;
    return null;
  }

  async function say(args: z.infer<typeof SayArgs>): Promise<ToolOutcome> {
    const atMs = now();
    const id = `line-${counts.lines + 1}`;
    log({ t: 'say', atMs, id, text: args.text, ...(args.direction === undefined ? {} : { direction: args.direction }) });
    return { kind: 'done', summary: `Line ${id} noted (${counts.words} of ${budget.words} words used).`, startMs: atMs, endMs: atMs };
  }

  /** Listening exports the saved song: the page must have no unsaved edits first (saved by its Save button). */
  async function ensureSaved(): Promise<void> {
    if (!(await studio.snapshot()).unsaved) return;
    const saved = await brainTool('save', {});
    if (saved.kind === 'refused') throw new Error(`listen: the song has unsaved edits and saving was refused: ${saved.error}`);
    if ((await studio.snapshot()).unsaved) throw new Error('listen: the song still has unsaved edits after saving');
  }

  async function listen(args: z.infer<typeof ListenArgs>): Promise<ToolOutcome> {
    await ensureSaved();
    const songId = (await studio.snapshot()).songId;
    const startMs = now();
    const playArgs = args.fromSection === undefined ? {} : { fromSection: args.fromSection };
    const played = await deps.perform(performDeps, 'play', playArgs);
    if (played.kind === 'refused') throw new Refusal(`listen: playing was refused: ${played.error}`);
    await deps.sleep(args.seconds * 1000);
    const stopped = await deps.perform(performDeps, 'stop', {});
    if (stopped.kind === 'refused') throw new Error(`listen: stopping the playback was refused: ${stopped.error}`);
    const endMs = now();
    const heard = await brain.listen({ songId, question: args.question, seconds: args.seconds, ...(args.fromSection === undefined ? {} : { fromSection: args.fromSection }) });
    log({ t: 'listen', startMs, endMs, question: args.question, answer: heard.text });
    log({ t: 'segment', dir: recording.dir, startMs, endMs });
    return { kind: 'done', summary: heard.text, startMs, endMs };
  }

  async function waitForJobs(): Promise<ToolOutcome> {
    const startMs = now();
    const deadline = startMs + JOB_TIMEOUT_MS;
    let waitedFor: string[] = [];
    for (;;) {
      const { jobs } = await studio.snapshot();
      // The Studio keeps a failed job in its list: each one is raised once (logged, so a resume knows it too).
      const failed = jobs.filter((j) => j.state === 'failed' && !counts.reportedFailures.has(j.id));
      for (const j of failed) log({ t: 'jobFailed', id: j.id, label: j.label });
      if (failed.length > 0) throw new Error(`wait_for_jobs: ${failed.map((j) => `${j.label} (${j.id})`).join(', ')} failed`);
      const running = jobs.filter((j) => j.state === 'running');
      if (running.length === 0) break;
      waitedFor = [...new Set([...waitedFor, ...running.map((j) => j.label)])];
      if (now() > deadline) throw new Error(`wait_for_jobs: still running after ${JOB_TIMEOUT_MS / 60_000} minutes: ${running.map((j) => j.label).join(', ')}`);
      await deps.sleep(JOB_POLL_MS);
    }
    const endMs = now();
    if (waitedFor.length === 0) return { kind: 'done', summary: 'No job was running.', startMs, endMs };
    const what = waitedFor.join(', ');
    log({ t: 'wait', startMs, endMs, what });
    log({ t: 'segment', dir: recording.dir, startMs, endMs });
    return { kind: 'done', summary: `Done: ${what}.`, startMs, endMs };
  }

  let resolveFinished!: () => void;
  const finished = new Promise<void>((r) => (resolveFinished = r));

  async function finish(): Promise<ToolOutcome> {
    const startMs = now();
    const files = await recording.stop();
    // The frame and audio times live only in memory until now: the cut reads them from here.
    writeFileSync(join(recording.dir, RECORDING_FILE), JSON.stringify(files));
    const outcome: ToolOutcome = { kind: 'done', summary: `The session is finished; the recording is in ${recording.dir}.`, startMs, endMs: now() };
    log({ t: 'tool', name: 'finish', args: {}, outcome });
    resolveFinished();
    return outcome;
  }

  /**
   * Why a clicking tool must not run: the session so far cannot be planned into a cut (planEdit's error), so its length
   * could not be told after the click. Nothing is clicked.
   */
  function projectionRefusal(name: string): string | null {
    try {
      projectedCutS(readLog(dir));
      return null;
    } catch (err) {
      return `${name}: nothing was clicked, because the session so far cannot be cut into an episode: ${messageOf(err)}`;
    }
  }

  async function runCall(name: string, args: unknown): Promise<DeskOutcome> {
    // A recording that has lost its audio is no use: every call is refused at once, not 40 minutes later at finish.
    const audioProblem = recording.audioProblem();
    const refusal =
      (audioProblem === null
        ? null
        : `The recording has lost its audio: ${audioProblem}. Nothing more can be recorded in this run: stop the desk and start it again with desk resume (a new recording starts, and what was recorded so far is kept).`) ??
      refusalOf(name, args) ?? (name in CLICK_PATHS ? projectionRefusal(name) : null) ?? (name === 'finish' && route !== undefined ? await routeRefusal(route) : null);
    if (refusal !== null) {
      const at = now();
      const outcome: ToolOutcome = { kind: 'refused', error: refusal, startMs: at, endMs: at };
      log({ t: 'tool', name, args, outcome });
      return outcome;
    }
    try {
      if (name === 'say') return await say(SayArgs.parse(args));
      if (name === 'listen') return await listen(ListenArgs.parse(args));
      if (name === 'wait_for_jobs') return await waitForJobs();
      if (name === 'finish') return await finish();
      return await brainTool(name, args);
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      const at = now();
      const outcome: ToolOutcome = { kind: 'refused', error: err.message, startMs: at, endMs: at };
      log({ t: 'tool', name, args, outcome });
      return outcome;
    }
  }

  async function toolList(): Promise<unknown[]> {
    const { tools } = await brain.tools(true);
    const specs = tools.map((t) => BrainToolSpec.parse(t).function);
    const missing = [...ALLOWED].filter((n) => !specs.some((s) => s.name === n));
    if (missing.length > 0) throw new Error(`The brain offers no tool for ${missing.join(', ')}, which the producer has click paths or off-screen use for`);
    return [...specs.filter((s) => ALLOWED.has(s.name)).map((s) => ({ name: s.name, description: s.description, inputSchema: s.parameters })), ...PRODUCER_TOOLS];
  }

  let busy = false;
  let pendingNotice: string | undefined = lostOnResume?.note;
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === 'GET' && req.url === '/tools') return send(200, { tools: await toolList() });
      if (req.method === 'GET' && req.url === '/persona') {
        if (opts.brief === undefined) throw new Error('This desk was started without a brief');
        return send(200, { prompt: systemPrompt(opts.brief, budget, route?.steps) });
      }
      if (req.method === 'GET' && req.url === '/status') {
        const last = lastFinishedStep(dir);
        return send(200, {
          songId: counts.songId,
          words: counts.words,
          listens: counts.listens,
          budget,
          lastStep: last ?? null,
          lostOnResume,
          unheard: counts.unheard,
          projectedCutS: Math.round(projectedCutS(readLog(dir)) * 10) / 10,
          offRoute: route === undefined ? null : await offRouteStatus(route),
        });
      }
      if (req.method === 'GET' && req.url === '/route') {
        if (route === undefined) throw new Error('This desk was started without a route (desk start --route <route.json>)');
        const steps = route.steps.map((s, index) => ({ index, ...s, done: index < counts.routeDone }));
        return send(200, { steps, done: counts.routeDone, total: route.steps.length, next: stepView(counts.routeDone) });
      }
      if (req.method === 'POST' && req.url === '/tool') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const text = Buffer.concat(chunks).toString('utf8');
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch (err) {
          return send(400, { error: `POST /tool: the body is not JSON (${messageOf(err)}): ${text.slice(0, 200)}` });
        }
        const call = ToolCall.safeParse(body);
        if (!call.success || call.data.args === undefined) return send(400, { error: `POST /tool wants { name, args }${call.success ? ': args is missing' : `: ${call.error.message}`}` });
        if (busy) return send(409, { error: 'Another tool is still running at the desk' });
        busy = true;
        try {
          const result = await runCall(call.data.name, call.data.args);
          // The first answer after a resume tells what the reload lost (a producer need not ask for the status).
          const notice = pendingNotice;
          pendingNotice = undefined;
          // The tool's outcome is always answered: a projection that fails now is reported beside it, never instead of it.
          let warning: string | null = null;
          let projectionError: string | undefined;
          try {
            warning = lengthWarning(projectedCutS(readLog(dir)));
          } catch (err) {
            projectionError = `The tool's outcome above stands, but the length of the episode so far could not be worked out: ${messageOf(err)}`;
            console.error(`[desk] ${projectionError}`);
          }
          return send(200, { ...result, ...(notice === undefined ? {} : { notice }), ...(warning === null ? {} : { warning }), ...(projectionError === undefined ? {} : { projectionError }) });
        } finally {
          busy = false;
        }
      }
      return send(404, { error: `No route ${req.method} ${req.url}` });
    } catch (err) {
      console.error(`[desk] ${req.method} ${req.url} failed:`, err);
      return send(500, { error: messageOf(err) });
    }
  }

  const server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    finished,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
