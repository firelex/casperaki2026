import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { PlayerError } from './player.js';
import { performTool, type PerformDeps } from './perform.js';

const song = (extra: Record<string, unknown> = {}) => ({ tracks: ['Bass'], songStructure: [{ name: 'verse' }], arrangement: { verse: { instruments: { Bass: true } } }, ...extra }) as never;
const withPart = (bars: number[]) => song({ arrangement: { verse: { instruments: { Bass: true }, overrides: { Bass: { bars } } } } });
const snap = (over: Record<string, unknown> = {}) => ({ songId: 's1', song: song(), playing: false, settling: false, jobs: [], mixer: { muted: [], soloed: [] }, unsaved: false, ...over }) as never;

function fakes(opts: { snaps?: unknown[]; dry?: unknown; order?: string[]; failureDir?: string } = {}) {
  const order = opts.order ?? [];
  const snaps = [...(opts.snaps ?? [snap(), snap()])];
  const studio = {
    waitSettled: vi.fn(async () => void order.push('settle')),
    snapshot: vi.fn(async () => {
      order.push('snapshot');
      return snaps.length > 1 ? snaps.shift() : snaps[0];
    }),
  };
  const brain = { dryRun: vi.fn(async () => (order.push('dry'), opts.dry ?? { ok: true, summary: 'did it', song: song() })) };
  const player = vi.fn(async () => void order.push('click'));
  let t = 0;
  const deps = { studio, brain, player, now: () => ++t, log: () => {}, ...(opts.failureDir ? { failureDir: opts.failureDir } : {}) } as unknown as PerformDeps;
  return { deps, studio, brain, player, order };
}

describe('performTool', () => {
  it('refused tool clicks nothing', async () => {
    const f = fakes({ dry: { ok: false, error: 'No such track' } });
    const out = await performTool(f.deps, 'remove_track', { track: 'Nope' });
    expect(out).toMatchObject({ kind: 'refused', error: 'No such track' });
    expect(f.player).not.toHaveBeenCalled();
  });

  it('off-screen tool returns the dry-run summary without clicking', async () => {
    const f = fakes({ dry: { ok: true, summary: 'The song has 1 track' } });
    const out = await performTool(f.deps, 'get_song', {});
    expect(out).toMatchObject({ kind: 'done', summary: 'The song has 1 track' });
    expect(f.player).not.toHaveBeenCalled();
  });

  it('exact check fails loud when the page song differs', async () => {
    const f = fakes({ snaps: [snap(), snap({ song: song({ tracks: ['Bass', 'Extra'] }) })], dry: { ok: true, summary: 'x', song: song() } });
    await expect(performTool(f.deps, 'remove_track', { track: 'Bass' })).rejects.toBeInstanceOf(PlayerError);
    expect(f.player).toHaveBeenCalledOnce();
  });

  it('exact check passes when the page song equals the dry run', async () => {
    const f = fakes({ snaps: [snap(), snap({ song: song({ tracks: [] }) })], dry: { ok: true, summary: 'removed', song: song({ tracks: [] }) } });
    expect(await performTool(f.deps, 'remove_track', { track: 'Bass' })).toMatchObject({ kind: 'done', summary: 'removed' });
  });

  it('an exact tool whose dry run has no song is a contract violation', async () => {
    const f = fakes({ dry: { ok: true, summary: 'x' } });
    await expect(performTool(f.deps, 'remove_track', { track: 'Bass' })).rejects.toThrow(/returned no song/);
    expect(f.player).not.toHaveBeenCalled();
  });

  it('new_pattern passes when only the pattern differs from the dry run', async () => {
    const before = snap({ parts: [], song: song() });
    const after = snap({ song: withPart([1]) });
    // new_pattern's check reads the track's notes before and after; the dry run's own song is not compared.
    const f = fakes({ snaps: [before, after], dry: { ok: true, summary: 'new pattern', song: withPart([2]) } });
    await expect(performTool(f.deps, 'new_pattern', { track: 'Bass' })).resolves.toMatchObject({ kind: 'done' });
  });

  it('a failed function check throws a PlayerError with its message', async () => {
    const f = fakes({ snaps: [snap(), snap()] });
    await expect(performTool(f.deps, 'new_pattern', { track: 'Bass' })).rejects.toThrow(/did not change/);
  });

  it('each of two consecutive tools waits for the page to settle before its clicks', async () => {
    const order: string[] = [];
    const empty = song({ tracks: [] });
    const f = fakes({ order, snaps: [snap(), snap({ song: empty })], dry: { ok: true, summary: 's', song: empty } });
    await performTool(f.deps, 'remove_track', { track: 'Bass' });
    await performTool(f.deps, 'remove_track', { track: 'Bass' });
    const clicks = order.flatMap((o, i) => (o === 'click' ? [i] : []));
    expect(clicks).toHaveLength(2);
    for (const c of clicks) expect(order.slice(0, c).lastIndexOf('settle')).toBeLessThan(c);
    // Before each click: settle, snapshot, dry run, click.
    for (const c of clicks) expect(order.slice(c - 3, c + 1)).toEqual(['settle', 'snapshot', 'dry', 'click']);
  });

  it('clicks that cut playback before the song ends throw; a song that reached its end does not', async () => {
    const empty = song({ tracks: [] });
    const dry = { ok: true, summary: 's', song: empty };
    const f = fakes({ snaps: [snap({ playing: true }), snap({ playing: false, ended: false, song: empty })], dry });
    await expect(performTool(f.deps, 'remove_track', { track: 'Bass' })).rejects.toThrow(/before the song reached its end/);
    const ended = fakes({ snaps: [snap({ playing: true }), snap({ playing: false, ended: true, song: empty })], dry });
    await expect(performTool(ended.deps, 'remove_track', { track: 'Bass' })).resolves.toMatchObject({ kind: 'done' });
    const g = fakes({ snaps: [snap({ playing: true }), snap({ playing: false })] });
    await expect(performTool(g.deps, 'stop', {})).resolves.toMatchObject({ kind: 'done' });
  });

  it('a song mismatch names the first differing path with both values and writes both songs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'perform-'));
    const f = fakes({ snaps: [snap(), snap({ song: song({ tracks: ['A'] }) })], dry: { ok: true, summary: 'x', song: song({ tracks: ['B'] }) }, failureDir: dir });
    await expect(performTool(f.deps, 'remove_track', { track: 'Bass' })).rejects.toThrow(/\$\.tracks\[0\].*"A".*"B"/);
    expect(JSON.parse(await readFile(join(dir, 'remove_track-page-song.json'), 'utf8')).tracks).toEqual(['A']);
    expect(JSON.parse(await readFile(join(dir, 'remove_track-brain-song.json'), 'utf8')).tracks).toEqual(['B']);
  });
});
