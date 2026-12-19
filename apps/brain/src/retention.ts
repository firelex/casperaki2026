// Storage clean-up (owner 2026-12-19: "change the app so it doesn't run up a bill like that"; ~/casperaki-data had
// grown to 219 GB in four weeks). The brain keeps what a project's current song needs and what the app reads, and
// deletes the rest by itself:
//
// - Task records: a finished task (done or failed) goes TASK_KEEP_MS after it finished, with its song snapshot. Kept
//   whatever their age: the latest task, and the latest done task, of each kind on each project's current song (and on
//   no song): the Lyrics window's reasoning, the singers and castings pages and live casting read them; and every
//   task such a kept task names (a casting's script, soundtrack and performance name each other).
// - Task folders (<BRAIN_TASK_FILES_DIR>/<task id>): a finished task's folder goes at the next sweep. A sung, layered
//   or uploaded take is copied into the takes folder before its task is ready, and the song names only those copies
//   (vocal-take:<sha256>), so no song needs a task folder. Only the kept casting tasks keep theirs (live casting and
//   the casting pages play their soundtrack, performance and video from it). Running and ready tasks keep theirs, and
//   a failed task keeps its folder for RETRY_KEEP_MS (Retry may need what is in it).
// - Songs: a song no project, kept version or task uses is deleted (old task snapshots kept them alive).
// - Takes (<BRAIN_VOCAL_TAKES_DIR>/<sha256>.*): a take no stored song or task names goes once it is TAKE_GRACE_MS old
//   (a running task stores its takes before its result names them); the school's lesson takes stay.
// - Renders: only each project's current song keeps its render.
// - Playback cache: other lowering versions go; in this one, songs that are no project's current song once they are
//   PLAYBACK_KEEP_MS old.
// - DAW exports: a day after they finish, and at start-up every earlier run's (their jobs lived in memory).
// - Live casting staging: at start-up, the shared files of other engine versions, and owners' staged castings not
//   touched for LIVE_KEEP_MS (staged again when played).
// - The database: the write-ahead log is emptied (and freed pages handed back) after every sweep.
//
// `sweepLight` runs every LIGHT_EVERY_MS; `sweepFull` (the light sweep plus task records, songs and takes, which read
// every stored song) at start-up and every FULL_EVERY_MS. Anything unexpected throws: nothing is guessed.

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { SongsStore, TaskHead, TaskKind } from './store.js';

export const TASK_KEEP_MS = 7 * 24 * 3600_000;
export const TAKE_GRACE_MS = 24 * 3600_000;
/** How long a failed task keeps its folder: Retry may need what is in it (a transcription's recording). */
export const RETRY_KEEP_MS = 24 * 3600_000;
export const PLAYBACK_KEEP_MS = 24 * 3600_000;
export const DAW_EXPORT_KEEP_MS = 24 * 3600_000;
export const LIVE_KEEP_MS = 7 * 24 * 3600_000;
export const LIGHT_EVERY_MS = 10 * 60_000;
export const FULL_EVERY_MS = 24 * 3600_000;

/** The kinds whose kept tasks keep their files folder: live casting and the casting pages read it. */
export const CASTING_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>(['castingScript', 'castingSoundtrack', 'castingPerformance', 'castingVideo']);

const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const TAKE_FILE = /^([0-9a-f]{64})\.[a-z0-9]+$/u;
const KEY = /^[0-9a-f]{16}$/u;

export interface RetentionDeps {
  readonly store: SongsStore;
  readonly taskFilesDir?: string | undefined;
  readonly vocalTakesDir?: string | undefined;
  /** The lesson songs' takes (apps/brain/data/school-takes): copied into the takes folder at start-up, never swept. */
  readonly schoolTakesDir: string;
  readonly renders?: { storedSongIds(): string[]; forget(songId: string): void } | undefined;
  readonly playback?: { sweep(keep: ReadonlySet<string>, nowMs: number, olderThanMs: number): string[] } | undefined;
  readonly dawExports?: { sweep(nowMs: number, keepMs: number): string[] } | undefined;
  /** The live casting engine's files key: its shared staging folder is the one kept. */
  readonly liveEngineKey: string;
  readonly now: () => number;
}

export interface SweepReport {
  tasks: number;
  taskFolders: number;
  songs: number;
  takes: number;
  renders: number;
  playback: number;
  dawExports: number;
  live: number;
  walBusy: boolean;
}

/** The tasks kept whatever their age (see the top of the file). */
export function keptTasks(heads: readonly TaskHead[], currentSongIds: ReadonlySet<string>): Set<string> {
  const latest = new Map<string, TaskHead>();
  const latestDone = new Map<string, TaskHead>();
  for (const t of heads) {
    if (t.songId !== '' && !currentSongIds.has(t.songId)) continue;
    const key = `${t.ownerId}\0${t.songId}\0${t.kind}`;
    const a = latest.get(key);
    if (!a || t.startedAt > a.startedAt) latest.set(key, t);
    if (t.state === 'done') {
      const b = latestDone.get(key);
      if (!b || t.startedAt > b.startedAt) latestDone.set(key, t);
    }
  }
  const kept = new Set<string>([...latest.values(), ...latestDone.values()].map((t) => t.id));
  // and every task a kept one names, until no more are added
  const byId = new Map(heads.map((t) => [t.id, t]));
  const queue = [...kept];
  while (queue.length > 0) {
    const t = byId.get(queue.pop()!)!;
    for (const text of [t.options ?? '', t.result ?? '']) {
      for (const m of text.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu)) {
        if (byId.has(m[0]) && !kept.has(m[0])) {
          kept.add(m[0]);
          queue.push(m[0]);
        }
      }
    }
  }
  return kept;
}

/** When a finished task finished (ms); throws when it has no finish time. */
function finishedMs(t: TaskHead): number {
  if (t.finishedAt === null) throw new Error(`task ${t.id} is ${t.state} but has no finish time`);
  const ms = Date.parse(t.finishedAt);
  if (Number.isNaN(ms)) throw new Error(`task ${t.id} has an unreadable finish time "${t.finishedAt}"`);
  return ms;
}

/** The finished tasks past TASK_KEEP_MS that nothing keeps. */
export function expiredTasks(heads: readonly TaskHead[], kept: ReadonlySet<string>, nowMs: number): string[] {
  return heads
    .filter((t) => {
      if (t.state !== 'done' && t.state !== 'failed') return false;
      return !kept.has(t.id) && nowMs - finishedMs(t) > TASK_KEEP_MS;
    })
    .map((t) => t.id);
}

export class StorageRetention {
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly deps: RetentionDeps) {}

  /** The first full sweep (at start-up), then the light and full sweeps on their timers. */
  start(): SweepReport {
    const report = this.sweepFull({ atStart: true });
    this.timers.push(setInterval(() => this.logged('light', () => this.sweepLight({ atStart: false })), LIGHT_EVERY_MS).unref());
    this.timers.push(setInterval(() => this.logged('full', () => this.sweepFull({ atStart: false })), FULL_EVERY_MS).unref());
    return report;
  }

  stop(): void {
    for (const t of this.timers.splice(0)) clearInterval(t);
  }

  /** Task records, songs and takes, then the light sweep. */
  sweepFull({ atStart }: { atStart: boolean }): SweepReport {
    const { store, now } = this.deps;
    const nowMs = now();
    const current = new Set(store.listProjectSongIds());
    const heads = store.listTaskHeads();
    const expired = expiredTasks(heads, keptTasks(heads, current), nowMs);
    store.deleteFinishedTasks(expired);
    const songs = store.dropOrphanSongs().length;
    const takes = this.sweepTakes(nowMs);
    const light = this.sweepLight({ atStart });
    return { ...light, tasks: expired.length, songs, takes };
  }

  /** Task folders, renders, playback cache, DAW exports, live staging (at start-up) and the database's log. */
  sweepLight({ atStart }: { atStart: boolean }): SweepReport {
    const { store, now, renders, playback, dawExports } = this.deps;
    const nowMs = now();
    const current = new Set(store.listProjectSongIds());
    const heads = store.listTaskHeads();
    const taskFolders = this.sweepTaskFolders(heads, keptTasks(heads, current), nowMs);
    let renderCount = 0;
    if (renders) {
      for (const id of renders.storedSongIds()) {
        if (current.has(id)) continue;
        renders.forget(id);
        renderCount += 1;
      }
    }
    const playbackCount = playback ? playback.sweep(current, nowMs, PLAYBACK_KEEP_MS).length : 0;
    const dawCount = dawExports ? dawExports.sweep(nowMs, DAW_EXPORT_KEEP_MS).length : 0;
    const live = atStart ? this.sweepLive(nowMs) : 0;
    const { busy } = store.compact();
    return { tasks: 0, taskFolders, songs: 0, takes: 0, renders: renderCount, playback: playbackCount, dawExports: dawCount, live, walBusy: busy };
  }

  private sweepTaskFolders(heads: readonly TaskHead[], kept: ReadonlySet<string>, nowMs: number): number {
    const dir = this.deps.taskFilesDir;
    if (dir === undefined || !existsSync(dir)) return 0;
    const byId = new Map(heads.map((t) => [t.id, t]));
    let count = 0;
    for (const name of readdirSync(resolve(dir))) {
      if (!TASK_ID.test(name)) continue; // avatar-builds, listening, live: their owners keep them
      const t = byId.get(name);
      const keep = t !== undefined && (t.state === 'running' || t.state === 'ready' || (CASTING_KINDS.has(t.kind) && kept.has(t.id)) || (t.state === 'failed' && nowMs - finishedMs(t) <= RETRY_KEEP_MS));
      if (keep) continue;
      rmSync(join(resolve(dir), name), { recursive: true, force: true });
      count += 1;
    }
    return count;
  }

  private sweepTakes(nowMs: number): number {
    const { vocalTakesDir, schoolTakesDir, store } = this.deps;
    if (vocalTakesDir === undefined || !existsSync(vocalTakesDir)) return 0;
    const named = store.namedShas();
    const school = new Set(readdirSync(schoolTakesDir));
    let count = 0;
    for (const name of readdirSync(resolve(vocalTakesDir))) {
      const m = TAKE_FILE.exec(name);
      if (!m || named.has(m[1]!) || school.has(name)) continue;
      const path = join(resolve(vocalTakesDir), name);
      if (nowMs - statSync(path).mtimeMs <= TAKE_GRACE_MS) continue;
      rmSync(path, { force: true });
      count += 1;
    }
    return count;
  }

  private sweepLive(nowMs: number): number {
    const dir = this.deps.taskFilesDir;
    if (dir === undefined) return 0;
    const live = join(resolve(dir), 'live');
    if (!existsSync(live)) return 0;
    let count = 0;
    const shared = join(live, 'shared');
    if (existsSync(shared)) {
      for (const key of readdirSync(shared)) {
        if (key === this.deps.liveEngineKey) continue;
        rmSync(join(shared, key), { recursive: true, force: true });
        count += 1;
      }
    }
    for (const owner of readdirSync(live)) {
      if (!KEY.test(owner)) continue; // shared, optimized
      for (const key of readdirSync(join(live, owner))) {
        const path = join(live, owner, key);
        if (nowMs - statSync(path).mtimeMs <= LIVE_KEEP_MS) continue;
        rmSync(path, { recursive: true, force: true });
        count += 1;
      }
    }
    return count;
  }

  private logged(which: string, sweep: () => SweepReport): void {
    const r = sweep();
    const parts = Object.entries(r).filter(([k, v]) => k !== 'walBusy' && v !== 0).map(([k, v]) => `${k} ${String(v)}`);
    if (parts.length > 0 || r.walBusy) console.log(`[retention] ${which} sweep deleted: ${parts.join(', ') || 'nothing'}${r.walBusy ? ' (the database log was busy)' : ''}`);
  }
}
