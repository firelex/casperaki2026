// The dress rehearsal (review of Plan 2 Task 6): the whole route performed by clicks on the Studio of a test brain, as
// the episode will do it but without narration. New song (the finished song's style, key, tempo and seed) is clicked
// first, then every planned step through performTool (the brain's dry run, the clicks, and the page checked against the
// dry run or the path's check), then the saved song and its mix are compared with the finished song. A step that fails
// stops the rehearsal: the steps after it would start from a song the route did not plan for. A step that starts jobs
// (Write lyrics, Sing) is done when they are and the page shows the song as they left it (waitForPageJobs).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';

import { JOB_RESULT_CLOSE, PRO_TOOLS, type Step } from '../../../web/src/producer/clickPaths';
import { brainClient, cookieOf, type BrainClient } from '../brainClient.js';
import type { ProducerConfig } from '../config.js';
import { performTool, proModeOn, type PerformDeps } from '../perform.js';
import { perform, type StepEvent } from '../player.js';
import { openStudio, type Studio } from '../studio.js';
import type { RouteCheck } from './check.js';
import { diffSongs, effectiveMix, type Difference } from './diff.js';
import { JOB_POLL_MS, waitForStepJobs, type JobView } from './jobs.js';
import { startStep } from './session.js';
import { requireTestBrain, TEST_BRAIN_SONGS_DB } from './testBrain.js';

/** How long a step may leave the Studio busy (Write melody, Bring in, a render) before the next one. */
const SETTLE_MS = 300_000;

/** The projects rehearsals and episodes made on the test brain (their starting songs and the songs New song opened), by
 *  id: the next rehearsal or episode clears them, and nothing else. */
const LEDGER = join(dirname(TEST_BRAIN_SONGS_DB), 'rehearsal-projects.json');

export { requireTestBrain, TEST_BRAIN_SONGS_DB } from './testBrain.js';

/**
 * The projects to delete before a rehearsal, of those that exist: the check's template (New song with the finished
 * song's settings writes its very song, and the brain keeps one project for one content) and the projects earlier
 * rehearsals recorded (each step reaches the songs they reached). Never the finished song's: that throws.
 */
export function projectsToClear(o: { readonly ledger: readonly string[]; readonly template: string; readonly finished: string; readonly existing: readonly string[] }): string[] {
  const ids = [...new Set([...o.ledger, o.template])];
  if (ids.includes(o.finished)) throw new Error(`The rehearsal would delete the finished song's project ${o.finished}: it is the check's template or in the rehearsal record ${LEDGER}`);
  return ids.filter((id) => o.existing.includes(id));
}

/** Throws unless the page's project is the one New song opened, and not the finished song's own project (the brain
 *  keeps one project for one content: a rehearsal that reached the finished song's content could land on it, and its
 *  diff with the finished song would be empty for nothing). */
export function checkRehearsedProject(o: { readonly page: string; readonly opened: string; readonly finished: string }): void {
  if (o.page === o.finished) throw new Error(`The rehearsal's page is on the finished song's own project ${o.finished}: comparing it with the finished song proves nothing`);
  if (o.page !== o.opened) throw new Error(`The rehearsal's page is on project ${o.page}, not the project New song opened (${o.opened})`);
}

function readLedger(): string[] {
  if (!existsSync(LEDGER)) return [];
  const ids = JSON.parse(readFileSync(LEDGER, 'utf8')) as unknown;
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) throw new Error(`${LEDGER} is not a list of project ids`);
  return ids;
}
const writeLedger = (ids: readonly string[]) => writeFileSync(LEDGER, `${JSON.stringify([...new Set(ids)], null, 2)}\n`);
/** Records a project a rehearsal or an episode made on the test brain, so the next one clears it. */
export const recordProject = (id: string) => writeLedger([...readLedger(), id]);

export interface RehearsedStep {
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly outcome: 'passed' | 'refused' | 'failed';
  /** The refusal or failure, in words. */
  readonly error?: string;
  /** Milliseconds from the dry run to the page checked. */
  readonly ms: number;
  readonly clicks: number;
  /** Milliseconds spent waiting for the jobs the step started (none: no job). */
  readonly jobMs?: number;
}

export interface Rehearsal {
  /** The project New song made (the rehearsal's song). */
  readonly projectId: string | undefined;
  readonly steps: RehearsedStep[];
  /** The project and song the final comparison read (never the finished song's project: checkRehearsedProject). */
  readonly compared?: { readonly projectId: string; readonly songId: string; readonly finishedProjectId: string };
  /** The saved song against the finished one; undefined when a step failed before Save. */
  readonly left: Difference[] | undefined;
  readonly clickMs: number;
}

/** A call to the brain from the Studio page (signed in as it is); a status other than 2xx throws. */
export async function pageCall<T>(studio: Studio, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await studio.page.evaluate(
    async (m, p, b) => {
      const r = await fetch(p, { method: m, credentials: 'same-origin', ...(b === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }) });
      return { status: r.status, text: await r.text() };
    },
    method,
    path,
    body,
  );
  if (res.status < 200 || res.status >= 300) throw new Error(`${method} ${path} answered ${res.status}: ${res.text.slice(0, 500)}`);
  return (res.text === '' ? undefined : JSON.parse(res.text)) as T;
}

/** What waiting for a job step needs: the Studio page, the brain's message for each task, the song as saved, and a
 *  clock (the desk's own, so its tests need no real time). */
export interface PageJobDeps {
  readonly studio: Pick<Studio, 'snapshot' | 'waitSettled'>;
  /** The brain's task messages by task id (GET /api/tasks): why a failed job failed. */
  taskMessages(): Promise<ReadonlyMap<string, string | undefined>>;
  /** The open project's song as it is saved. */
  savedSong(): Promise<Song>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/** The brain's task messages by id, read from the Studio page (signed in as it is). */
export async function pageTaskMessages(studio: Studio): Promise<ReadonlyMap<string, string | undefined>> {
  const { tasks } = await pageCall<{ tasks: { id: string; message?: string }[] }>(studio, 'GET', '/api/tasks');
  return new Map(tasks.map((t) => [t.id, t.message]));
}

/** The waiting deps of a rehearsal on `projectId`: the page's own calls and real time. */
export function pageJobDeps(studio: Studio, projectId: string): PageJobDeps {
  return {
    studio,
    taskMessages: () => pageTaskMessages(studio),
    savedSong: async () => (await pageCall<{ song: Song }>(studio, 'GET', `/api/projects/${encodeURIComponent(projectId)}`)).song,
    sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  };
}

/**
 * Waits for the jobs a step started (those on the open song not in `known`): each is done when its result is in the
 * song (the Studio puts a ready result in by itself while nothing plays: web state/tasks.tsx), a failed one throws with
 * its error (the brain's task message). Then waits until the page shows the project's song as the jobs left it, so the
 * next step starts from it. Returns the jobs the step started.
 */
export async function waitForPageJobs(deps: PageJobDeps, o: { readonly step: string; readonly known: ReadonlySet<string> }): Promise<JobView[]> {
  const list = async (): Promise<JobView[]> => {
    const { jobs } = await deps.studio.snapshot();
    const failed = jobs.some((j) => j.state === 'failed' && !o.known.has(j.id));
    const messages = failed ? await deps.taskMessages() : new Map<string, string | undefined>();
    return jobs.map((j) => {
      const message = messages.get(j.id);
      return { id: j.id, label: j.label, state: j.state, ...(message !== undefined ? { message } : {}) };
    });
  };
  const started = await waitForStepJobs({ list, sleep: deps.sleep, now: deps.now }, { step: o.step, known: o.known });
  const deadline = deps.now() + SETTLE_MS;
  for (;;) {
    await deps.studio.waitSettled(SETTLE_MS);
    const off = diffSongs((await deps.studio.snapshot()).song, await deps.savedSong());
    if (off.length === 0) return started;
    if (deps.now() > deadline) throw new Error(`${o.step}: its jobs are done, but after ${SETTLE_MS / 1000} s the page still differs from the project's song in ${off.length} places (${off.slice(0, 3).map((d) => `${d.where}: ${d.what}`).join('; ')})`);
    await deps.sleep(JOB_POLL_MS);
  }
}

/**
 * Closes the windows the results of `started` (the jobs a step waited for) opened by themselves (JOB_RESULT_CLOSE: Add
 * vocal FX opens its list of effects, which covers the page), clicking with `play`, so the next step finds a clear page.
 * A job's label is "<task kind>: <song title>" (web producer/bridge.ts jobsOf).
 */
export async function closeJobWindows(started: readonly { readonly label: string }[], play: (steps: readonly Step[]) => Promise<void>): Promise<void> {
  for (const kind of new Set(started.map((j) => j.label.slice(0, j.label.indexOf(': '))))) {
    const close = JOB_RESULT_CLOSE[kind];
    if (close !== undefined) await play(close);
  }
}

/**
 * Gets the test brain's Studio ready for New song with the finished song's settings: throws unless the brain is the test
 * brain, opens a throwaway empty song (recorded, so the next run clears it) and deletes the check's template and the
 * projects earlier rehearsals and episodes recorded (New song must make a new project, not land on an old one). Returns
 * the empty song's project. The page must be on the brain's site (signed in); it need not have a song open.
 */
export async function prepareStart(studio: Studio, brain: BrainClient, o: { readonly final: Song; readonly templateProjectId: string; readonly finishedProjectId: string; readonly title: string }): Promise<string> {
  const gen = o.final.generator?.params as { genre?: string; key?: string; bpm?: number } | undefined;
  if (gen?.genre === undefined || gen.key === undefined || gen.bpm === undefined) throw new Error('The finished song has no generator genre, key or bpm');
  requireTestBrain((await brain.songsDb()).path);
  const ledger = readLedger();
  const empty = await pageCall<{ project: { projectId: string } }>(studio, 'POST', '/api/songs/empty', { genre: gen.genre, key: gen.key, bpm: gen.bpm, title: o.title });
  writeLedger([...ledger, empty.project.projectId]);
  await studio.openSong(empty.project.projectId);
  await studio.waitSettled(SETTLE_MS);
  const { projects } = await pageCall<{ projects: { id: string; projectId: string; title: string }[] }>(studio, 'GET', '/api/songs');
  const clear = projectsToClear({ ledger, template: o.templateProjectId, finished: o.finishedProjectId, existing: projects.map((p) => p.projectId) });
  for (const id of clear) {
    const p = projects.find((x) => x.projectId === id)!;
    await pageCall(studio, 'DELETE', `/api/songs/${encodeURIComponent(p.id)}`);
    console.log(`[test brain] deleted the project ${p.projectId} ("${p.title}"): ${id === o.templateProjectId ? "the route check's template" : 'made by an earlier rehearsal or episode'}`);
  }
  await studio.waitSettled(SETTLE_MS);
  return empty.project.projectId;
}

/**
 * Performs `check.steps` (planned and dry-run by checkRoute) by clicks, starting from New song, and compares the saved
 * song with the finished one. `outDir`: where a failing step leaves its screenshot and the two songs.
 */
export async function rehearseRoute(cfg: ProducerConfig, check: RouteCheck, finishedProjectId: string, outDir: string): Promise<Rehearsal> {
  mkdirSync(outDir, { recursive: true });
  const final = check.finished.song;
  // The Studio opens on the check's template project; New song is clicked from a throwaway empty song.
  const studio = await openStudio(cfg, { songId: check.templateProjectId, headless: true });
  const events: StepEvent[] = [];
  const log = (e: StepEvent) => void events.push(e);
  try {
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    await prepareStart(studio, brain, { final, templateProjectId: check.templateProjectId, finishedProjectId, title: `Rehearsal start ${new Date().toISOString()}` });
    /** The project a page address names (a project id, or a version id the project is or was on). */
    const projectOf = async (address: string) => (await pageCall<{ project: { projectId: string } }>(studio, 'GET', `/api/projects/${encodeURIComponent(address)}`)).project.projectId;
    let opened: string | undefined;
    const deps: PerformDeps = { studio, brain, player: perform, now: () => Date.now(), log, failureDir: outDir };
    const out: RehearsedStep[] = [];
    let clickMs = 0;
    const all = [startStep(final), ...check.steps].map((s) => ({ tool: s.tool, args: s.args }));
    let failed = false;
    for (const step of all) {
      const clicksBefore = events.filter((e) => e.kind === 'click').length;
      const t0 = Date.now();
      try {
        if (PRO_TOOLS.includes(step.tool)) await proModeOn({ ...deps, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
        const jobsBefore = new Set((await studio.snapshot()).jobs.map((j) => j.id));
        const r = await performTool(deps, step.tool, step.args);
        if (step.tool === 'new_song' && r.kind === 'done') {
          opened = await projectOf((await studio.snapshot()).songId);
          recordProject(opened);
          checkRehearsedProject({ page: opened, opened, finished: finishedProjectId });
        }
        const ms = r.endMs - r.startMs;
        clickMs += ms;
        const clicks = events.filter((e) => e.kind === 'click').length - clicksBefore;
        if (r.kind === 'refused') {
          out.push({ tool: step.tool, args: step.args, outcome: 'refused', error: r.error, ms, clicks });
          failed = true;
        } else if ((await studio.snapshot()).jobs.some((j) => !jobsBefore.has(j.id))) {
          // a job step: done when its jobs are, and the page shows the song they left
          if (opened === undefined) throw new Error(`${step.tool} started a job before New song opened the rehearsal's project`);
          const j0 = Date.now();
          const started = await waitForPageJobs(pageJobDeps(studio, opened), { step: step.tool, known: jobsBefore });
          await closeJobWindows(started, (steps) => perform(studio, steps, log, step.tool));
          out.push({ tool: step.tool, args: step.args, outcome: 'passed', ms, clicks, jobMs: Date.now() - j0 });
        } else out.push({ tool: step.tool, args: step.args, outcome: 'passed', ms, clicks });
      } catch (err) {
        const shot = join(outDir, `${out.length}-${step.tool}-failed.png`);
        // the step's own error is kept when the screenshot fails too
        let shotNote = `screenshot: ${shot}`;
        try {
          await studio.page.screenshot({ path: shot });
        } catch (shotErr) {
          shotNote = `no screenshot: ${shotErr instanceof Error ? shotErr.message : String(shotErr)}`;
        }
        const ms = Date.now() - t0;
        clickMs += ms;
        out.push({ tool: step.tool, args: step.args, outcome: 'failed', error: `${err instanceof Error ? err.message : String(err)} (${shotNote})`, ms, clicks: events.filter((e) => e.kind === 'click').length - clicksBefore });
        failed = true;
      }
      console.log(`[rehearse] ${out.length}/${all.length} ${step.tool}: ${out[out.length - 1]!.outcome} in ${(out[out.length - 1]!.ms / 1000).toFixed(1)} s${out[out.length - 1]!.error ? ` — ${out[out.length - 1]!.error}` : ''}`);
      if (failed) break;
    }
    const projectId = (await studio.snapshot()).songId;
    if (failed) return { projectId, steps: out, left: undefined, clickMs };
    await studio.waitSettled(SETTLE_MS);
    const snap = await studio.snapshot();
    if (snap.unsaved) throw new Error('The song still has unsaved edits after Save');
    if (opened === undefined) throw new Error('The rehearsal did not record the project New song opened');
    if (snap.songId === finishedProjectId) checkRehearsedProject({ page: snap.songId, opened, finished: finishedProjectId });
    const saved = await pageCall<{ id: string; song: Song; project: { projectId: string; mixOverrides: MixOverrides | null } }>(studio, 'GET', `/api/projects/${encodeURIComponent(snap.songId)}`);
    checkRehearsedProject({ page: saved.project.projectId, opened, finished: finishedProjectId });
    console.log(`[rehearse] comparing project ${saved.project.projectId} (song ${saved.id}) with the finished project ${finishedProjectId}`);
    const std = check.finished.standard;
    const left = diffSongs(saved.song, final, effectiveMix(saved.project.mixOverrides, std), effectiveMix(check.finished.mix, std));
    return { projectId, steps: out, left, clickMs, compared: { projectId: saved.project.projectId, songId: saved.id, finishedProjectId } };
  } finally {
    await studio.close();
  }
}

/** The rehearsal in lines: each step and how it went, the click time, what is left. */
export function rehearsalSummary(r: Rehearsal): string {
  const lines = [`Rehearsal project (test brain): ${r.projectId ?? 'none'}`];
  r.steps.forEach((s, i) => lines.push(`  ${String(i + 1).padStart(2)} ${s.outcome === 'passed' ? 'pass' : s.outcome.toUpperCase()} ${s.tool} ${JSON.stringify(s.args).slice(0, 90)} — ${(s.ms / 1000).toFixed(1)} s, ${s.clicks} clicks${s.jobMs !== undefined ? `, jobs ${(s.jobMs / 60000).toFixed(1)} min` : ''}${s.error ? `\n       ${s.error}` : ''}`));
  const passed = r.steps.filter((s) => s.outcome === 'passed').length;
  lines.push(`Steps passed: ${passed} of ${r.steps.length}; total time ${(r.clickMs / 60000).toFixed(1)} min, ${r.steps.reduce((n, s) => n + s.clicks, 0)} clicks`);
  if (r.left === undefined) lines.push('Saved song against the finished one: not compared (a step failed)');
  else {
    lines.push(`Saved song (project ${r.compared?.projectId}, song ${r.compared?.songId}) against the finished one (project ${r.compared?.finishedProjectId}): ${r.left.length} left`);
    for (const d of r.left) lines.push(`  - ${d.where}: ${d.what}`);
  }
  return lines.join('\n');
}
