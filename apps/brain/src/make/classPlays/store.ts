// MAKE's class plays, kept in a SQLite file of their own (BRAIN_CLASS_PLAYS_DB, outside the repository; never the
// songs database), which also keeps make·words's pieces of app logins and the take-home copies (migration 2). A play
// belongs to one class of one school; its scenes are in order, each with its writers (pupils' logins; none: open), its
// Fountain text and a version that goes up with every save. Every change is in the history (who, what, when);
// teachers' comments are kept per scene.
//
// The schema is migrated by PRAGMA user_version: each entry of MIGRATIONS runs once, in order, in a transaction.

import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

import Database from 'better-sqlite3';

const MIGRATIONS: readonly string[] = [
  `CREATE TABLE class_plays (
     id TEXT PRIMARY KEY, school_id TEXT NOT NULL, class_id TEXT NOT NULL, title TEXT NOT NULL,
     locked INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
   CREATE INDEX class_plays_by_class ON class_plays (school_id, class_id);
   CREATE TABLE class_play_scenes (
     id TEXT PRIMARY KEY, play_id TEXT NOT NULL REFERENCES class_plays(id) ON DELETE CASCADE, position INTEGER NOT NULL,
     title TEXT NOT NULL, writers TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 0,
     updated_by TEXT, updated_by_name TEXT, updated_at INTEGER NOT NULL);
   CREATE INDEX class_play_scenes_by_play ON class_play_scenes (play_id, position);
   CREATE TABLE class_play_changes (
     id INTEGER PRIMARY KEY AUTOINCREMENT, play_id TEXT NOT NULL REFERENCES class_plays(id) ON DELETE CASCADE,
     scene_id TEXT, login TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, words INTEGER, text TEXT,
     note TEXT, at INTEGER NOT NULL);
   CREATE INDEX class_play_changes_by_scene ON class_play_changes (scene_id, id);
   CREATE TABLE class_play_comments (
     id TEXT PRIMARY KEY, play_id TEXT NOT NULL REFERENCES class_plays(id) ON DELETE CASCADE,
     scene_id TEXT NOT NULL REFERENCES class_play_scenes(id) ON DELETE CASCADE, login TEXT NOT NULL, name TEXT NOT NULL,
     text TEXT NOT NULL, at INTEGER NOT NULL);`,
  // make·words's solo pieces of Casperaki 64's app logins (make/pieces/store.ts), and the copies of a pupil's work taken
  // home with a take-home letter (make/schoolWork/internal.ts), one row per (key, item): the same key copies once.
  `CREATE TABLE make_pieces (
     login TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('stories', 'books', 'poems', 'scripts')),
     title TEXT NOT NULL, text TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (login, id));
   CREATE TABLE work_copies (
     copy_key TEXT NOT NULL, item_id TEXT NOT NULL, from_login TEXT NOT NULL, to_login TEXT NOT NULL,
     new_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (copy_key, item_id));`,
];

export interface PlayRow {
  readonly id: string;
  readonly school_id: string;
  readonly class_id: string;
  readonly title: string;
  readonly locked: number;
  readonly created_by: string;
  readonly created_at: number;
  readonly updated_at: number;
}

export interface SceneRow {
  readonly id: string;
  readonly play_id: string;
  readonly position: number;
  readonly title: string;
  /** JSON: the writers' logins. */
  readonly writers: string;
  readonly text: string;
  readonly version: number;
  readonly updated_by: string | null;
  readonly updated_by_name: string | null;
  readonly updated_at: number;
}

/** What a change was: the text saved, both versions kept after two saves at once, the writers or the title changed,
 *  a pupil took an open scene, the scene added. */
export type ChangeKind = 'text' | 'conflict' | 'writers' | 'claimed' | 'renamed' | 'added';

export interface ChangeRow {
  readonly id: number;
  readonly scene_id: string | null;
  readonly login: string;
  readonly name: string;
  readonly kind: ChangeKind;
  readonly words: number | null;
  readonly text: string | null;
  readonly note: string | null;
  readonly at: number;
}

export interface CommentRow {
  readonly id: string;
  readonly scene_id: string;
  readonly login: string;
  readonly name: string;
  readonly text: string;
  readonly at: number;
}

/** Saves by the same writer within this long of their last one are one change in the history. */
export const CHANGE_MERGE_MS = 10 * 60_000;

export const wordCount = (text: string) => (text.match(/[\p{L}\p{N}’']+/gu) ?? []).length;

export function openClassPlaysDb(path: string): Database.Database {
  const file = path === ':memory:' ? ':memory:' : isAbsolute(path) ? path : resolve(process.cwd(), path);
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const at = db.pragma('user_version', { simple: true }) as number;
  if (at > MIGRATIONS.length) throw new Error(`BRAIN_CLASS_PLAYS_DB: ${file} is at schema version ${at}, newer than this brain knows (${MIGRATIONS.length})`);
  for (let v = at; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}

export interface Author {
  readonly login: string;
  readonly name: string;
}

export class ClassPlayStore {
  constructor(
    readonly db: Database.Database,
    private readonly now: () => number = Date.now,
  ) {}

  playsOfClasses(schoolId: string, classIds: readonly string[]): PlayRow[] {
    if (!classIds.length) return [];
    return this.db
      .prepare(`SELECT * FROM class_plays WHERE school_id = ? AND class_id IN (${classIds.map(() => '?').join(',')}) ORDER BY created_at DESC`)
      .all(schoolId, ...classIds) as PlayRow[];
  }

  play(id: string): PlayRow | undefined {
    return this.db.prepare('SELECT * FROM class_plays WHERE id = ?').get(id) as PlayRow | undefined;
  }

  scenes(playId: string): SceneRow[] {
    return this.db.prepare('SELECT * FROM class_play_scenes WHERE play_id = ? ORDER BY position').all(playId) as SceneRow[];
  }

  scene(playId: string, sceneId: string): SceneRow | undefined {
    return this.db.prepare('SELECT * FROM class_play_scenes WHERE play_id = ? AND id = ?').get(playId, sceneId) as SceneRow | undefined;
  }

  createPlay(p: { schoolId: string; classId: string; title: string; by: Author; scenes: readonly { title: string; writers: readonly string[] }[] }): string {
    const id = randomUUID();
    const t = this.now();
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO class_plays (id, school_id, class_id, title, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, p.schoolId, p.classId, p.title, p.by.login, t, t);
      p.scenes.forEach((s) => this.insertScene(id, s, p.by));
    })();
    return id;
  }

  private insertScene(playId: string, s: { title: string; writers: readonly string[] }, by: Author): string {
    const id = randomUUID();
    const max = (this.db.prepare('SELECT max(position) AS m FROM class_play_scenes WHERE play_id = ?').get(playId) as { m: number | null }).m;
    this.db.prepare('INSERT INTO class_play_scenes (id, play_id, position, title, writers, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, playId, (max ?? -1) + 1, s.title, JSON.stringify(s.writers), this.now());
    this.change(playId, id, by, 'added', { note: s.title });
    return id;
  }

  addScene(playId: string, s: { title: string; writers: readonly string[] }, by: Author): string {
    return this.db.transaction(() => {
      const id = this.insertScene(playId, s, by);
      this.touch(playId);
      return id;
    })();
  }

  updatePlay(id: string, change: { title?: string; locked?: boolean }) {
    if (change.title !== undefined) this.db.prepare('UPDATE class_plays SET title = ? WHERE id = ?').run(change.title, id);
    if (change.locked !== undefined) this.db.prepare('UPDATE class_plays SET locked = ? WHERE id = ?').run(change.locked ? 1 : 0, id);
    this.touch(id);
  }

  deletePlay(id: string) {
    this.db.prepare('DELETE FROM class_plays WHERE id = ?').run(id);
  }

  setSceneTitle(playId: string, sceneId: string, title: string, by: Author) {
    this.db.transaction(() => {
      this.db.prepare('UPDATE class_play_scenes SET title = ? WHERE id = ? AND play_id = ?').run(title, sceneId, playId);
      this.change(playId, sceneId, by, 'renamed', { note: title });
      this.touch(playId);
    })();
  }

  setWriters(playId: string, sceneId: string, writers: readonly string[], by: Author, kind: 'writers' | 'claimed' = 'writers') {
    this.db.transaction(() => {
      this.db.prepare('UPDATE class_play_scenes SET writers = ? WHERE id = ? AND play_id = ?').run(JSON.stringify(writers), sceneId, playId);
      this.change(playId, sceneId, by, kind, { note: writers.join(',') });
      this.touch(playId);
    })();
  }

  /** Moves a scene to `to` (0 = first), the others closing up around it. */
  moveScene(playId: string, sceneId: string, to: number) {
    const ids = this.scenes(playId).map((s) => s.id).filter((id) => id !== sceneId);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, sceneId);
    this.db.transaction(() => {
      ids.forEach((id, i) => this.db.prepare('UPDATE class_play_scenes SET position = ? WHERE id = ?').run(i, id));
      this.touch(playId);
    })();
  }

  deleteScene(playId: string, sceneId: string) {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM class_play_scenes WHERE id = ? AND play_id = ?').run(sceneId, playId);
      this.scenes(playId).forEach((s, i) => this.db.prepare('UPDATE class_play_scenes SET position = ? WHERE id = ?').run(i, s.id));
      this.touch(playId);
    })();
  }

  /**
   * Saves a writer's text over version `baseVersion`. If someone saved since (the version moved on), nothing is
   * overwritten: both are kept, the other's text first and then this writer's under a line that says so, and
   * `conflict` names who saved in between.
   */
  saveText(playId: string, sceneId: string, text: string, baseVersion: number, by: Author): { scene: SceneRow; conflict: { with: string } | null } {
    return this.db.transaction(() => {
      const s = this.scene(playId, sceneId);
      if (!s) throw new Error(`no scene ${sceneId} in play ${playId}`);
      let saved = text;
      let conflict: { with: string } | null = null;
      if (s.version !== baseVersion) {
        if (s.text === text) return { scene: s, conflict: null };
        const other = s.updated_by_name ?? 'someone';
        conflict = { with: other };
        saved = `${s.text.trimEnd()}\n\n${keptLine(by.name, other)}\n\n${text.trimStart()}`;
      } else if (s.text === text) return { scene: s, conflict: null };
      const t = this.now();
      this.db.prepare('UPDATE class_play_scenes SET text = ?, version = version + 1, updated_by = ?, updated_by_name = ?, updated_at = ? WHERE id = ?').run(saved, by.login, by.name, t, sceneId);
      const last = this.db.prepare('SELECT * FROM class_play_changes WHERE scene_id = ? ORDER BY id DESC LIMIT 1').get(sceneId) as ChangeRow | undefined;
      if (!conflict && last && last.kind === 'text' && last.login === by.login && t - last.at < CHANGE_MERGE_MS) {
        this.db.prepare('UPDATE class_play_changes SET text = ?, words = ?, at = ? WHERE id = ?').run(saved, wordCount(saved), t, last.id);
      } else {
        this.change(playId, sceneId, by, conflict ? 'conflict' : 'text', { text: saved, note: conflict?.with });
      }
      this.touch(playId);
      return { scene: this.scene(playId, sceneId)!, conflict };
    })();
  }

  history(playId: string, sceneId: string): ChangeRow[] {
    return this.db.prepare('SELECT * FROM class_play_changes WHERE play_id = ? AND scene_id = ? ORDER BY id DESC').all(playId, sceneId) as ChangeRow[];
  }

  comments(playId: string): CommentRow[] {
    return this.db.prepare('SELECT * FROM class_play_comments WHERE play_id = ? ORDER BY at, rowid').all(playId) as CommentRow[];
  }

  addComment(playId: string, sceneId: string, text: string, by: Author): string {
    const id = randomUUID();
    this.db.prepare('INSERT INTO class_play_comments (id, play_id, scene_id, login, name, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, playId, sceneId, by.login, by.name, text, this.now());
    return id;
  }

  deleteComment(playId: string, commentId: string): boolean {
    return this.db.prepare('DELETE FROM class_play_comments WHERE id = ? AND play_id = ?').run(commentId, playId).changes > 0;
  }

  classIds(): string[] {
    return (this.db.prepare('SELECT DISTINCT class_id FROM class_plays').all() as { class_id: string }[]).map((r) => r.class_id);
  }

  deletePlaysOfClass(classId: string): number {
    return this.db.prepare('DELETE FROM class_plays WHERE class_id = ?').run(classId).changes;
  }

  close() {
    this.db.close();
  }

  private touch(playId: string) {
    this.db.prepare('UPDATE class_plays SET updated_at = ? WHERE id = ?').run(this.now(), playId);
  }

  private change(playId: string, sceneId: string | null, by: Author, kind: ChangeKind, more: { text?: string; note?: string }) {
    this.db
      .prepare('INSERT INTO class_play_changes (play_id, scene_id, login, name, kind, words, text, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(playId, sceneId, by.login, by.name, kind, more.text === undefined ? null : wordCount(more.text), more.text ?? null, more.note ?? null, this.now());
  }
}

/** The line put between two versions of a scene kept after two saves at once (a Fountain action line, forced with "!"). */
export const keptLine = (mine: string, other: string) => `!=== ${mine}’s version below. ${other} changed this scene at the same time, so both are kept: read them and keep the best of each. ===`;
