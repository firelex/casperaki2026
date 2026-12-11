// Saving the editor's song (src/state/saver.ts; owner 2026-11-29: "Maybe we can have auto-save, too?"): the autosave a
// short while after the last change, never two saves at once, the version switch followed at once, a failed save shown
// and its edits kept, and tasks (starting on the saved song, results going in) holding the autosave.

import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';
import { applyCommand, initEditState } from '@casperaki/song-edit';

import type { GeneratedSong } from '../src/api/songs';
import { AUTOSAVE_DELAY_MS, markSaved, Saver, saveStatusLabel, warnBeforeUnload, type EditorNow, type SaveStatus } from '../src/state/saver';
import { liveKeyOf } from '../src/audio/useLiveTransport';
import { adoptSaved, type AdoptContext } from '../src/state/autosave';
import { editAndSave } from '../src/editor/sequencer/useTrackEdits';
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

/** `renderLater`: an adopted save is not rendered until the test calls renderNow (React renders it a moment later). */
function harness(start: EditorNow = { songId: 'v0', working: songOf(100), dirty: false }, o: { renderLater?: boolean; otherSongOpen?: boolean } = {}) {
  const c = clock();
  let editor: EditorNow | undefined = start;
  let next: EditorNow | undefined;
  const puts: Put[] = [];
  const statuses: SaveStatus[] = [];
  const adopted: string[] = [];
  const saver = new Saver({
    editor: () => editor,
    put: (songId, song) =>
      new Promise<GeneratedSong>((resolve, reject) => {
        puts.push({ songId, song, resolve: (id) => resolve({ ...fixture, id, song }), reject });
      }),
    adopt: (saved, working, fromId) => {
      adopted.push(`${fromId}→${saved.id} ${working.bpm}`);
      if (o.otherSongOpen) return false;
      // what markSaved renders: the new version, dirty when edited on meanwhile
      const e = next ?? editor!;
      next = { songId: saved.id, working: e.working, dirty: e.working !== working };
      if (!o.renderLater) queueMicrotask(renderNow);
      return true;
    },
    status: (s) => statuses.push(s),
    delayMs: AUTOSAVE_DELAY_MS,
    setTimer: c.set,
    clearTimer: c.clear,
  });
  function renderNow() {
    if (next) editor = next;
    next = undefined;
    saver.rendered();
  }
  return {
    saver,
    renderNow,
    clock: c,
    puts,
    statuses,
    adopted,
    /** The editor's state set (applyEdit), not rendered yet. */
    applyLater(song: Song) {
      next = { ...(next ?? editor!), working: song, dirty: true };
    },
    edit(bpm: number) {
      editor = { ...editor!, working: songOf(bpm), dirty: true };
      if (next) next = { ...next, working: editor.working, dirty: true };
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
    const started = h.saver.hold(async (save) => {
      order.push('start');
      // the task starts on the saved song: unsaved edits saved first (nothing is: the autosave stored them)
      const v = await save();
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

describe('saves wait their turn and for the page', () => {
  it('a Save asked for while a result goes in waits behind it, and goes over the version the brain made', async () => {
    const h = harness();
    h.edit(101);
    let release!: () => void;
    const applying = h.saver.hold(
      () =>
        new Promise<void>((r) => {
          release = r;
        }),
    );
    await flush();
    const saved = h.saver.saveNow(songOf(107));
    await flush();
    expect(h.puts).toEqual([]);
    // the brain saved the result over v0 as v9; the editor renders it
    h.saver.stateChanged();
    h.saver.switched('v0', 'v9');
    release();
    await applying;
    await flush();
    expect(h.puts).toEqual([]);
    h.render({ songId: 'v9', working: h.editor!.working, dirty: true });
    h.saver.rendered();
    await flush();
    expect(h.puts.map((p) => [p.songId, p.song.bpm])).toEqual([['v9', 107]]);
    h.puts[0]!.resolve('v10');
    expect(await saved).toMatchObject({ id: 'v10' });
  });

  it('a version switch goes on from the newest version known; an older one cannot follow', async () => {
    const h = harness();
    const done = h.saver.saveNow(songOf(101));
    await flush();
    h.puts[0]!.resolve('v1');
    await done;
    // a result applied over v0 reported late: the brain applied it over the project's newest, v1
    h.saver.switched('v0', 'v9');
    expect([h.saver.versionOf('v0'), h.saver.versionOf('v1')]).toEqual(['v9', 'v9']);
    h.saver.switched('v9', 'v9');
    expect(() => h.saver.switched('v9', 'v1')).toThrow(/older/u);
  });

  it('going back to an earlier version (History) makes it the newest: later saves go over it', async () => {
    const h = harness();
    const done = h.saver.saveNow(songOf(101));
    await flush();
    h.puts[0]!.resolve('v1');
    await done;
    h.saver.wentBack('v0', 'v0');
    expect([h.saver.versionOf('v0'), h.saver.versionOf('v1')]).toEqual(['v0', 'v0']);
    expect(() => h.saver.wentBack('v1', 'v0')).toThrow(/already/u);
  });

  it('a save that comes back to an earlier version (the same content, the same id) makes it the newest again', async () => {
    // versions are named by their content: editing back to what v0 was saves as v0 (owner 2026-12-10: Write lyrics
    // and Save failed with "the versions after ... go round in a circle")
    const h = harness();
    const first = h.saver.saveNow(songOf(101));
    await flush();
    h.puts[0]!.resolve('v1');
    await first;
    const back = h.saver.saveNow(songOf(100));
    await flush();
    h.puts[1]!.resolve('v0');
    await back;
    expect([h.saver.versionOf('v0'), h.saver.versionOf('v1')]).toEqual(['v0', 'v0']);
    const next = h.saver.saveNow(songOf(102));
    await flush();
    expect(h.puts[2]!.songId).toBe('v0');
    h.puts[2]!.resolve('v2');
    await next;
    expect([h.saver.versionOf('v0'), h.saver.versionOf('v1')]).toEqual(['v2', 'v2']);
  });

  it('a save after one the page has not rendered yet waits for the render (what the page shows is behind)', async () => {
    // the editor has other unsaved edits (100); a vocal-fx edit is applied to it (101), then saved at once
    const h = harness({ songId: 'v0', working: songOf(100), dirty: true }, { renderLater: true });
    const w = songOf(101);
    h.applyLater(w);
    const first = h.saver.saveNow(w);
    await flush();
    h.puts[0]!.resolve('v1');
    await first;
    // still rendered: v0 with the old working copy (100, dirty); a Save now must not send that over v1 (it would undo
    // the vocal-fx edit)
    const second = h.saver.saveNow();
    await flush();
    expect(h.puts).toHaveLength(1);
    h.renderNow();
    expect(await second).toEqual({ id: 'v1', song: h.editor!.working });
    expect(h.puts).toHaveLength(1);
  });

  it('a save of a song left meanwhile does not move the editor (another song was opened)', async () => {
    const h = harness(undefined, { otherSongOpen: true });
    const done = h.saver.saveNow(songOf(101));
    await flush();
    h.puts[0]!.resolve('v1');
    expect(await done).toMatchObject({ id: 'v1' });
    // nothing to wait for: the next save goes straight on
    const next = h.saver.saveNow(songOf(102));
    await flush();
    expect(h.puts).toHaveLength(2);
    h.puts[1]!.resolve('v2');
    await next;
  });
});

describe('the player keeps its song through an autosave', () => {
  it('the key is the content: the same before and after a save of it, and for the saved copy the brain sends back', () => {
    const working = songOf(130);
    const before = liveKeyOf(working);
    const base = initEditState(fixture.song);
    const saved = markSaved({ ...base, working, dirty: true }, working);
    expect(liveKeyOf(saved.working)).toBe(before);
    expect(liveKeyOf(JSON.parse(JSON.stringify(working)) as Song)).toBe(before);
    expect(liveKeyOf(songOf(131))).not.toBe(before);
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

describe('a save adopted by the page (SaverProvider)', () => {
  function context(o: { activeId?: string; pathname: string; versions?: Record<string, string> }) {
    const calls: string[] = [];
    const versions = o.versions ?? {};
    const c: AdoptContext = {
      session: {
        activeSong: o.activeId === undefined ? undefined : ({ ...fixture, id: o.activeId } as GeneratedSong),
        markSaved: (saved, working) => calls.push(`marked ${saved.id} ${working.bpm}`),
      },
      versionOf: (id) => {
        let at = id;
        while (versions[at] !== undefined) at = versions[at]!;
        return at;
      },
      cache: { set: (s) => calls.push(`cache ${s.id}`), forget: (id) => calls.push(`forget ${id}`), refreshList: () => calls.push('list') },
      pathname: o.pathname,
      navigate: (p) => calls.push(`go ${p}`),
    };
    return { c, calls };
  }
  const saved = { ...fixture, id: 'v1' } as GeneratedSong;

  it('moves the editor and its address to the new version, the tab kept', () => {
    const { c, calls } = context({ activeId: 'v0', pathname: '/editor/v0/timeline', versions: { v0: 'v1' } });
    expect(adoptSaved(c, saved, songOf(140), 'v0')).toBe(true);
    expect(calls).toEqual(['cache v1', 'forget v0', 'list', 'marked v1 140', 'go /editor/v1/timeline']);
  });

  it('follows a save made just before, not rendered yet (the address is already on it)', () => {
    const { c, calls } = context({ activeId: 'v0', pathname: '/editor/v1/video', versions: { v0: 'v1', v1: 'v2' } });
    expect(adoptSaved(c, { ...saved, id: 'v2' }, songOf(141), 'v1')).toBe(true);
    expect(calls.at(-1)).toBe('go /editor/v2/video');
  });

  it('leaves the editor alone when another song was opened meanwhile (the caches still learn the version)', () => {
    const { c, calls } = context({ activeId: 'other', pathname: '/editor/other/timeline', versions: { v0: 'v1' } });
    expect(adoptSaved(c, saved, songOf(142), 'v0')).toBe(false);
    expect(calls).toEqual(['cache v1', 'forget v0', 'list']);
    expect(adoptSaved(context({ pathname: '/' }).c, saved, songOf(142), 'v0')).toBe(false);
  });
});

describe('a vocal-fx edit saved at once (runAndSave)', () => {
  // the fixture with only schema keys: a song the editor accepts
  const valid = JSON.parse(JSON.stringify(fixture.song)) as Song;
  const op = { kind: 'approveVocalFx', id: 'x' } as const;

  it('applies the edit made on the editor as it is now, then saves it, saying whether other edits went along', async () => {
    const calls: string[] = [];
    const out = await editAndSave({
      now: { working: valid },
      withOtherEdits: true,
      ops: [op, op],
      label: 'Approving',
      edit: async (song) => (calls.push(`edit ${song.bpm}`), ({ ...valid, bpm: song.bpm + 1 }) as unknown as Song),
      apply: (song) => calls.push(`apply ${song.bpm}`),
      save: async (song) => calls.push(`save ${song.bpm}`),
    });
    expect(out).toEqual({ withOtherEdits: true });
    expect(calls).toEqual([`edit ${valid.bpm}`, `edit ${valid.bpm + 1}`, `apply ${valid.bpm + 2}`, `save ${valid.bpm + 2}`]);
  });

  it('an edit the editor refuses is neither applied nor saved: its error is thrown', async () => {
    const calls: string[] = [];
    await expect(
      editAndSave({
        now: { working: valid },
        withOtherEdits: false,
        ops: [op],
        label: 'Approving',
        edit: async (song) => ({ ...song, bpm: -5 }) as Song,
        apply: () => calls.push('apply'),
        save: async () => calls.push('save'),
      }),
    ).rejects.toThrow(/Approving: the editor refused the edit/u);
    expect(calls).toEqual([]);
  });
});
