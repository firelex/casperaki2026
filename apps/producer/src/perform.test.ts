import { describe, expect, it, vi } from 'vitest';

import { PlayerError } from './player.js';
import { performTool, type PerformDeps } from './perform.js';

const song = (extra: Record<string, unknown> = {}) => ({ tracks: ['Bass'], songStructure: [{ name: 'verse' }], arrangement: { verse: { instruments: { Bass: true } } }, ...extra }) as never;
const withPart = (bars: number[]) => song({ arrangement: { verse: { instruments: { Bass: true }, overrides: { Bass: { bars } } } } });
const snap = (over: Record<string, unknown> = {}) => ({ songId: 's1', song: song(), playing: false, settling: false, jobs: [], mixer: { muted: [], soloed: [] }, unsaved: false, ...over }) as never;

function fakes(opts: { snaps?: unknown[]; dry?: unknown; order?: string[] } = {}) {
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
  const deps = { studio, brain, player, now: () => ++t } as unknown as PerformDeps;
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

  it('waits for edits to settle before the next tool', async () => {
    const order: string[] = [];
    const f = fakes({ order, snaps: [snap(), snap({ song: song({ tracks: [] }) })], dry: { ok: true, summary: 's', song: song({ tracks: [] }) } });
    await performTool(f.deps, 'remove_track', { track: 'Bass' });
    expect(order).toEqual(['settle', 'snapshot', 'dry', 'click', 'settle', 'snapshot']);
  });

  it('clicks do not cut playback unless the tool is stop', async () => {
    const f = fakes({ snaps: [snap({ playing: true }), snap({ playing: false, song: song({ tracks: [] }) })], dry: { ok: true, summary: 's', song: song({ tracks: [] }) } });
    await expect(performTool(f.deps, 'remove_track', { track: 'Bass' })).rejects.toThrow(/stopped the playback/);
    const g = fakes({ snaps: [snap({ playing: true }), snap({ playing: false })] });
    await expect(performTool(g.deps, 'stop', {})).resolves.toMatchObject({ kind: 'done' });
  });
});
