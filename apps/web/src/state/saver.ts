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
  /** A save went through: the editor is now on `saved` (over `fromId`), its working copy `working` as saved. */
  adopt(saved: GeneratedSong, working: Song, fromId: string): void;
  status(s: SaveStatus): void;
  /** The autosave's wait after the last change. */
  readonly delayMs: number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

/** The autosave's wait after the last change (owner's brief 2026-11-29: about 2 seconds). */
export const AUTOSAVE_DELAY_MS = 2000;

export class Saver {
  private timer: unknown = undefined;
  /** The last save queued (settled when every save is done; it never rejects: each save's caller gets its error). */
  private tail: Promise<void> = Promise.resolve();
  /** Saves queued or under way. */
  private saving = 0;
  private holds = 0;
  /** Version switches the page may not have rendered yet: an old id → the id it moved to. */
  private readonly moved = new Map<string, string>();
  /** The working copy the last save stored (the same object), and the version it made. */
  private last: { readonly working: Song; readonly id: string } | undefined = undefined;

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

  /** A version switch made elsewhere (a task's result saved by the brain): later saves go over `toId`. */
  switched(fromId: string, toId: string): void {
    if (fromId !== toId) this.moved.set(fromId, toId);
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
    // A failed autosave is shown (status failed, with why: save() reports it) and its edits stay unsaved: the next
    // change, or Save, tries again, and leaving the page warns. The rejection has no caller of its own to go to.
    void this.save(undefined).catch((_shownInTheStatus: unknown) => undefined);
  }

  /**
   * Saves now (Save, a task starting, a vocal-fx edit): `working`, the working copy just made (the page has not
   * rendered it yet), or the editor's as rendered. Waits for a save in flight first; nothing is sent when nothing is
   * unsaved. The version the editor is now on, or the save's error.
   */
  async saveNow(working?: Song): Promise<SavedVersion> {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer);
    this.timer = undefined;
    return this.save(working);
  }

  /**
   * Runs `work` (a task starting on the saved song, a task's result going in) with the autosave held: a save in flight
   * is waited for first, no autosave starts meanwhile, and one is scheduled afterwards for what is still unsaved.
   */
  async hold<T>(work: () => Promise<T>): Promise<T> {
    this.holds += 1;
    try {
      await this.tail;
      return await work();
    } finally {
      this.holds -= 1;
      if (this.holds === 0) this.changed();
    }
  }

  /** Queues a save: saves never overlap, each one runs after the one before has settled. */
  private save(working: Song | undefined): Promise<SavedVersion> {
    this.saving += 1;
    const run = this.tail.then(() => this.saveOne(working));
    this.tail = run.then(
      () => undefined,
      // this save's caller gets its error (and the status shows it); the next save still runs
      (_toTheCaller: unknown) => undefined,
    );
    return run.then(
      (v) => {
        this.saving -= 1;
        // edits made while it was in flight wait for the autosave; else: saved
        this.changed();
        return v;
      },
      (err: unknown) => {
        this.saving -= 1;
        throw err;
      },
    );
  }

  private async saveOne(working: Song | undefined): Promise<SavedVersion> {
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
    this.switched(from, saved.id);
    this.last = { working: song, id: saved.id };
    this.deps.adopt(saved, song, from);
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
