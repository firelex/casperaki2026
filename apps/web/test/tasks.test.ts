// Background tasks in the web app (src/state/tasks.tsx): results go in only while nothing plays, the editor switches to
// the saved version (unsaved edits keep, with the words put in), and an empty lead vocal track keeps its row.

import { describe, expect, it, vi } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import type { BackgroundTask } from '../src/api/tasks';
import type { GeneratedSong } from '../src/api/songs';
import { buildSequencerModel } from '../src/editor/sequencerModel';
import { appliedElsewhere, applyReadyTask, shouldApply, type ApplyContext } from '../src/state/tasks';
import { makeFixtureSong } from './fixture';

const task = (over: Partial<BackgroundTask> = {}): BackgroundTask => ({
  id: 't1',
  kind: 'writeLyrics',
  songId: 'old',
  title: 'Glass Daydream',
  state: 'ready',
  startedAt: '2026-11-25T10:00:00.000Z',
  ...over,
});

describe('applying finished tasks', () => {
  it('waits while anything plays or loads', () => {
    expect(shouldApply(task(), 'playing')).toBe(false);
    expect(shouldApply(task(), 'loading')).toBe(false);
    for (const s of ['idle', 'paused', 'ended', 'error'] as const) expect(shouldApply(task(), s)).toBe(true);
    expect(shouldApply(task({ state: 'running' }), 'idle')).toBe(false);
    expect(shouldApply(task({ state: 'done' }), 'idle')).toBe(false);
  });

  function context(over: Partial<ApplyContext>): ApplyContext & { calls: string[] } {
    const calls: string[] = [];
    const fixture = makeFixtureSong();
    const saved: GeneratedSong = { ...fixture, id: 'new' };
    return {
      calls,
      activeSong: { ...fixture, id: 'old' },
      editorDirty: false,
      viewSong: fixture.song,
      pathname: '/editor/old/timeline',
      apply: async () => ({ task: task({ state: 'done', songId: 'new' }), songId: 'new', result: { verse1: ['la la day'] } }),
      getSong: async (id) => (calls.push(`get ${id}`), saved),
      mergeResult: async (song, kind, result) => (calls.push(`merge ${kind} ${Object.keys(result as object).join(',')}`), { ...song, bpm: 99 } as Song),
      setActiveSong: (s) => calls.push(`active ${s.id}`),
      applyEdit: (c) => calls.push(`edit ${c.kind} ${c.song.bpm}`),
      cacheSong: (s, old) => calls.push(`cache ${s.id} ${old}`),
      switched: (from, to) => calls.push(`switched ${from} ${to}`),
      navigate: (p) => calls.push(`go ${p}`),
      refresh: () => calls.push('refresh'),
      ...over,
    };
  }

  it('puts a sing result into unsaved edits too, with the saved version for its takes', async () => {
    const seen: unknown[] = [];
    const c = context({
      editorDirty: true,
      apply: async () => ({ task: task({ kind: 'sing', state: 'done', songId: 'new' }), songId: 'new', result: { melody: {}, takes: [] } }),
      mergeResult: async (song, kind, _result, saved) => (seen.push(kind, saved.title), { ...song, bpm: 99 } as Song),
    });
    await applyReadyTask(task({ kind: 'sing' }), c);
    expect(seen).toEqual(['sing', 'Test Track']);
    expect(c.calls).toContain('edit replaceSong 99');
  });

  it('switches the open editor to the saved version', async () => {
    const c = context({});
    await applyReadyTask(task(), c);
    expect(c.calls).toEqual(['switched old new', 'get new', 'active new', 'cache new old', 'go /editor/new/timeline', 'refresh']);
  });

  it('keeps unsaved edits, with the words put into them', async () => {
    const c = context({ editorDirty: true });
    await applyReadyTask(task(), c);
    expect(c.calls).toEqual(['switched old new', 'get new', 'merge writeLyrics verse1', 'active new', 'edit replaceSong 99', 'cache new old', 'go /editor/new/timeline', 'refresh']);
  });

  it('only refreshes the lists when the song is not open', async () => {
    const c = context({ activeSong: undefined, pathname: '/' });
    await applyReadyTask(task(), c);
    // the saver still learns of the new version (its later saves of the project go over it)
    expect(c.calls).toEqual(['switched old new', 'refresh']);
  });

  it('lets a failure surface', async () => {
    const c = context({ apply: vi.fn(async () => Promise.reject(new Error('The song was deleted.'))) });
    await expect(applyReadyTask(task(), c)).rejects.toThrow('The song was deleted.');
    expect(c.calls).toEqual([]);
  });
});

describe('a result another page put into the open song (owner 2026-12-11)', () => {
  const seen = new Map([['t1', 'old']]);
  it('is found when a task this page saw on the open song is done on a new version', () => {
    expect(appliedElsewhere([task({ state: 'done', songId: 'new' })], seen, new Set(), 'old')?.id).toBe('t1');
  });
  it('is not one this page applied, nor on another song, nor still waiting', () => {
    expect(appliedElsewhere([task({ state: 'done', songId: 'new' })], seen, new Set(['t1']), 'old')).toBeUndefined();
    expect(appliedElsewhere([task({ state: 'done', songId: 'new' })], seen, new Set(), 'other')).toBeUndefined();
    expect(appliedElsewhere([task({ state: 'ready', songId: 'old' })], seen, new Set(), 'old')).toBeUndefined();
    expect(appliedElsewhere([task({ state: 'done', songId: 'old' })], seen, new Set(), 'old')).toBeUndefined();
    expect(appliedElsewhere([task({ state: 'done', songId: 'new' })], new Map(), new Set(), 'old')).toBeUndefined();
  });
});

describe('an empty lead vocal track', () => {
  it('keeps its row (with no clips) so its menu can write the melody', () => {
    const { song } = makeFixtureSong();
    // The fixture has no vocal track: add one, as the generator defines it.
    const vocalDef = { ...song.instrumentDefinitions[0]!, name: 'Vocal', instrumentGroup: 'Vocal' };
    const empty = {
      ...song,
      instrumentDefinitions: [...song.instrumentDefinitions, vocalDef],
      arrangement: Object.fromEntries(
        Object.entries(song.arrangement).map(([n, a]) => {
          const { Vocal: _v, ...overrides } = a.overrides;
          return [n, { ...a, instruments: { ...a.instruments, Vocal: false }, overrides }];
        }),
      ),
    } as Song;
    expect(empty.instrumentDefinitions.some((d) => d.name === 'Vocal')).toBe(true);
    const vocal = buildSequencerModel(empty).tracks.find((t) => t.name === 'Vocal');
    expect(vocal).toBeDefined();
    expect(vocal!.clips).toEqual([]);
  });
});
