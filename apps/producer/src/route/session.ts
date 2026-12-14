// The route a recorded session follows (Plan 2 Task 7): the steps the route check planned and proved (route.json, from
// the route CLI), with New song first, as the dress rehearsal does it. The desk checks each tool the producer calls
// against the next step, and compares the saved song with the finished one before the session may end.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';
import { GENRE_LABELS } from '@casperaki/song-schema/genres';

import { diffSongs, effectiveMix, sorted, type Difference, type RackChain } from './diff.js';
import type { Group, RouteStep } from './plan.js';

/** A step of the session: a planned route step, or the New song that starts it (group 'start'). */
export interface SessionStep {
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly group: Group | 'start';
  readonly show: 'full' | 'batch';
  readonly why: string;
}

export interface DeskRoute {
  /** The finished song's project (the song the route rebuilds). */
  readonly projectId: string;
  /** The template project the route check made on the test brain. */
  readonly templateProjectId: string;
  readonly steps: readonly SessionStep[];
  readonly finished: { readonly song: Song; readonly mix: MixOverrides | null; readonly standard: readonly RackChain[] };
}

/** New song with the finished song's style, key, tempo and seed: the template the route starts from. */
export function startStep(final: Song): SessionStep {
  const gen = final.generator?.params as { genre?: string; key?: string; bpm?: number } | undefined;
  const seed = final.generator?.seed;
  if (gen?.genre === undefined || gen.key === undefined || gen.bpm === undefined || seed === undefined) {
    throw new Error(`The finished song has no generator genre, key, bpm or seed (${JSON.stringify({ genre: gen?.genre, key: gen?.key, bpm: gen?.bpm, seed })})`);
  }
  const label = (GENRE_LABELS as Readonly<Record<string, string>>)[gen.genre];
  if (label === undefined) throw new Error(`The finished song's genre ${gen.genre} has no name in GENRE_LABELS`);
  return {
    tool: 'new_song',
    args: { genre: gen.genre, key: gen.key, bpm: gen.bpm, seed: String(seed) },
    group: 'start',
    show: 'full',
    why: `I start a new ${label} song in ${gen.key} at ${gen.bpm} beats per minute, and type in the seed number ${String(seed)}: the same seed always gives the same starting template, so anyone can follow along from the same place.`,
  };
}

/**
 * Reads a route the route CLI wrote (route.json, with finished-song.json beside it). Throws for a route that left a
 * difference or had a refused step: it does not land on the finished song.
 */
export function loadRoute(routeFile: string): DeskRoute {
  const route = JSON.parse(readFileSync(routeFile, 'utf8')) as {
    projectId?: unknown;
    templateProjectId?: unknown;
    steps?: RouteStep[];
    refused?: { step: RouteStep; error: string }[];
    left?: Difference[];
  };
  if (typeof route.projectId !== 'string' || typeof route.templateProjectId !== 'string' || !Array.isArray(route.steps) || !Array.isArray(route.refused) || !Array.isArray(route.left)) {
    throw new Error(`${routeFile} is not a route (it wants projectId, templateProjectId, steps, refused and left)`);
  }
  if (route.refused.length > 0) throw new Error(`${routeFile}: the route check refused ${route.refused.length} step(s): ${route.refused.map((r) => `${r.step.tool}: ${r.error}`).join('; ')}`);
  if (route.left.length > 0) throw new Error(`${routeFile}: the route leaves ${route.left.length} difference(s) from the finished song: ${route.left.map((d) => `${d.where}: ${d.what}`).join('; ')}`);
  const finishedFile = join(dirname(routeFile), 'finished-song.json');
  const finished = JSON.parse(readFileSync(finishedFile, 'utf8')) as DeskRoute['finished'];
  if (finished.song === undefined || finished.mix === undefined || !Array.isArray(finished.standard)) throw new Error(`${finishedFile} wants song, mix and standard`);
  return { projectId: route.projectId, templateProjectId: route.templateProjectId, steps: [startStep(finished.song), ...route.steps], finished };
}

/** Whether a call is this step: the same tool and the same arguments (the order of keys does not matter). */
export const sameStep = (step: Pick<SessionStep, 'tool' | 'args'>, name: string, args: unknown): boolean =>
  step.tool === name && JSON.stringify(sorted(step.args)) === JSON.stringify(sorted(args));

/** What the saved song and its mix still differ in from the finished song (the route check's comparison). */
export function routeDifferences(saved: { readonly song: Song; readonly mix: MixOverrides | null }, finished: DeskRoute['finished']): Difference[] {
  return diffSongs(saved.song, finished.song, effectiveMix(saved.mix, finished.standard), effectiveMix(finished.mix, finished.standard));
}
