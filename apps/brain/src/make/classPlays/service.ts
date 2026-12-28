// The rules of MAKE's class plays: who may read and change what. Every call names the login (p.<username> or
// t.<teacher id>, from the gateway) and the school the gateway named (X-Casperaki-School, when it named one); the
// accounts server says which class the login is in and who is in a class, on every call.
//
//   - Only pupils of the play's class and the class's teacher see the play; anyone else is told there is no such play.
//   - A pupil edits only the scenes they are a writer of, and may take an open scene (one with no writers); nobody
//     edits while the play is locked or its class is archived. Saves carry the version they were made over: two saves
//     at once keep both versions (store.ts).
//   - The teacher makes the play and its scenes, assigns writers, locks and unlocks it, sees each scene's history and
//     comments on a scene; a comment is seen by the teacher and that scene's writers only. Teachers do not write
//     pupils' lines, but may delete a scene or the play.

import type { Accounts, SchoolClass, SchoolPerson } from './accounts.js';
import { ClassPlayStore, wordCount, type Author, type CommentRow, type PlayRow, type SceneRow } from './store.js';

export class PlayError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const PLAY_LIMITS = { title: 120, sceneTitle: 120, scenes: 40, sceneText: 60_000, comment: 1000, playsPerClass: 30 } as const;

/** Who is asking: their login and, when the gateway named one, their school. */
export interface Asker {
  readonly login: string;
  readonly school: string | null;
}

/** A login the class plays are for: a pupil's or a teacher's (families' and the household's are not). */
export const isSchoolLogin = (login: string) => /^[pt]\.[a-z0-9._-]{1,68}$/u.test(login);

/** How long a writer counts as "in" a scene after their page last said so. */
export const HERE_MS = 20_000;

interface Access {
  readonly role: 'teacher' | 'pupil';
  readonly me: Author;
  readonly cls: SchoolClass;
  readonly play: PlayRow;
}

const NO_PLAY = 'There is no such class play in your class.';

export class ClassPlays {
  /** Who has each scene open to write in it: scene id -> login -> {name, when}. In memory: it only matters for seconds. */
  private readonly here = new Map<string, Map<string, { name: string; at: number }>>();

  constructor(
    private readonly store: ClassPlayStore,
    private readonly accounts: Accounts,
    private readonly now: () => number = Date.now,
  ) {}

  private async person(a: Asker): Promise<SchoolPerson> {
    if (!isSchoolLogin(a.login)) throw new PlayError(403, 'Class plays are for pupils and teachers with a school account.');
    const p = await this.accounts.personOf(a.login);
    if (!p) throw new PlayError(403, 'Your school account is not known. Ask your teacher.');
    if (a.school !== null && a.school !== p.schoolId) throw new PlayError(403, 'Your school does not match your account.');
    return p;
  }

  private async access(a: Asker, playId: string): Promise<Access> {
    if (!isSchoolLogin(a.login)) throw new PlayError(403, 'Class plays are for pupils and teachers with a school account.');
    const play = this.store.play(playId);
    if (!play) throw new PlayError(404, NO_PLAY);
    const cls = await this.accounts.classOf(play.class_id);
    if (!cls || cls.schoolId !== play.school_id) throw new PlayError(404, NO_PLAY);
    if (a.school !== null && a.school !== cls.schoolId) throw new PlayError(404, NO_PLAY);
    if (a.login === cls.teacher) {
      const t = await this.accounts.personOf(a.login);
      if (!t || t.schoolId !== cls.schoolId || !t.classes.some((c) => c.id === cls.id)) throw new PlayError(404, NO_PLAY);
      return { role: 'teacher', me: { login: a.login, name: t.name }, cls, play };
    }
    const pupil = cls.pupils.find((p) => p.login === a.login);
    if (!pupil) throw new PlayError(404, NO_PLAY);
    if (cls.archived) throw new PlayError(403, 'Your class is archived, so its play is closed.');
    return { role: 'pupil', me: { login: a.login, name: pupil.name }, cls, play };
  }

  private teacherOnly(x: Access) {
    if (x.role !== 'teacher') throw new PlayError(403, 'Only your teacher can do that.');
  }

  private sceneOf(x: Access, sceneId: string): SceneRow {
    const s = this.store.scene(x.play.id, sceneId);
    if (!s) throw new PlayError(404, 'There is no such scene in this play.');
    return s;
  }

  private checkWriters(cls: SchoolClass, writers: readonly string[]): string[] {
    const inClass = new Set(cls.pupils.map((p) => p.login));
    for (const w of writers) if (!inClass.has(w)) throw new PlayError(400, `${w} is not a pupil of ${cls.name}.`);
    return [...new Set(writers)];
  }

  // ---- reading ----

  /** The asker's plays: a pupil's class's, or those of every class a teacher runs (and those classes, to make one). */
  async list(a: Asker) {
    const p = await this.person(a);
    const classes = p.kind === 'pupil' ? p.classes.filter((c) => !c.archived) : p.classes;
    const names = new Map(classes.map((c) => [c.id, c.name]));
    const plays = this.store.playsOfClasses(p.schoolId, classes.map((c) => c.id)).map((play) => {
      const scenes = this.store.scenes(play.id);
      return {
        id: play.id, title: play.title, classId: play.class_id, className: names.get(play.class_id)!, locked: play.locked === 1, updatedAt: play.updated_at,
        scenes: scenes.length, mine: scenes.filter((s) => (JSON.parse(s.writers) as string[]).includes(a.login)).length,
        open: scenes.filter((s) => (JSON.parse(s.writers) as string[]).length === 0).length,
      };
    });
    // A teacher's classes with their pupils, to give scenes to a new play's writers.
    const own = p.kind === 'teacher'
      ? await Promise.all(classes.map(async (c) => ({ ...c, pupils: (await this.accounts.classOf(c.id))?.pupils ?? [] })))
      : [];
    return { me: { kind: p.kind, login: p.login, name: p.name }, classes: own, plays };
  }

  /** The whole play: every scene in order (comments only on the scenes the asker writes, or all for the teacher). */
  async get(a: Asker, playId: string) {
    const x = await this.access(a, playId);
    const names = new Map(x.cls.pupils.map((p) => [p.login, p.name]));
    const comments = this.store.comments(x.play.id);
    const locked = x.play.locked === 1;
    return {
      id: x.play.id, title: x.play.title, locked, classId: x.cls.id, className: x.cls.name, updatedAt: x.play.updated_at,
      role: x.role, me: x.me, pupils: x.role === 'teacher' ? x.cls.pupils : [],
      scenes: this.store.scenes(x.play.id).map((s) => {
        const writers = JSON.parse(s.writers) as string[];
        const writes = writers.includes(a.login);
        return {
          id: s.id, title: s.title, text: s.text, version: s.version, updatedAt: s.updated_at, updatedBy: s.updated_by_name, words: wordCount(s.text),
          writers: writers.map((w) => ({ login: w, name: names.get(w) ?? 'someone who has left the class' })),
          canEdit: x.role === 'pupil' && writes && !locked, canClaim: x.role === 'pupil' && writers.length === 0 && !locked,
          here: this.hereIn(s.id, a.login),
          comments: x.role === 'teacher' || writes ? comments.filter((c) => c.scene_id === s.id).map(commentJson) : null,
        };
      }),
    };
  }

  /** A scene's history, newest first (the teacher's). */
  async history(a: Asker, playId: string, sceneId: string) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    this.sceneOf(x, sceneId);
    return this.store.history(x.play.id, sceneId).map((c) => ({ id: c.id, at: c.at, name: c.name, login: c.login, kind: c.kind, words: c.words, text: c.text, note: c.note }));
  }

  // ---- the teacher's ----

  async create(a: Asker, b: { classId: string; title: string; scenes: readonly { title: string; writers: readonly string[] }[] }) {
    const p = await this.person(a);
    if (p.kind !== 'teacher') throw new PlayError(403, 'Only a teacher can start a class play.');
    const c = p.classes.find((k) => k.id === b.classId);
    if (!c) throw new PlayError(404, 'That is not one of your classes.');
    if (c.archived) throw new PlayError(409, `${c.name} is archived: open the class again first.`);
    const cls = await this.accounts.classOf(c.id);
    if (!cls) throw new PlayError(404, 'That class no longer exists.');
    if (this.store.playsOfClasses(p.schoolId, [c.id]).length >= PLAY_LIMITS.playsPerClass) throw new PlayError(409, `${c.name} has ${PLAY_LIMITS.playsPerClass} plays, the most a class can have. Delete an old one first.`);
    const scenes = b.scenes.map((s) => ({ title: s.title, writers: this.checkWriters(cls, s.writers) }));
    return this.get(a, this.store.createPlay({ schoolId: p.schoolId, classId: c.id, title: b.title, by: { login: p.login, name: p.name }, scenes }));
  }

  async update(a: Asker, playId: string, b: { title?: string; locked?: boolean }) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    this.store.updatePlay(x.play.id, b);
    return this.get(a, playId);
  }

  async remove(a: Asker, playId: string) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    this.store.deletePlay(x.play.id);
  }

  async addScene(a: Asker, playId: string, b: { title: string; writers: readonly string[] }) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    if (this.store.scenes(x.play.id).length >= PLAY_LIMITS.scenes) throw new PlayError(409, `A play can have ${PLAY_LIMITS.scenes} scenes at most.`);
    this.store.addScene(x.play.id, { title: b.title, writers: this.checkWriters(x.cls, b.writers) }, x.me);
    return this.get(a, playId);
  }

  async updateScene(a: Asker, playId: string, sceneId: string, b: { title?: string; writers?: readonly string[]; position?: number }) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    const s = this.sceneOf(x, sceneId);
    if (b.title !== undefined && b.title !== s.title) this.store.setSceneTitle(x.play.id, s.id, b.title, x.me);
    if (b.writers !== undefined) this.store.setWriters(x.play.id, s.id, this.checkWriters(x.cls, b.writers), x.me);
    if (b.position !== undefined) this.store.moveScene(x.play.id, s.id, b.position);
    return this.get(a, playId);
  }

  async removeScene(a: Asker, playId: string, sceneId: string) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    this.store.deleteScene(x.play.id, this.sceneOf(x, sceneId).id);
    return this.get(a, playId);
  }

  async comment(a: Asker, playId: string, sceneId: string, text: string) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    this.store.addComment(x.play.id, this.sceneOf(x, sceneId).id, text, x.me);
    return this.get(a, playId);
  }

  async removeComment(a: Asker, playId: string, commentId: string) {
    const x = await this.access(a, playId);
    this.teacherOnly(x);
    if (!this.store.deleteComment(x.play.id, commentId)) throw new PlayError(404, 'There is no such comment.');
    return this.get(a, playId);
  }

  // ---- the pupils' ----

  private writable(x: Access, s: SceneRow) {
    if (x.role !== 'pupil') throw new PlayError(403, 'Only the pupils writing this scene can change its words.');
    if (!(JSON.parse(s.writers) as string[]).includes(x.me.login)) throw new PlayError(403, 'This scene is not yours to write. You can read it.');
    if (x.play.locked === 1) throw new PlayError(423, 'Your teacher has locked the play, so nobody can change it now.');
  }

  /** A pupil takes an open scene: they become its writer. */
  async claim(a: Asker, playId: string, sceneId: string) {
    const x = await this.access(a, playId);
    if (x.role !== 'pupil') throw new PlayError(403, 'Only pupils take scenes to write. Assign writers instead.');
    if (x.play.locked === 1) throw new PlayError(423, 'Your teacher has locked the play, so nobody can change it now.');
    const s = this.sceneOf(x, sceneId);
    if ((JSON.parse(s.writers) as string[]).length) throw new PlayError(409, 'Someone is already writing this scene.');
    this.store.setWriters(x.play.id, s.id, [x.me.login], x.me, 'claimed');
    return this.get(a, playId);
  }

  /** Saves a writer's text over the version they had. */
  async save(a: Asker, playId: string, sceneId: string, text: string, baseVersion: number) {
    const x = await this.access(a, playId);
    const s = this.sceneOf(x, sceneId);
    this.writable(x, s);
    const r = this.store.saveText(x.play.id, s.id, text, baseVersion, x.me);
    this.markHere(s.id, x.me);
    return { version: r.scene.version, text: r.scene.text, updatedBy: r.scene.updated_by_name, conflict: r.conflict };
  }

  /** A writer's page says they have the scene open; the answer is its version now and who else is in it. */
  async present(a: Asker, playId: string, sceneId: string) {
    const x = await this.access(a, playId);
    const s = this.sceneOf(x, sceneId);
    this.writable(x, s);
    this.markHere(s.id, x.me);
    return { version: s.version, text: s.text, updatedBy: s.updated_by_name, here: this.hereIn(s.id, x.me.login) };
  }

  /** For the helper: the play's title and scenes in order, and which one the asker is writing (null: none). */
  async forHelper(a: Asker, playId: string, sceneId: string | null) {
    const x = await this.access(a, playId);
    const scenes = this.store.scenes(x.play.id);
    let mine: number | null = null;
    if (sceneId !== null) {
      mine = scenes.findIndex((s) => s.id === sceneId);
      if (mine < 0) throw new PlayError(404, 'There is no such scene in this play.');
      if (x.role === 'pupil' && !(JSON.parse(scenes[mine].writers) as string[]).includes(x.me.login)) throw new PlayError(403, 'This scene is not yours to write. You can read it.');
    }
    return { title: x.play.title, scenes: scenes.map((s) => ({ title: s.title, text: s.text })), mine, role: x.role };
  }

  /** Deletes the plays of classes the accounts server no longer has (a class deleted takes everything its pupils
   *  made). Only a definite "no such class" deletes; an accounts server that cannot answer is an error. */
  async sweepDeletedClasses(): Promise<number> {
    let n = 0;
    for (const id of this.store.classIds()) if ((await this.accounts.classOf(id)) === null) n += this.store.deletePlaysOfClass(id);
    return n;
  }

  private markHere(sceneId: string, me: Author) {
    let m = this.here.get(sceneId);
    if (!m) this.here.set(sceneId, (m = new Map()));
    m.set(me.login, { name: me.name, at: this.now() });
  }

  private hereIn(sceneId: string, notLogin: string): string[] {
    const m = this.here.get(sceneId);
    if (!m) return [];
    const t = this.now();
    for (const [login, h] of m) if (t - h.at > HERE_MS) m.delete(login);
    return [...m].filter(([login]) => login !== notLogin).map(([, h]) => h.name);
  }
}

const commentJson = (c: CommentRow) => ({ id: c.id, name: c.name, text: c.text, at: c.at });
