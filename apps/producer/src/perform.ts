// Carries out one producer tool: the brain dry-runs it (to catch a refusal off camera and to learn the result), the
// player clicks it in the Studio, and the page is checked against the dry run. Nothing is faked: a tool that changes
// the song is done by clicks only, and a click path that does not reach the dry run's result throws.

import { isDeepStrictEqual } from 'node:util';

import { CLICK_PATHS, OFF_SCREEN_TOOLS } from '../../web/src/producer/clickPaths';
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
  /** Receives the player's step events (for the recording's cursor log); none by default. */
  readonly log?: (event: StepEvent) => void;
}

const SETTLE_MS = 60_000;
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
  await player(studio, steps, deps.log ?? (() => {}), name);
  await studio.waitSettled(SETTLE_MS);
  const after = await studio.snapshot();

  const fail = (message: string): never => {
    throw new PlayerError(name, steps.length - 1, last, message);
  };
  // Playback the producer started runs on until the producer says stop.
  if (before.playing && !after.playing && name !== 'stop') fail('The clicks stopped the playback');
  if (path.check === 'exact') {
    if (!isDeepStrictEqual(jsonCopy(after.song), jsonCopy(dry.song))) fail('The song in the Studio after the clicks is not the song the brain computed for this tool');
  } else if (path.check !== 'none') {
    const problem = path.check(before, after, args);
    if (problem !== null) fail(problem);
  }
  return { kind: 'done', summary: dry.summary, startMs, endMs: now() };
}
