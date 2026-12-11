import type { Song } from '@casperaki/song-schema';
import type { EditState } from '@casperaki/song-edit';

import type { GeneratedSong } from '../api/songs';

/**
 * Saving the editor's song (owner 2026-11-29: "Maybe we can have auto-save, too?"; vocal-fx approvals were lost on
 * reloads). One saver per page does every save of the editor's working copy: the autosave a short while after the last
 * change, the Save button, a save before a task starts, and the immediate save of a vocal-fx edit. Saves never overlap
 * (one waits for the one in flight), and the saver itself knows the version each save made, so a save that follows
 * another at once goes over the new version even before the page has re-rendered with it.
 *
 * Songs are content-addressed: every save is a new version (a new id) that the project moves to.
 */

/** What the indicator by the Save button shows. */
export type SaveStatus =
  | { readonly state: 'saved' }
  /** Unsaved edits, waiting for the autosave. */
  | { readonly state: 'pending' }
  | { readonly state: 'saving' }
  | { readonly state: 'failed'; readonly why: string };

/** The editor as the page last rendered it: the version it is on, its working copy and whether that has edits the
 *  version has not. Undefined outside the editor. */
export type EditorNow = { readonly songId: string; readonly working: Song; readonly dirty: boolean };

/** A saved version: its id and the song it holds. */
export type SavedVersion = { readonly id: string; readonly song: Song };

export interface SaverDeps {
  editor(): EditorNow | undefined;
  /** PUT /api/songs/:id: `song` saved over the version `songId`, as a new version. */
  put(songId: string, song: Song): Promise<GeneratedSong>;
  /** A save went through: the editor goes on to `saved` (over `fromId`), its working copy `working` as saved. True
   *  when the editor took it (and will render it); false when another song was opened meanwhile. */
  adopt(saved: GeneratedSong, working: Song, fromId: string): boolean;
  status(s: SaveStatus): void;
  /** The autosave's wait after the last change. */
  readonly delayMs: number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** What a hold's work saves with (the queue is its own while it runs): `working`, or the editor's as rendered. */
export type HeldSave = (working?: Song) => Promise<SavedVersion>;

/** The autosave's wait after the last change (owner's brief 2026-11-29: about 2 seconds). */
export const AUTOSAVE_DELAY_MS = 2000;

export class Saver {
  private timer: unknown = undefined;
  /** The last save or hold queued (settled when every one before is done; it never rejects: each caller gets its own
   *  error). Saves and holds run one at a time, in the order they were asked for. */
  private tail: Promise<void> = Promise.resolve();
  /** Saves queued or under way. */
  private saving = 0;
  private holds = 0;
  /** Version switches the page may not have rendered yet: an old id → the id it moved to. */
  private readonly moved = new Map<string, string>();
  /** The working copy the last save stored (the same object), and the version it made. */
  private last: { readonly working: Song; readonly id: string } | undefined = undefined;
  /** The editor's state was changed outside a render (a save adopted, a task's result put in) and the page has not
   *  rendered it yet: what editor() says is older than what this saver knows. Waiters resume on the render. */
  private awaitingRender = false;
  private renderWaiters: (() => void)[] = [];

  constructor(private readonly deps: SaverDeps) {}

  /** The version an id is now (following every save and task result since). */
  versionOf(id: string): string {
    let at = id;
    const seen = new Set<string>();
    while (this.moved.has(at)) {
      if (seen.has(at)) throw new Error(`Saver: the versions after "${id}" go round in a circle`);
      seen.add(at);
      at = this.moved.get(at)!;
    }
    return at;
  }

  /** A version switch made elsewhere (a task's result saved by the brain over `fromId`): later saves go over `toId`.
   *  When `fromId` already moved on (a save the saver made), the switch goes on from the newest version it knows
   *  (the brain applies a result over the project's newest version), so no later save goes over an old one. */
  switched(fromId: string, toId: string): void {
    const head = this.versionOf(fromId);
    if (head === toId) return;
    if (this.versionOf(toId) === head) throw new Error(`Saver: "${toId}" is older than "${head}", so it cannot follow it`);
    this.moved.set(head, toId);
  }

  /** The song went back to an earlier version `toId` (the History tab): it is the newest now, so its old link onward
   *  goes (it would close a circle) and later saves go over it. */
  wentBack(fromId: string, toId: string): void {
    const head = this.versionOf(fromId);
    if (head === toId) throw new Error(`Saver: the song is on "${toId}" already`);
    this.moved.delete(toId);
    this.moved.set(head, toId);
  }

  /** The editor's state is about to change outside a render (a task's result put in; called before the state is
   *  set): saves wait for the page to render it. */
  stateChanged(): void {
    this.awaitingRender = true;
  }

  /** The page rendered the editor (after every change of it): what editor() says is current again. */
  rendered(): void {
    this.awaitingRender = false;
    const waiting = this.renderWaiters;
    this.renderWaiters = [];
    for (const w of waiting) w();
  }

  private caughtUp(): Promise<void> {
    if (!this.awaitingRender) return Promise.resolve();
    return new Promise((resolve) => this.renderWaiters.push(resolve));
  }

  /** The editor as the page last rendered it (undefined outside the editor). */
  current(): EditorNow | undefined {
    return this.deps.editor();
  }

  /** Whether the editor has edits no save has stored (the working copy as rendered, or `working`). */
  unsaved(working?: Song): boolean {
    const e = this.deps.editor();
    if (e === undefined) return false;
    const w = working ?? e.working;
    if (this.last !== undefined && this.last.working === w) return false;
    return working !== undefined || e.dirty;
  }

  /** The editor changed (an edit, undo, redo, a result merged in): the autosave runs `delayMs` after the last change. */
  changed(): void {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer);
    this.timer = undefined;
    if (!this.unsaved()) {
      if (this.saving === 0) this.deps.status({ state: 'saved' });
      return;
    }
    if (this.saving === 0) this.deps.status({ state: 'pending' });
    this.timer = this.deps.setTimer(() => this.autosave(), this.deps.delayMs);
  }

  private autosave(): void {
    this.timer = undefined;
    // a task starting or a result going in holds the autosave: it runs once they are done (hold's release)
    if (this.holds > 0) return;
    // the one in flight reschedules when it settles
    if (this.saving > 0) return;
    if (!this.unsaved()) return;
    // A failed autosave is shown (status failed, with why: saveOne reports it) and its edits stay unsaved: the next
    // change, or Save, tries again (it does not try again by itself), and leaving the page warns. The rejection has no
    // caller of its own to go to.
    void this.save(undefined).catch((_shownInTheStatus: unknown) => undefined);
  }

  /**
   * Saves now (Save, Export, the assistant, a vocal-fx edit): `working`, the working copy just made (the page has not
   * rendered it yet), or the editor's as rendered. It waits its turn behind every save and hold asked for before it
   * (a task's result going in among them); nothing is sent when nothing is unsaved. The version the editor is then on,
   * or the save's error.
   */
  async saveNow(working?: Song): Promise<SavedVersion> {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer);
    this.timer = undefined;
    return this.save(working);
  }

  /**
   * Runs `work` (a task starting on the saved song, a task's result going in, a vocal-fx edit and its save) on its own:
   * it waits its turn behind every save and hold asked for before it, and for the page to render what they changed;
   * no save of anyone else runs until it is done (a later saveNow waits behind it), no autosave starts meanwhile, and
   * one is scheduled afterwards for what is still unsaved. `work` saves with the HeldSave it is given (saveNow inside
   * it would wait for it: a deadlock). Holds do not nest.
   */
  hold<T>(work: (save: HeldSave) => Promise<T>): Promise<T> {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer);
    this.timer = undefined;
    this.holds += 1;
    const run = this.tail.then(async () => {
      await this.caughtUp();
      return work((w) => this.counted(() => this.saveOne(w)));
    });
    this.tail = run.then(
      () => undefined,
      (_toTheCaller: unknown) => undefined,
    );
    return run.finally(() => {
      this.holds -= 1;
      if (this.holds === 0) this.changed();
    });
  }

  /** Queues a save: saves never overlap, each one runs after the one before has settled. */
  private save(working: Song | undefined): Promise<SavedVersion> {
    const run = this.tail.then(() => this.counted(() => this.saveOne(working)));
    this.tail = run.then(
      () => undefined,
      // this save's caller gets its error (and the status shows it); the next save still runs
      (_toTheCaller: unknown) => undefined,
    );
    return run;
  }

  private async counted(f: () => Promise<SavedVersion>): Promise<SavedVersion> {
    this.saving += 1;
    let v: SavedVersion;
    try {
      v = await f();
    } finally {
      this.saving -= 1;
    }
    // edits made while it was in flight wait for the autosave; else: saved
    this.changed();
    return v;
  }

  private async saveOne(working: Song | undefined): Promise<SavedVersion> {
    // what the page shows must be what this saver knows (a save just adopted, a result just put in)
    await this.caughtUp();
    const e = this.deps.editor();
    if (e === undefined) throw new Error('No song is open in the editor.');
    const song = working ?? e.working;
    const from = this.versionOf(e.songId);
    if (!this.unsaved(working)) return { id: from, song };
    this.deps.status({ state: 'saving' });
    let saved: GeneratedSong;
    try {
      saved = await this.deps.put(from, song);
    } catch (err) {
      this.deps.status({ state: 'failed', why: err instanceof Error ? err.message : String(err) });
      throw err;
    }
    if (from !== saved.id) {
      // Versions are named by their content: a save back to an earlier version's content comes back as that version,
      // which is the newest now (its old link onward would close a circle).
      this.moved.delete(saved.id);
      this.moved.set(from, saved.id);
    }
    this.last = { working: song, id: saved.id };
    // marked before the editor's state is set, so no render can come between
    const before = this.awaitingRender;
    this.awaitingRender = true;
    if (!this.deps.adopt(saved, song, from)) this.awaitingRender = before;
    return { id: saved.id, song: saved.song };
  }
}

/** The edit session once its working copy `working` is saved: that is now the version (`original`), so it is not dirty
 *  unless the person edited on meanwhile; the undo history stays (an undo past the save is an unsaved edit again). */
export function markSaved(state: EditState, working: Song): EditState {
  const dirty = state.working !== working;
  return { ...state, original: working, dirty, renderStale: dirty };
}

/** Leaving the page with unsaved edits asks first (the browser's own "Leave site?" dialog). */
export function warnBeforeUnload(e: Pick<BeforeUnloadEvent, 'preventDefault'> & { returnValue: unknown }, unsaved: boolean): void {
  if (!unsaved) return;
  e.preventDefault();
  // older browsers show the dialog only when returnValue is set
  e.returnValue = '';
}

/** The indicator's words. */
export function saveStatusLabel(s: SaveStatus): string {
  if (s.state === 'saved') return 'Saved';
  if (s.state === 'pending') return '● Unsaved edits';
  if (s.state === 'saving') return 'Saving…';
  return `Not saved: ${s.why}`;
}
