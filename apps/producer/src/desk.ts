// The producer desk: a small local HTTP server (127.0.0.1 only) that holds the Studio, its one continuous recording and
// the session log. Whoever is the producer (a Claude Code session through deskCli.ts while we test; later Claude through
// the Messages API) calls its tools; the desk carries each one out on the real Studio, logs it, and marks the stretches
// of the recording that show something (the cut, edit.ts, is planned from the log).
//
//   GET  /tools    the tools the producer may use (name, description, inputSchema)
//   GET  /persona  Deejay One's instructions for this session
//   GET  /status   { songId, words, listens, budget, lastStep }
//   POST /tool     { name, args } → ToolOutcome; a refusal is 200 { kind: 'refused', error }, a failure 500 { error }
//
// Started on an episode folder that already has a log, the desk resumes: it reopens the log's song and goes on after
// the last finished step, performing nothing again.

import { readFileSync, writeFileSync, existsSync, truncateSync, appendFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { z } from 'zod';

import { CLICK_PATHS, OFF_SCREEN_TOOLS } from '../../web/src/producer/clickPaths';
import type { BrainClient } from './brainClient.js';
import type { performTool, ToolOutcome } from './perform.js';
import { BUDGET, MAX_LINE_WORDS, systemPrompt, type Budget } from './persona.js';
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
/** A recording's frame and audio times (SegmentFiles), in its folder: the cut reads them from there. */
export const RECORDING_FILE = 'recording.json';

/** The one recording of this desk session: its folder, and how to stop it. */
export interface DeskRecording {
  readonly dir: string;
  stop(): Promise<SegmentFiles>;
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
}

export interface DeskOpts {
  readonly episodeDir: string;
  readonly brief?: string;
  readonly port: number;
}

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

const wordsOf = (text: string) => text.split(/\s+/u).filter((w) => w !== '').length;
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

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
}
function countsOf(log: readonly LogEntry[]): Counts {
  const c: Counts = { songId: undefined, words: 0, listens: 0, lines: 0, exported: false, finished: false, reportedFailures: new Set() };
  for (const e of log) {
    if (e.t === 'song') c.songId = e.songId;
    else if (e.t === 'say') {
      c.words += wordsOf(e.text);
      c.lines += 1;
    } else if (e.t === 'listen') c.listens += 1;
    else if (e.t === 'jobFailed') c.reportedFailures.add(e.id);
    else if (e.t === 'tool' && e.outcome.kind === 'done') {
      if (e.name === 'export_audio') c.exported = true;
      if (e.name === 'finish') c.finished = true;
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

export async function startDesk(deps: DeskDeps, opts: DeskOpts): Promise<Desk> {
  const { studio, brain, now } = deps;
  const dir = opts.episodeDir;
  const budget: Budget = BUDGET;

  // A new session logs the song open in the Studio; a resumed one reopens the log's last song.
  let counts: Counts;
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
    await studio.openSong(counts.songId);
  } else {
    const songId = (await studio.snapshot()).songId;
    appendLog(dir, { t: 'song', songId });
    counts = countsOf(readLog(dir));
  }
  await studio.waitSettled(SETTLE_MS);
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

  /** Runs one brain tool through the click path (or off screen) and logs it; a shown stretch becomes a segment. */
  async function brainTool(name: string, args: unknown): Promise<ToolOutcome> {
    const outcome = await deps.perform(performDeps, name, args);
    log({ t: 'tool', name, args, outcome });
    if (outcome.kind === 'done' && name in CLICK_PATHS) {
      log({ t: 'segment', dir: recording.dir, startMs: outcome.startMs, endMs: outcome.endMs });
      const songId = (await studio.snapshot()).songId;
      if (songId !== counts.songId) log({ t: 'song', songId });
    }
    return outcome;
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
    }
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

  async function runCall(name: string, args: unknown): Promise<ToolOutcome> {
    const refusal = refusalOf(name, args);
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
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === 'GET' && req.url === '/tools') return send(200, { tools: await toolList() });
      if (req.method === 'GET' && req.url === '/persona') {
        if (opts.brief === undefined) throw new Error('This desk was started without a brief');
        return send(200, { prompt: systemPrompt(opts.brief, budget) });
      }
      if (req.method === 'GET' && req.url === '/status') {
        const last = lastFinishedStep(dir);
        return send(200, { songId: counts.songId, words: counts.words, listens: counts.listens, budget, lastStep: last ?? null });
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
          return send(200, await runCall(call.data.name, call.data.args));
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
