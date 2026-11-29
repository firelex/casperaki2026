// Saving the editor's song (src/state/saver.ts; owner 2026-11-29: "Maybe we can have auto-save, too?"): the autosave a
// short while after the last change, never two saves at once, the version switch followed at once, a failed save shown
// and its edits kept, and tasks (starting on the saved song, results going in) holding the autosave.

import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';
import { applyCommand, initEditState } from '@casperaki/song-edit';

import type { GeneratedSong } from '../src/api/songs';
import { AUTOSAVE_DELAY_MS, markSaved, Saver, saveStatusLabel, warnBeforeUnload, type EditorNow, type SaveStatus } from '../src/state/saver';
import { makeFixtureSong } from './fixture';

const fixture = makeFixtureSong();
const songOf = (bpm: number) => ({ ...fixture.song, bpm }) as Song;

/** A fake clock: timers fire when `advance` passes them. */
function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    set: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (id: unknown) => void timers.delete(id as number),
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    pending: () => timers.size,
  };
}

/** A put the test settles by hand. */
type Put = { songId: string; song: Song; resolve(id: string): void; reject(err: Error): void };

function harness(start: EditorNow = { songId: 'v0', working: songOf(100), dirty: false }) {
  const c = clock();
  let editor: EditorNow | undefined = start;
  const puts: Put[] = [];
  const statuses: SaveStatus[] = [];
  const adopted: string[] = [];
  const saver = new Saver({
    editor: () => editor,
    put: (songId, song) =>
      new Promise<GeneratedSong>((resolve, reject) => {
        puts.push({ songId, song, resolve: (id) => resolve({ ...fixture, id, song }), reject });
      }),
    adopt: (saved, working, fromId) => adopted.push(`${fromId}→${saved.id} ${working.bpm}`),
    status: (s) => statuses.push(s),
    delayMs: AUTOSAVE_DELAY_MS,
    setTimer: c.set,
    clearTimer: c.clear,
  });
  return {
    saver,
    clock: c,
    puts,
    statuses,
    adopted,
    edit(bpm: number) {
      editor = { ...editor!, working: songOf(bpm), dirty: true };
      saver.changed();
    },
    render(e: EditorNow | undefined) {
      editor = e;
    },
    get editor() {
      return editor;
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the autosave', () => {
  it('saves once, about 2 seconds after the last change, the working copy as it is then', async () => {
    const h = harness();
    h.edit(101);
    h.clock.advance(1500);
    h.edit(102);
    h.clock.advance(1500);
    expect(h.puts).toEqual([]);
    expect(h.statuses.at(-1)).toEqual({ state: 'pending' });
    h.clock.advance(500);
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v0', 102]]);
    expect(h.statuses.at(-1)).toEqual({ state: 'saving' });
    h.puts[0]!.resolve('v1');
    await flush();
    expect(h.adopted).toEqual(['v0→v1 102']);
    expect(h.statuses.at(-1)).toEqual({ state: 'saved' });
    expect(AUTOSAVE_DELAY_MS).toBe(2000);
  });

  it('saves nothing when nothing is unsaved (an undo back to the saved version)', () => {
    const h = harness();
    h.saver.changed();
    h.clock.advance(5000);
    expect(h.puts).toEqual([]);
    expect(h.statuses).toEqual([{ state: 'saved' }]);
  });

  it('never saves while a save is in flight; the edits made meanwhile are saved after it, over the new version', async () => {
    const h = harness();
    h.edit(101);
    h.clock.advance(2000);
    await flush();
    expect(h.puts).toHaveLength(1);
    // the person edits on while the save is in flight
    h.edit(102);
    h.clock.advance(5000);
    await flush();
    expect(h.puts).toHaveLength(1);
    h.puts[0]!.resolve('v1');
    await flush();
    // the page has not re-rendered on v1 yet: the next save still goes over v1
    h.clock.advance(2000);
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v0', 101], ['v1', 102]]);
  });

  it('a failed save shows why and keeps the edits unsaved; the next change tries again', async () => {
    const h = harness();
    h.edit(101);
    h.clock.advance(2000);
    await flush();
    h.puts[0]!.reject(new Error('the brain is restarting'));
    await flush();
    expect(h.statuses.at(-1)).toEqual({ state: 'failed', why: 'the brain is restarting' });
    expect(saveStatusLabel(h.statuses.at(-1)!)).toBe('Not saved: the brain is restarting');
    expect(h.adopted).toEqual([]);
    expect(h.saver.unsaved()).toBe(true);
    // it does not try again by itself
    h.clock.advance(10_000);
    await flush();
    expect(h.puts).toHaveLength(1);
    h.edit(102);
    h.clock.advance(2000);
    await flush();
    expect(h.puts.map((p) => p.song.bpm)).toEqual([101, 102]);
  });
});

describe('saving at once (Save, a vocal-fx edit)', () => {
  it('saves the working copy just made, without waiting, and the autosave due is dropped', async () => {
    const h = harness();
    h.edit(101);
    const done = h.saver.saveNow(songOf(103));
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v0', 103]]);
    h.puts[0]!.resolve('v1');
    expect(await done).toMatchObject({ id: 'v1' });
    expect(h.adopted).toEqual(['v0→v1 103']);
    // re-rendered on the saved copy: nothing else to save
    h.render({ songId: 'v1', working: h.puts[0]!.song, dirty: false });
    h.clock.advance(5000);
    expect(h.puts).toHaveLength(1);
  });

  it('waits for an autosave in flight, then saves over the version it made', async () => {
    const h = harness();
    h.edit(101);
    h.clock.advance(2000);
    await flush();
    const done = h.saver.saveNow(songOf(104));
    await flush();
    expect(h.puts).toHaveLength(1);
    h.puts[0]!.resolve('v1');
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v0', 101], ['v1', 104]]);
    await flush();
    h.puts[1]!.resolve('v2');
    expect(await done).toMatchObject({ id: 'v2' });
  });

  it('with nothing unsaved sends nothing and names the version the editor is on', async () => {
    const h = harness();
    expect(await h.saver.saveNow()).toEqual({ id: 'v0', song: h.editor!.working });
    expect(h.puts).toEqual([]);
  });

  it('a failed one goes to its caller (the window shows it) and is shown by the indicator', async () => {
    const h = harness();
    const done = h.saver.saveNow(songOf(105));
    await flush();
    h.puts[0]!.reject(new Error('offline'));
    await expect(done).rejects.toThrow('offline');
    expect(h.statuses.at(-1)).toEqual({ state: 'failed', why: 'offline' });
  });
});

describe('the autosave and tasks', () => {
  it('a task starting waits for the save in flight, and no autosave runs until it has started', async () => {
    const h = harness();
    h.edit(101);
    h.clock.advance(2000);
    await flush();
    const order: string[] = [];
    const started = h.saver.hold(async () => {
      order.push('start');
      // the task starts on the saved song: unsaved edits saved first (nothing is: the autosave stored them)
      const v = await h.saver.saveNow();
      order.push(`on ${v.id}`);
      h.edit(102);
      h.clock.advance(5000);
      order.push(`puts ${h.puts.length}`);
      return v.id;
    });
    await flush();
    expect(order).toEqual([]);
    h.puts[0]!.resolve('v1');
    expect(await started).toBe('v1');
    expect(order).toEqual(['start', 'on v1', 'puts 1']);
    // released: the edit made meanwhile is saved after the delay
    h.clock.advance(2000);
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v0', 101], ['v1', 102]]);
  });

  it('a result going in holds the autosave, and later saves go over the version the brain made', async () => {
    const h = harness();
    h.edit(101);
    const applied = h.saver.hold(async () => {
      h.clock.advance(5000);
      expect(h.puts).toEqual([]);
      // the brain saved the result into the song as v9 (over v0); the edits are merged into the working copy
      h.saver.switched('v0', 'v9');
      h.edit(106);
    });
    await applied;
    h.clock.advance(2000);
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v9', 106]]);
  });
});

describe('the edit session after a save', () => {
  it('is not dirty, and keeps its undo history (an undo past the save is an unsaved edit again)', () => {
    // (the fixture song is not schema-valid, so the edits are made by hand, as the reducer makes them)
    const base = initEditState(fixture.song);
    const edited = { ...base, working: songOf(120), undoStack: [base.working], dirty: true, renderStale: true };
    const saved = markSaved(edited, edited.working);
    expect([saved.dirty, saved.renderStale, saved.undoStack.length]).toEqual([false, false, 1]);
    expect(applyCommand(saved, { kind: 'undo' }).dirty).toBe(true);
    // edited on while the save was in flight: still dirty
    const more = { ...edited, working: songOf(121), undoStack: [base.working, edited.working] };
    expect(markSaved(more, edited.working).dirty).toBe(true);
  });
});

describe('leaving the page', () => {
  it('asks first while there are unsaved edits, and not otherwise', () => {
    const e = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
    warnBeforeUnload(e, false);
    expect(e.prevented).toBe(false);
    warnBeforeUnload(e, true);
    expect([e.prevented, e.returnValue]).toEqual([true, '']);
  });
});
