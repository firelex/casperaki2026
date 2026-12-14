// Carries out one producer tool: the brain dry-runs it (to catch a refusal off camera and to learn the result), the
// player clicks it in the Studio, and the page is checked against the dry run. Nothing is faked: a tool that changes
// the song is done by clicks only, and a click path that does not reach the dry run's result throws.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { CLICK_PATHS, OFF_SCREEN_TOOLS, PRO_MODE_ON } from '../../web/src/producer/clickPaths';
import type { BrainClient } from './brainClient.js';
import { PlayerError, type perform, type StepEvent } from './player.js';
import type { Studio } from './studio.js';

export type ToolOutcome =
  | { readonly kind: 'done'; readonly summary: string; readonly startMs: number; readonly endMs: number }
  | { readonly kind: 'refused'; readonly error: string; readonly startMs: number; readonly endMs: number };

export interface PerformDeps {
  readonly studio: Studio;
  readonly brain: BrainClient;
  readonly player: typeof perform;
  readonly now: () => number;
  /** Receives the player's step events (for the recording's cursor log). */
  readonly log: (event: StepEvent) => void;
  /** A folder (the episode's log folder) where a song mismatch writes both songs; without it the error only names the path. */
  readonly failureDir?: string;
}

const SETTLE_MS = 60_000;
/** How long the PRO button takes to show Pro mode on, and how often it is looked at. */
const PRO_MS = 10_000;
const PRO_POLL_MS = 200;

/** Pro mode on (the mixer's PRO button, clicked on screen), for the Pro tools (PRO_TOOLS); waits until the page says so.
 *  Nothing is clicked when it is on already. Whether the button was pressed. */
export async function proModeOn(deps: Pick<PerformDeps, 'studio' | 'player' | 'log' | 'now'> & { readonly sleep: (ms: number) => Promise<void> }): Promise<boolean> {
  const { studio, now } = deps;
  if ((await studio.snapshot()).pro) return false;
  await deps.player(studio, PRO_MODE_ON, deps.log, 'pro_mode');
  const deadline = now() + PRO_MS;
  while (!(await studio.snapshot()).pro) {
    if (now() > deadline) throw new Error(`Pro mode was not on ${PRO_MS} ms after the PRO button was pressed`);
    await deps.sleep(PRO_POLL_MS);
  }
  return true;
}
/** The first place where two parsed JSON values differ: its path and both values. Null when they are equal. */
export function firstDifference(a: unknown, b: unknown, path = '$'): { path: string; a: unknown; b: unknown } | null {
  if (isDeepStrictEqual(a, b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
  } else if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys) {
      const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return { path, a, b };
}

const jsonCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export async function performTool(deps: PerformDeps, name: string, args: unknown): Promise<ToolOutcome> {
  const { studio, brain, player, now } = deps;
  const startMs = now();
  // The previous tool's edit must be applied and rendered before the next one reads the page or clicks.
  await studio.waitSettled(SETTLE_MS);
  const before = await studio.snapshot();
  const dry = await brain.dryRun(name, args, before);
  if (!dry.ok) return { kind: 'refused', error: dry.error, startMs, endMs: now() };
  if (OFF_SCREEN_TOOLS.includes(name)) return { kind: 'done', summary: dry.summary, startMs, endMs: now() };

  const path = CLICK_PATHS[name];
  if (!path) throw new Error(`The producer has no click path for the tool ${name}`);
  if (path.check === 'exact' && dry.song === undefined) throw new Error(`The brain's dry run of ${name} returned no song, but its click path is checked exactly against it`);

  const steps = path.steps(args, before.song);
  const last = steps[steps.length - 1];
  if (last === undefined) throw new Error(`The click path of ${name} has no steps`);
  await player(studio, steps, deps.log, name);
  await studio.waitSettled(SETTLE_MS);
  const after = await studio.snapshot();

  const fail = (message: string): never => {
    throw new PlayerError(name, steps.length - 1, last, message);
  };
  // Playback the producer started runs on until the producer says stop.
  // (A song that simply reached its end is not a cut.)
  if (before.playing && !after.playing && name !== 'stop') {
    if (!after.ended) fail('The clicks stopped the playback before the song reached its end');
  }
  if (path.check === 'exact') {
    const page = jsonCopy(after.song);
    const brainSong = jsonCopy(dry.song);
    const diff = firstDifference(page, brainSong);
    if (diff) {
      let files = '';
      if (deps.failureDir !== undefined) {
        await mkdir(deps.failureDir, { recursive: true });
        const pageFile = join(deps.failureDir, `${name}-page-song.json`);
        const brainFile = join(deps.failureDir, `${name}-brain-song.json`);
        await writeFile(pageFile, JSON.stringify(page, null, 2));
        await writeFile(brainFile, JSON.stringify(brainSong, null, 2));
        files = ` Both songs are in ${pageFile} and ${brainFile}.`;
      }
      fail(`The song in the Studio after the clicks is not the song the brain computed for this tool. First difference at ${diff.path}: the Studio has ${JSON.stringify(diff.a)}, the brain has ${JSON.stringify(diff.b)}.${files}`);
    }
  } else if (path.check !== 'none') {
    const problem = path.check(before, after, args);
    if (problem !== null) fail(problem);
  }
  return { kind: 'done', summary: dry.summary, startMs, endMs: now() };
}
