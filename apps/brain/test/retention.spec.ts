// The storage clean-up (src/retention.ts; owner 2026-12-19: "change the app so it doesn't run up a bill like that"):
// old task records and their snapshots, finished tasks' folders, songs only old tasks kept, unnamed takes, other
// songs' renders, stale playback copies and old DAW exports go; what a project's current song and the live app need
// stays.

import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { DawExportService } from '../src/export/dawExportService.js';
import { PlaybackService } from '../src/render/playbackService.js';
import { expiredTasks, keptTasks, StorageRetention, TASK_KEEP_MS } from '../src/retention.js';
import { openSongsStore, type SongsStore, type TaskHead, type TaskKind } from '../src/store.js';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const DAY = 24 * 3600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const OWNER = 'owner-1';

/** A stored song row (the store reads only these fields when saving). */
function putSong(store: SongsStore, id: string, canonical = `{"id-free":"${id}x"}`): void {
  store.put({ id, song: { genre: 'brightPop', key: 'C', bpm: 100, generator: { seed: 's' } } as unknown as Song, canonical, hash: `${id}hash`, createdAt: iso(NOW) });
}

let n = 0;
/** A task id (a UUID, as the brain makes them). */
const taskId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

function addTask(store: SongsStore, o: { songId: string; kind: TaskKind; state: 'running' | 'ready' | 'done' | 'failed'; startedMs: number; finishedMs?: number; input?: string; options?: unknown; result?: unknown }): string {
  const id = taskId();
  store.insertTask({ id, ownerId: OWNER, songId: o.songId === '' ? null : o.songId, kind: o.kind, input: o.input ?? '{}', startedAt: iso(o.startedMs), ...(o.options !== undefined ? { options: o.options } : {}) });
  if (o.state !== 'running') store.setTaskState(id, { state: o.state, result: o.result ?? null, message: null, finishedAt: o.state === 'ready' ? iso(o.finishedMs ?? o.startedMs) : iso(o.finishedMs ?? o.startedMs) });
  return id;
}

const head = (o: Partial<TaskHead> & Pick<TaskHead, 'id' | 'kind' | 'state' | 'startedAt'>): TaskHead => ({ ownerId: OWNER, songId: 'aaaaaaaaaaaaaaaa', finishedAt: o.startedAt, options: null, result: null, ...o });

describe('which tasks are kept', () => {
  it('keeps the latest and the latest done of each kind on a current song, and what they name; expires the rest after a week', () => {
    const old = iso(NOW - 30 * DAY);
    const heads = [
      head({ id: 'sing-old', kind: 'sing', state: 'done', startedAt: iso(NOW - 40 * DAY) }),
      head({ id: 'sing-done', kind: 'sing', state: 'done', startedAt: old }),
      head({ id: 'sing-failed', kind: 'sing', state: 'failed', startedAt: iso(NOW - 20 * DAY) }),
      head({ id: 'perf', kind: 'castingPerformance', state: 'done', startedAt: iso(NOW - 50 * DAY) }),
      head({ id: 'script', kind: 'castingScript', state: 'done', startedAt: old, options: JSON.stringify({ performanceTaskId: 'perf' }) }),
      head({ id: 'recent', kind: 'sing', state: 'done', startedAt: iso(NOW - 2 * DAY) }),
      head({ id: 'gone-song', songId: 'bbbbbbbbbbbbbbbb', kind: 'sing', state: 'done', startedAt: old }),
      head({ id: 'running', kind: 'aceLayer', state: 'running', startedAt: old, finishedAt: null }),
    ];
    const kept = keptTasks(heads, new Set(['aaaaaaaaaaaaaaaa']));
    // the latest (and latest done) sing; the only performance, script and layer; nothing on a song that is gone
    expect([...kept].sort()).toEqual(['perf', 'recent', 'running', 'script']);
    expect(expiredTasks(heads, kept, NOW).sort()).toEqual(['gone-song', 'sing-done', 'sing-failed', 'sing-old']);
  });

  it('keeps a task a kept task names by id (a casting chain), however old', () => {
    const perf = '11111111-1111-4111-8111-111111111111';
    const heads = [
      head({ id: perf, kind: 'castingPerformance', state: 'done', startedAt: iso(NOW - 50 * DAY) }),
      head({ id: 'perf-newer', kind: 'castingPerformance', state: 'done', startedAt: iso(NOW - 10 * DAY) }),
      head({ id: 'script', kind: 'castingScript', state: 'done', startedAt: iso(NOW - 40 * DAY), options: JSON.stringify({ performanceTaskId: perf }) }),
    ];
    const kept = keptTasks(heads, new Set(['aaaaaaaaaaaaaaaa']));
    expect(kept.has(perf)).toBe(true);
    expect(expiredTasks(heads, kept, NOW)).toEqual([]);
  });

  it('refuses a finished task without a finish time', () => {
    expect(() => expiredTasks([head({ id: 'x', kind: 'sing', state: 'done', startedAt: iso(NOW), finishedAt: null })], new Set(), NOW)).toThrow(/no finish time/u);
  });
});

describe('the sweep', () => {
  function setup() {
    const root = mkdtempSync(join(tmpdir(), 'retention-spec-'));
    const dirs = { tasks: join(root, 'task-files'), takes: join(root, 'vocal-takes'), school: join(root, 'school-takes') };
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    const dbPath = join(root, 'songs.sqlite');
    const store = openSongsStore({ path: dbPath });
    const songExists = (id: string) => new Database(dbPath, { readonly: true }).prepare('SELECT 1 FROM songs WHERE id = ?').get(id) !== undefined;
    const forgotten: string[] = [];
    const renders = { storedSongIds: () => ['cccccccccccccccc', 'dddddddddddddddd'], forget: (id: string) => void forgotten.push(id) };
    const retention = new StorageRetention({ store, taskFilesDir: dirs.tasks, vocalTakesDir: dirs.takes, schoolTakesDir: dirs.school, renders, liveEngineKey: 'eeeeeeeeeeeeeeee', now: () => NOW });
    return { root, dirs, store, retention, forgotten, songExists };
  }
  const folder = (dir: string, id: string) => {
    mkdirSync(join(dir, id, 'sing'), { recursive: true });
    writeFileSync(join(dir, id, 'sing', 'take.wav'), 'x');
  };
  const old = (path: string, ms: number) => utimesSync(path, new Date(ms), new Date(ms));

  it('deletes old tasks, the songs only they kept, finished folders, unnamed old takes and other songs\' renders', () => {
    const { dirs, store, retention, forgotten, songExists } = setup();
    const shaKept = 'a'.repeat(64);
    const shaOld = 'b'.repeat(64);
    const shaNew = 'c'.repeat(64);
    const shaSchool = 'd'.repeat(64);
    const shaTask = 'e'.repeat(64);
    putSong(store, 'cccccccccccccccc', JSON.stringify({ uri: `vocal-take:${shaKept}.ogg` }));
    store.upsertProject({ ownerId: OWNER, songId: 'cccccccccccccccc', title: 'Current', createdAt: iso(NOW), updatedAt: iso(NOW) });
    putSong(store, '1111111111111111'); // named only in an old task's input
    putSong(store, '2222222222222222'); // named by a recent task's input
    const oldSing = addTask(store, { songId: 'cccccccccccccccc', kind: 'sing', state: 'done', startedMs: NOW - 30 * DAY, input: '{"from":"1111111111111111"}' });
    const latestSing = addTask(store, { songId: 'cccccccccccccccc', kind: 'sing', state: 'done', startedMs: NOW - 20 * DAY, result: { uri: `vocal-take:${shaTask}.ogg` } });
    const recentFx = addTask(store, { songId: 'cccccccccccccccc', kind: 'vocalFx', state: 'done', startedMs: NOW - 2 * DAY, input: '{"from":"2222222222222222"}' });
    const ready = addTask(store, { songId: 'cccccccccccccccc', kind: 'aceLayer', state: 'ready', startedMs: NOW - 9 * DAY });
    const running = addTask(store, { songId: 'cccccccccccccccc', kind: 'adlibs', state: 'running', startedMs: NOW - DAY });
    const freshFail = addTask(store, { songId: 'cccccccccccccccc', kind: 'transcribe', state: 'failed', startedMs: NOW - 3600_000 });
    const soundtrack = addTask(store, { songId: 'cccccccccccccccc', kind: 'castingSoundtrack', state: 'done', startedMs: NOW - 40 * DAY });
    for (const id of [oldSing, latestSing, recentFx, ready, running, freshFail, soundtrack]) folder(dirs.tasks, id);
    const stray = taskId();
    folder(dirs.tasks, stray); // a folder no task row has
    mkdirSync(join(dirs.tasks, 'avatar-builds', 'x'), { recursive: true });
    for (const [sha, ms] of [[shaKept, NOW - 9 * DAY], [shaOld, NOW - 9 * DAY], [shaNew, NOW - 3600_000], [shaSchool, NOW - 9 * DAY], [shaTask, NOW - 9 * DAY]] as const) {
      writeFileSync(join(dirs.takes, `${sha}.ogg`), 'x');
      old(join(dirs.takes, `${sha}.ogg`), ms);
    }
    writeFileSync(join(dirs.school, `${shaSchool}.ogg`), 'x');

    const report = retention.sweepFull({ atStart: true });

    expect(store.getTask(OWNER, oldSing)).toBeUndefined();
    for (const id of [latestSing, recentFx, ready, running, freshFail, soundtrack]) expect(store.getTask(OWNER, id)).toBeDefined();
    expect(songExists('1111111111111111')).toBe(false);
    expect(songExists('2222222222222222')).toBe(true);
    expect(songExists('cccccccccccccccc')).toBe(true);
    expect(readdirSync(dirs.tasks).sort()).toEqual([ready, running, freshFail, soundtrack, 'avatar-builds'].sort());
    expect(readdirSync(dirs.takes).sort()).toEqual([shaKept, shaNew, shaSchool, shaTask].map((s) => `${s}.ogg`).sort());
    expect(forgotten).toEqual(['dddddddddddddddd']);
    expect(report).toMatchObject({ tasks: 1, songs: 1, takes: 1, renders: 1, taskFolders: 4 });
  });

  it('keeps only this engine\'s shared live files at start-up, and owners\' castings touched in the last week', () => {
    const { dirs, retention } = setup();
    const live = join(dirs.tasks, 'live');
    for (const p of ['shared/eeeeeeeeeeeeeeee', 'shared/ffffffffffffffff', 'optimized/x', '0123456789abcdef/aaaaaaaaaaaaaaaa', '0123456789abcdef/bbbbbbbbbbbbbbbb']) mkdirSync(join(live, p), { recursive: true });
    old(join(live, '0123456789abcdef/aaaaaaaaaaaaaaaa'), NOW - 30 * DAY);
    expect(retention.sweepLight({ atStart: false }).live).toBe(0);
    expect(retention.sweepLight({ atStart: true }).live).toBe(2);
    expect(readdirSync(join(live, 'shared'))).toEqual(['eeeeeeeeeeeeeeee']);
    expect(readdirSync(join(live, '0123456789abcdef'))).toEqual(['bbbbbbbbbbbbbbbb']);
    expect(readdirSync(join(live, 'optimized'))).toEqual(['x']);
  });

  it('expires on the clock: a task finished just under a week ago stays', () => {
    const { store, retention } = setup();
    putSong(store, 'cccccccccccccccc');
    store.upsertProject({ ownerId: OWNER, songId: 'cccccccccccccccc', title: 'Current', createdAt: iso(NOW), updatedAt: iso(NOW) });
    const a = addTask(store, { songId: 'cccccccccccccccc', kind: 'sing', state: 'done', startedMs: NOW - TASK_KEEP_MS + 3600_000 });
    addTask(store, { songId: 'cccccccccccccccc', kind: 'sing', state: 'done', startedMs: NOW - 3600_000 });
    retention.sweepFull({ atStart: false });
    expect(store.getTask(OWNER, a)).toBeDefined();
  });
});

describe('the playback cache and DAW exports', () => {
  it('drops other lowering versions, and other songs\' copies once they are a day old', () => {
    const root = mkdtempSync(join(tmpdir(), 'playback-sweep-'));
    for (const p of ['v1/cccccccccccccccc', 'v2/cccccccccccccccc', 'v2/dddddddddddddddd', 'v2/eeeeeeeeeeeeeeee', 'v2/ffffffffffffffff.tmp-1-2']) mkdirSync(join(root, p), { recursive: true });
    for (const p of ['v2/dddddddddddddddd', 'v2/ffffffffffffffff.tmp-1-2']) utimesSync(join(root, p), new Date(NOW - 2 * DAY), new Date(NOW - 2 * DAY));
    const playback = Object.assign(Object.create(PlaybackService.prototype) as PlaybackService, { config: { playbackDir: root }, loweringVersion: 'v2', lowering: new Map() });
    const gone = playback.sweep(new Set(['cccccccccccccccc']), NOW, DAY);
    expect(gone.sort()).toEqual(['v1', join('v2', 'dddddddddddddddd'), join('v2', 'ffffffffffffffff.tmp-1-2')].sort());
    expect(readdirSync(join(root, 'v2')).sort()).toEqual(['cccccccccccccccc', 'eeeeeeeeeeeeeeee']);
  });

  it('drops exports of an earlier run at once and finished ones after a day', () => {
    const root = mkdtempSync(join(tmpdir(), 'daw-sweep-'));
    const ids = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000d'];
    for (const id of ids) mkdirSync(join(root, id));
    utimesSync(join(root, ids[1]!), new Date(NOW - 2 * DAY), new Date(NOW - 2 * DAY));
    utimesSync(join(root, ids[3]!), new Date(NOW - 2 * DAY), new Date(NOW - 2 * DAY));
    const jobs = new Map([
      [ids[1]!, { id: ids[1]!, state: 'done' }],
      [ids[2]!, { id: ids[2]!, state: 'done' }],
      [ids[3]!, { id: ids[3]!, state: 'stems' }],
    ]);
    const exports = Object.assign(Object.create(DawExportService.prototype) as DawExportService, { config: { exportsDir: root }, jobs });
    expect(exports.sweep(NOW, DAY).sort()).toEqual([ids[0]!, ids[1]!].sort());
    expect(readdirSync(root).sort()).toEqual([ids[2]!, ids[3]!].sort());
  });
});
