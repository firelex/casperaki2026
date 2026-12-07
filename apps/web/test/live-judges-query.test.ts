// The live casting page's queries (docs/superpowers/specs/2026-12-06-casting-play-at-once-design.md): the judges' part
// is keyed by its casting (the script task) and asked again every JUDGES_POLL_MS while it is pending, so a missed
// castingJudges event never leaves the hold looping for ever; a casting submitted again forgets the song's live queries,
// so the player never plays the previous casting or takes its judges' part.
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The pages carry the site's header; its tasks menu (an @teamsuzie/ui dropdown) cannot load in this browser-less file.
vi.mock('../src/layout/TasksMenu', () => ({ TasksMenu: () => null }));

// React Query runs no polling on a server (it tells one by there being no window): this file plays a browser's page,
// whose window events (focus, online) never fire here.
vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.window = globalThis;
  g.addEventListener = () => undefined;
  g.removeEventListener = () => undefined;
});

import { liveCastingQueryKey, liveJudgesQueryKey, type LiveCastingJudges, type LiveCastingPending } from '../src/api/liveCasting';
import { talentCastingsQueryKey } from '../src/api/talent';
import { afterSubmit } from '../src/talent/NewCastingPage';
import { JUDGES_POLL_MS, judgesQueryOptions, pendingCastingScript } from '../src/talent/LiveCastingPage';

const ready: LiveCastingJudges = { timeline: { scriptTaskId: 'script-2' }, verdict: { outcome: 'fourYes', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'yes' } }, audioUrl: '/j.mp3', startSeconds: 52, lateAudioUrl: '/l.mp3', lateStartSeconds: 56, soundtrackUrl: '/c.wav' };
const pending: LiveCastingPending = { state: 'pending' };

describe('the judges’ part query', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks again every 5 s while the judges’ part is pending (no event needed), and stops once it is there', async () => {
    expect(JUDGES_POLL_MS).toBe(5000);
    const answers = [pending, pending, ready];
    const fetchJudges = vi.fn(async () => answers.shift() ?? ready);
    const client = new QueryClient();
    const observer = new QueryObserver(client, judgesQueryOptions('s1', 'script-2', fetchJudges));
    const seen: unknown[] = [];
    const stop = observer.subscribe((r) => seen.push(r.data));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchJudges).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchJudges).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchJudges).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchJudges).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().data).toEqual(ready);
    // Ready: no more asking.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchJudges).toHaveBeenCalledTimes(3);
    expect(seen.at(-1)).toEqual(ready);
    stop();
    client.clear();
  });

  it('a failed judges’ part is not asked again', async () => {
    const fetchJudges = vi.fn(async (): Promise<LiveCastingJudges | LiveCastingPending> => {
      throw new Error('the speech service fell over');
    });
    const client = new QueryClient();
    const observer = new QueryObserver(client, judgesQueryOptions('s1', 'script-2', fetchJudges));
    const stop = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchJudges).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().error?.message).toBe('the speech service fell over');
    stop();
    client.clear();
  });

  it('a pending judges’ part whose later fetch fails is not asked again', async () => {
    let calls = 0;
    const fetchJudges = vi.fn(async (): Promise<LiveCastingJudges | LiveCastingPending> => {
      calls += 1;
      if (calls === 1) return pending;
      throw new Error('the judges part failed');
    });
    const client = new QueryClient();
    const observer = new QueryObserver(client, judgesQueryOptions('s1', 'script-2', fetchJudges));
    const stop = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchJudges).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchJudges).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().error?.message).toBe('the judges part failed');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchJudges).toHaveBeenCalledTimes(2);
    stop();
    client.clear();
  });

  it('is keyed by the casting, and asks for nothing without a judges-pending casting', async () => {
    expect(judgesQueryOptions('s1', 'script-2').queryKey).toEqual(['talent', 'live', 's1', 'judges', 'script-2']);
    expect(judgesQueryOptions('s1', 'script-3').queryKey).not.toEqual(judgesQueryOptions('s1', 'script-2').queryKey);
    const fetchJudges = vi.fn(async () => ready);
    const client = new QueryClient();
    const options = judgesQueryOptions('s1', null, fetchJudges);
    expect(options.enabled).toBe(false);
    const stop = new QueryObserver(client, options).subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchJudges).not.toHaveBeenCalled();
    stop();
    client.clear();
  });
});

describe('the casting a manifest is of', () => {
  const manifest = (timeline: unknown) => ({ props: { input: { timeline } } }) as never;
  it('is the judges-pending timeline’s script task; none for a casting with its judges', () => {
    expect(pendingCastingScript(manifest({ judgesPending: true, scriptTaskId: 'script-2' }))).toBe('script-2');
    expect(pendingCastingScript(manifest({ scriptTaskId: 'script-2' }))).toBeNull();
  });
  it('a judges-pending timeline without its script is an error', () => {
    expect(() => pendingCastingScript(manifest({ judgesPending: true }))).toThrow('The live casting: its judges-pending timeline names no casting script.');
  });
});

describe('submitting a casting again', () => {
  it('forgets the song’s live manifest and judges’ part before going to the player', async () => {
    const client = new QueryClient();
    client.setQueryData(liveCastingQueryKey('s1', null), { key: 'old' });
    client.setQueryData(liveCastingQueryKey('s1', 'rapper-1'), { key: 'old-rapped' });
    client.setQueryData(liveJudgesQueryKey('s1', 'script-1'), ready);
    client.setQueryData(liveCastingQueryKey('s2', null), { key: 'other song' });
    client.setQueryData(talentCastingsQueryKey, []);
    const seenAtNavigation: unknown[] = [];
    const navigate = vi.fn((to: string) => {
      seenAtNavigation.push(to, client.getQueryData(liveCastingQueryKey('s1', null)), client.getQueryData(liveCastingQueryKey('s1', 'rapper-1')), client.getQueryData(liveJudgesQueryKey('s1', 'script-1')));
    });
    await afterSubmit(client, navigate, { songId: 's1', rapperId: 'rapper-1' });
    expect(seenAtNavigation).toEqual(['/talent/casting/s1?rapper=rapper-1', undefined, undefined, undefined]);
    // Another song's casting is kept.
    expect(client.getQueryData(liveCastingQueryKey('s2', null))).toEqual({ key: 'other song' });
    client.clear();
  });
});
