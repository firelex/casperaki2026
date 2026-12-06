// The live player's casting (docs/superpowers/specs/2026-12-05-realtime-casting-design.md, "The live player"): the
// engine stages the casting's files (people, packs, clips, sets) into a folder the brain serves, and the player gets a
// manifest: which composition, its size and length, its props and where its files and soundtrack are. A folder is
// staged once per engine input (its key) and reused; staging goes to a temporary folder first, so a half-staged one
// is never served.

import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { CastingVideoInput, Orientation, VideoPlan } from '@casperaki/video';

export interface LiveCastingManifest {
  readonly key: string;
  readonly compositionId: string;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly props: unknown;
  /** The casting's own files' URL folder (ends with "/"): the files in localFiles. */
  readonly filesBase: string;
  /** The URL folder shared by all castings (ends with "/"): every other file of the scene, at the same path. */
  readonly sharedBase: string;
  /** The scene's files that differ from the shared folder's (a user's own singer, a rebuilt file). */
  readonly localFiles: readonly string[];
  /** The soundtrack's MP3: the whole casting's, or (a judges-pending casting) the performance piece's. */
  readonly audioUrl: string;
  /** A judges-pending casting only (props.input.timeline.judgesPending): the hold piece's MP3, played from the
   *  performance's end while the judges' part is not there yet (mix.ts mixHoldPiece), and where in it (seconds) the
   *  verdict music is alone, which the player loops to the piece's end until the judges arrive. */
  readonly holdUrl?: string;
  readonly holdLoopFromSeconds?: number;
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
  /** The folder shared by all castings staged by this engine (served at manifest.sharedBase). */
  sharedDir: string;
  plan: () => Promise<VideoPlan>;
  /** Stages the plan into a folder (the engine's stageLiveFiles). */
  stage: (plan: VideoPlan, dir: string) => Promise<void>;
  /** Makes one staged file lighter for the browser, in place (browserFiles.ts). */
  optimize: (file: string) => Promise<void>;
  /** The soundtrack, compressed for the browser: its name in the staged folder (SOUNDTRACK, or PERFORMANCE_PIECE for
   *  a judges-pending casting) and what writes it to a path. */
  audio: { readonly name: string; readonly encode: (outPath: string) => void };
  /** A judges-pending casting's hold piece (staged as HOLD_PIECE): what writes its MP3, and where its loop starts. */
  hold?: { readonly encode: (outPath: string) => void; readonly loopFromSeconds: number };
  manifest: Omit<LiveCastingManifest, 'compositionId' | 'props' | 'localFiles' | 'audioUrl' | 'holdUrl' | 'holdLoopFromSeconds'>;
}): Promise<LiveCastingManifest> {
  const manifestPath = join(args.dir, MANIFEST);
  if (existsSync(manifestPath)) return JSON.parse(readFileSync(manifestPath, 'utf8')) as LiveCastingManifest;
  const plan = await args.plan();
  const tmp = join(args.dir, `${LIVE_PUBLIC}.tmp-${process.pid}-${Date.now()}`);
  rmSync(join(args.dir, LIVE_PUBLIC), { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  let localFiles: string[];
  try {
    await args.stage(plan, tmp);
    for (const f of filesBelow(tmp)) await args.optimize(join(tmp, f));
    localFiles = shareFiles(tmp, args.sharedDir);
    args.audio.encode(join(tmp, args.audio.name));
    args.hold?.encode(join(tmp, HOLD_PIECE));
    renameSync(tmp, join(args.dir, LIVE_PUBLIC));
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  const audioUrl = `${args.manifest.filesBase}${args.audio.name}`;
  const hold = args.hold ? { holdUrl: `${args.manifest.filesBase}${HOLD_PIECE}`, holdLoopFromSeconds: args.hold.loopFromSeconds } : {};
  const manifest: LiveCastingManifest = { ...args.manifest, localFiles, audioUrl, ...hold, compositionId: plan.id, props: livePlayerProps(plan.props(audioUrl)) };
  // Written whole, then renamed: a reader never meets half a manifest.
  writeFileSync(`${manifestPath}.tmp-${process.pid}`, JSON.stringify(manifest));
  renameSync(`${manifestPath}.tmp-${process.pid}`, manifestPath);
  return manifest;
}

/** The audience people the live player builds; the other seats are copies of them (quicker to load than the MP4's 15). */
export const LIVE_CROWD_PEOPLE = 5;

/** The scene's props for the live player: the MP4's, with a smaller audience. */
export function livePlayerProps(props: unknown): unknown {
  const crowd = (props as { crowd?: unknown }).crowd;
  if (!Array.isArray(crowd)) throw new Error('live casting: the engine gave the scene no audience (props.crowd)');
  return { ...(props as object), crowd: crowd.slice(0, LIVE_CROWD_PEOPLE) };
}

/** The casting's soundtrack in its folder (MP3: a tenth of the WAV). */
export const SOUNDTRACK = 'soundtrack.mp3';
/** A judges-pending casting's sound in its folder: the performance piece, and the hold piece. */
export const PERFORMANCE_PIECE = 'performance.mp3';
export const HOLD_PIECE = 'hold.mp3';

const sha1 = (file: string) => createHash('sha1').update(readFileSync(file)).digest('hex');

/** Every file below `dir`, as paths relative to it. */
function filesBelow(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesBelow(dir, r) : [r];
  });
}

/**
 * Moves the staged files that the shared folder has (or lacks: they are added) out of `staged`, so they are served
 * from the shared folder; returns the ones left, which differ from the shared folder's copy. A folder holding a glTF
 * is one unit (its files refer to each other by relative addresses): shared whole or kept whole. A shared file is
 * never changed once there: files arrive by a hard link, which fails when another casting got there first.
 */
export function shareFiles(staged: string, sharedDir: string): string[] {
  const files = filesBelow(staged);
  const unitOf = (f: string) => {
    const parts = f.split('/');
    for (let i = parts.length - 1; i > 0; i--) {
      const folder = parts.slice(0, i).join('/');
      if (files.some((g) => g.startsWith(`${folder}/`) && g.slice(folder.length + 1).indexOf('/') === -1 && g.endsWith('.gltf'))) return folder;
    }
    return f;
  };
  const units = new Map<string, string[]>();
  for (const f of files) units.set(unitOf(f), [...(units.get(unitOf(f)) ?? []), f]);
  const local: string[] = [];
  for (const unit of units.values()) {
    const same = unit.every((f) => {
      const to = join(sharedDir, f);
      if (!existsSync(to)) {
        mkdirSync(dirname(to), { recursive: true });
        try {
          linkSync(join(staged, f), to);
          return true;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        }
      }
      return sha1(to) === sha1(join(staged, f));
    });
    if (same) for (const f of unit) rmSync(join(staged, f));
    else local.push(...unit);
  }
  return local.sort();
}
