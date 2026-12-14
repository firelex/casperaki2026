// The dress rehearsal (review of Plan 2 Task 6): the whole route performed by clicks on the Studio of a test brain, as
// the episode will do it but without narration. New song (the finished song's style, key, tempo and seed) is clicked
// first, then every planned step through performTool (the brain's dry run, the clicks, and the page checked against the
// dry run or the path's check), then the saved song and its mix are compared with the finished song. A step that fails
// stops the rehearsal: the steps after it would start from a song the route did not plan for.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';

import { PRO_MODE_ON, PRO_TOOLS } from '../../../web/src/producer/clickPaths';
import { brainClient, cookieOf } from '../brainClient.js';
import type { ProducerConfig } from '../config.js';
import { performTool, type PerformDeps } from '../perform.js';
import { perform, type StepEvent } from '../player.js';
import { openStudio, type Studio } from '../studio.js';
import type { RouteCheck } from './check.js';
import { diffSongs, effectiveMix, type Difference } from './diff.js';

/** How long a step may leave the Studio busy (Write melody, Bring in, a render) before the next one. */
const SETTLE_MS = 300_000;
/** How long the PRO button takes to show Pro mode on. */
const PRO_MS = 10_000;

/** The songs database of the test brain (apps/producer/scripts/test-brain.sh: a copy of the live one). */
export const TEST_BRAIN_SONGS_DB = join(homedir(), 'casperaki-data', 'producer-test', 'songs.sqlite');
/** The projects rehearsals made on the test brain (their starting songs and the songs New song opened), by id: the
 *  next rehearsal clears them, and nothing else. */
const LEDGER = join(dirname(TEST_BRAIN_SONGS_DB), 'rehearsal-projects.json');

/** Throws unless the brain writes the test brain's songs database (as GET /api/producer/songs-db, the brain itself,
 *  says): the rehearsal deletes projects and saves edits. */
export function requireTestBrain(songsDbPath: string): void {
  if (songsDbPath !== TEST_BRAIN_SONGS_DB) throw new Error(`The rehearsal runs only on the test brain (scripts/test-brain.sh): this brain writes ${songsDbPath}, not the test brain's copy ${TEST_BRAIN_SONGS_DB}`);
}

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

export interface RehearsedStep {
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly outcome: 'passed' | 'refused' | 'failed';
  /** The refusal or failure, in words. */
  readonly error?: string;
  /** Milliseconds from the dry run to the page checked. */
  readonly ms: number;
  readonly clicks: number;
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
async function pageCall<T>(studio: Studio, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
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

/** Pro mode on (the mixer's PRO button), for the Pro tools; waits until the page says so. */
async function proModeOn(studio: Studio, log: (e: StepEvent) => void): Promise<void> {
  if ((await studio.snapshot()).pro) return;
  await perform(studio, PRO_MODE_ON, log, 'pro_mode');
  const deadline = Date.now() + PRO_MS;
  while (!(await studio.snapshot()).pro) {
    if (Date.now() > deadline) throw new Error(`Pro mode was not on ${PRO_MS} ms after the PRO button was pressed`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/**
 * Performs `check.steps` (planned and dry-run by checkRoute) by clicks, starting from New song, and compares the saved
 * song with the finished one. `outDir`: where a failing step leaves its screenshot and the two songs.
 */
export async function rehearseRoute(cfg: ProducerConfig, check: RouteCheck, finishedProjectId: string, outDir: string): Promise<Rehearsal> {
  mkdirSync(outDir, { recursive: true });
  const final = check.finished.song;
  const gen = final.generator?.params as { genre?: string; key?: string; bpm?: number } | undefined;
  const seed = final.generator?.seed;
  if (gen?.genre === undefined || gen.key === undefined || gen.bpm === undefined || seed === undefined) throw new Error('The finished song has no generator genre, key, bpm or seed');
  // The Studio opens on the check's template project; New song is clicked from a throwaway empty song.
  const studio = await openStudio(cfg, { songId: check.templateProjectId, headless: true });
  const events: StepEvent[] = [];
  const log = (e: StepEvent) => void events.push(e);
  try {
    requireTestBrain((await pageCall<{ path: string }>(studio, 'GET', '/api/producer/songs-db')).path);
    const brain = brainClient(cfg, await cookieOf(studio, cfg));
    await studio.waitSettled(SETTLE_MS);
    const ledger = readLedger();
    // New song is clicked from a throwaway empty song (recorded, so the next rehearsal clears it).
    const empty = await pageCall<{ project: { projectId: string } }>(studio, 'POST', '/api/songs/empty', { genre: gen.genre, key: gen.key, bpm: gen.bpm, title: `Rehearsal start ${new Date().toISOString()}` });
    writeLedger([...ledger, empty.project.projectId]);
    await studio.openSong(empty.project.projectId);
    await studio.waitSettled(SETTLE_MS);
    const { projects } = await pageCall<{ projects: { id: string; projectId: string; title: string }[] }>(studio, 'GET', '/api/songs');
    const clear = projectsToClear({ ledger, template: check.templateProjectId, finished: finishedProjectId, existing: projects.map((p) => p.projectId) });
    for (const id of clear) {
      const p = projects.find((x) => x.projectId === id)!;
      await pageCall(studio, 'DELETE', `/api/songs/${encodeURIComponent(p.id)}`);
      console.log(`[rehearse] deleted the test brain's project ${p.projectId} ("${p.title}"): ${id === check.templateProjectId ? "the check's template" : 'made by an earlier rehearsal'}`);
    }
    await studio.waitSettled(SETTLE_MS);
    /** The project a page address names (a project id, or a version id the project is or was on). */
    const projectOf = async (address: string) => (await pageCall<{ project: { projectId: string } }>(studio, 'GET', `/api/projects/${encodeURIComponent(address)}`)).project.projectId;
    let opened: string | undefined;
    const deps: PerformDeps = { studio, brain, player: perform, now: () => Date.now(), log, failureDir: outDir };
    const out: RehearsedStep[] = [];
    let clickMs = 0;
    const all = [{ tool: 'new_song', args: { genre: gen.genre, key: gen.key, bpm: gen.bpm, seed: String(seed) } as Record<string, unknown> }, ...check.steps.map((s) => ({ tool: s.tool, args: s.args }))];
    let failed = false;
    for (const step of all) {
      const clicksBefore = events.filter((e) => e.kind === 'click').length;
      const t0 = Date.now();
      try {
        if (PRO_TOOLS.includes(step.tool)) await proModeOn(studio, log);
        const r = await performTool(deps, step.tool, step.args);
        if (step.tool === 'new_song' && r.kind === 'done') {
          opened = await projectOf((await studio.snapshot()).songId);
          writeLedger([...readLedger(), opened]);
          checkRehearsedProject({ page: opened, opened, finished: finishedProjectId });
        }
        const ms = r.endMs - r.startMs;
        clickMs += ms;
        const clicks = events.filter((e) => e.kind === 'click').length - clicksBefore;
        if (r.kind === 'refused') {
          out.push({ tool: step.tool, args: step.args, outcome: 'refused', error: r.error, ms, clicks });
          failed = true;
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
  r.steps.forEach((s, i) => lines.push(`  ${String(i + 1).padStart(2)} ${s.outcome === 'passed' ? 'pass' : s.outcome.toUpperCase()} ${s.tool} ${JSON.stringify(s.args).slice(0, 90)} — ${(s.ms / 1000).toFixed(1)} s, ${s.clicks} clicks${s.error ? `\n       ${s.error}` : ''}`));
  const passed = r.steps.filter((s) => s.outcome === 'passed').length;
  lines.push(`Steps passed: ${passed} of ${r.steps.length}; total time ${(r.clickMs / 60000).toFixed(1)} min, ${r.steps.reduce((n, s) => n + s.clicks, 0)} clicks`);
  if (r.left === undefined) lines.push('Saved song against the finished one: not compared (a step failed)');
  else {
    lines.push(`Saved song (project ${r.compared?.projectId}, song ${r.compared?.songId}) against the finished one (project ${r.compared?.finishedProjectId}): ${r.left.length} left`);
    for (const d of r.left) lines.push(`  - ${d.where}: ${d.what}`);
  }
  return lines.join('\n');
}
