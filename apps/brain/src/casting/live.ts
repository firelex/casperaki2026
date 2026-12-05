// The live player's casting (docs/superpowers/specs/2026-12-05-realtime-casting-design.md, "The live player"): the
// engine stages the casting's files (people, packs, clips, sets) into a folder the brain serves, and the player gets a
// manifest: which composition, its size and length, its props and where its files and soundtrack are. A folder is
// staged once per engine input (its key) and reused; staging goes to a temporary folder first, so a half-staged one
// is never served.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CastingVideoInput, Orientation, VideoPlan } from '@casperaki/video';

export interface LiveCastingManifest {
  readonly key: string;
  readonly compositionId: string;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly props: unknown;
  /** The staged files' URL folder (ends with "/"): the scene's staticFile paths are relative to it. */
  readonly filesBase: string;
  readonly audioUrl: string;
}

/** 16 hex characters fixed by the engine input, the orientation and `salt` (the engine's version and the people
 *  files' times): an edited avatar, another choice, a new engine or a rebuilt VRM is another key. */
export function liveCastingKey(input: CastingVideoInput, orientation: Orientation, salt: string): string {
  return createHash('sha256').update(orientation).update('\0').update(salt).update('\0').update(JSON.stringify(input)).digest('hex').slice(0, 16);
}

/** Stagings under way, by folder: a second request for the same casting waits for the first. */
const staging = new Map<string, Promise<LiveCastingManifest>>();

const MANIFEST = 'manifest.json';
export const LIVE_PUBLIC = 'public';

/** Stages the casting into `dir` (its files in dir/public) unless that was done, and returns its manifest. */
export function stageLiveCasting(args: Parameters<typeof stageOnce>[0]): Promise<LiveCastingManifest> {
  const running = staging.get(args.dir);
  if (running) return running;
  const p = stageOnce(args).finally(() => staging.delete(args.dir));
  staging.set(args.dir, p);
  return p;
}

async function stageOnce(args: {
  dir: string;
  plan: () => Promise<VideoPlan>;
  /** Stages the plan into a folder (the engine's stageLiveFiles). */
  stage: (plan: VideoPlan, dir: string) => Promise<void>;
  audioUrl: string;
  manifest: Omit<LiveCastingManifest, 'compositionId' | 'props'>;
}): Promise<LiveCastingManifest> {
  const manifestPath = join(args.dir, MANIFEST);
  if (existsSync(manifestPath)) return JSON.parse(readFileSync(manifestPath, 'utf8')) as LiveCastingManifest;
  const plan = await args.plan();
  const tmp = join(args.dir, `${LIVE_PUBLIC}.tmp-${process.pid}-${Date.now()}`);
  rmSync(join(args.dir, LIVE_PUBLIC), { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  try {
    await args.stage(plan, tmp);
    renameSync(tmp, join(args.dir, LIVE_PUBLIC));
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  const manifest: LiveCastingManifest = { ...args.manifest, compositionId: plan.id, props: plan.props(args.audioUrl) };
  // Written whole, then renamed: a reader never meets half a manifest.
  writeFileSync(`${manifestPath}.tmp-${process.pid}`, JSON.stringify(manifest));
  renameSync(`${manifestPath}.tmp-${process.pid}`, manifestPath);
  return manifest;
}
