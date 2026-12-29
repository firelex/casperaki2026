// From school to home (owner, 2026-12-29): what Casperaki 64's accounts server asks MAKE about a pupil's work, for the
// take-home letter (copying a pupil's own work into a child of the family that redeems it) and the class showcase
// (a read-only view of the work the teacher chose). The contract: casperaki64's docs/schools.md, "From school to
// home", "The contract between the accounts server and the programs that keep the work"; this side: docs/accounts.md.
//
//   GET  /internal/work-of?login=p.<username>          {login, items: [{id, title, kind, updated}]}  the pupil's OWN work
//   POST /internal/copy-work {from, to, ids, key}       {copied: [{id, newId}]}  idempotent per (key, id)
//   GET  /internal/showcase-item?id=&owner=p.<username> | ?id=&class=<class id>
//                                                       {id, kind, title, text, audio, audioWords}
//   GET  /internal/showcase-audio?id=&owner= | &class=  the song's recording (audio/mpeg), 409 when there is none
//   GET  /internal/class-work?class=<class id>          {items}  the class's shared work: its class plays
//
// Items: "song:<project id>" (kind "song": the login's projects in the songs database, owner gateway:<login>) and
// "piece:<id>" (kinds "story", "book", "poem", "script": make·words's pieces, make/pieces/store.ts). A class's shared
// work is "play:<id>" (make/classPlays); there are no class musicals in MAKE, so "musical:<id>" is never one. Class
// plays are never a pupil's own work: they hold other pupils' words.
//
// Who may ask: only a request made on this computer (the socket's address is the loopback, and no X-Forwarded-For: the
// gateway in front of the brain on datigator sets one on every visitor's request) with the MAKE bridge's key in
// X-C64-Bridge-Key (BRAIN_C64_BRIDGE_KEY, the accounts server's SCHOOLS_MAKE_BRIDGE_KEY), compared in constant time.
// Anything else is 404 (no key: 401). The accounts server checks that the pupil is in the class and the items are the
// pupil's; this side checks that each id is the named login's or class's. No answer carries a pupil's name.

import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { copyFileSync, existsSync } from 'node:fs';

import express, { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { gatewayUser } from '../../auth/gatewayAuth.js';
import type { RenderService } from '../../render/renderService.js';
import type { ProjectRow, SongsStore } from '../../store.js';
import type { ClassPlayStore, PlayRow } from '../classPlays/store.js';
import { keptLine } from '../classPlays/store.js';
import type { Piece, PieceKind, PieceStore } from '../pieces/store.js';

const PUPIL = /^p\.[a-z0-9._-]{1,62}$/u;
const CHILD = /^c\.[a-z0-9._-]{1,62}$/u;
const CLASS_ID = /^[A-Za-z0-9._-]{1,80}$/u;
const ITEM = /^(song|piece|play|musical):([A-Za-z0-9-]{1,64})$/u;
const KEY = /^letter:[A-Za-z0-9._-]{1,80}$/u;

/** make·words's kinds as the contract names them (one piece of it). */
const ONE: Record<PieceKind, 'story' | 'book' | 'poem' | 'script'> = { stories: 'story', books: 'book', poems: 'poem', scripts: 'script' };

export interface Item { readonly id: string; readonly title: string; readonly kind: string; readonly updated: number }

export interface SchoolWorkDeps {
  /** The MAKE bridge's key (BRAIN_C64_BRIDGE_KEY). */
  readonly key: string;
  readonly songs: SongsStore;
  readonly pieces: PieceStore;
  readonly plays: ClassPlayStore;
  /** Server renders (none: this brain makes none, and no song can be played on a showcase). */
  readonly renders: RenderService | undefined;
  /** Where drawn artwork is kept (none: this brain draws none, and a copied song has no artwork). */
  readonly artwork: { fileOf(file: string): string } | undefined;
  readonly now?: () => Date;
}

/** The songs database's owner of a login (as the bridge's and the accounts session's users are: gatewayAuth.ts). */
const ownerOfLogin = (login: string) => gatewayUser(login).id;

class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function sameKey(got: unknown, want: string): boolean {
  if (typeof got !== 'string') return false;
  // Hashed first, so the comparison takes the same time whatever the lengths.
  const a = createHash('sha256').update(got).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/** A request made on this computer, not through the gateway (which sets X-Forwarded-For on every visitor's request). */
export function fromThisComputer(req: Request): boolean {
  return LOOPBACK.has(req.socket.remoteAddress ?? '') && req.headers['x-forwarded-for'] === undefined;
}

const untitled = (kind: PieceKind) => `Untitled ${ONE[kind]}`;
const songItem = (p: ProjectRow): Item => ({ id: `song:${p.id}`, title: p.title, kind: 'song', updated: Date.parse(p.updatedAt) });
const pieceItem = (p: Piece): Item => ({ id: `piece:${p.id}`, title: p.title.trim() || untitled(p.kind), kind: ONE[p.kind], updated: Date.parse(p.updatedAt) });

/** The pupil's project with this project id (an old version's address is not one). */
function projectOf(songs: SongsStore, login: string, projectId: string): ProjectRow | undefined {
  const p = songs.findProject(ownerOfLogin(login), projectId);
  return p && p.id === projectId ? p : undefined;
}

/** A class play's text for families: its scenes' texts in order (as make·words exports it), without the lines the
 *  brain writes when two saves crossed, which name the pupils. */
export function playShowcaseText(plays: ClassPlayStore, playId: string): string {
  const kept = new RegExp(`^${escapeRegExp(keptLine('\u0000', '\u0001')).replace('\u0000', '.*').replace('\u0001', '.*')}$`, 'u');
  return plays
    .scenes(playId)
    .map((s) => s.text.split('\n').filter((line) => !kept.test(line.trim())).join('\n').replace(/\n{3,}/gu, '\n\n').trim())
    .filter((t) => t !== '')
    .join('\n\n');
}
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

const playsOfClass = (plays: ClassPlayStore, classId: string) =>
  plays.db.prepare('SELECT * FROM class_plays WHERE class_id = ? ORDER BY created_at DESC').all(classId) as PlayRow[];

/** What a song's showcase says about its recording: ready, or not, in plain words for a parent. */
function audioOf(renders: RenderService | undefined, songId: string): { audio: 'ready' | 'not-rendered'; audioWords: string | null } {
  if (!renders) return { audio: 'not-rendered', audioWords: 'This song cannot be played here: recordings of songs are made on the server, and this one cannot make them.' };
  const st = renders.status(songId);
  if (st?.state === 'done') return { audio: 'ready', audioWords: null };
  const words =
    !st ? 'This song has not been made into a recording yet, so it cannot be played here.'
    : st.state === 'failed' ? 'Making the recording of this song did not work, so it cannot be played here.'
    : 'The recording of this song is still being made: try again later.';
  return { audio: 'not-rendered', audioWords: words };
}

const ShowcaseQuery = z.union([
  z.object({ id: z.string(), owner: z.string().regex(PUPIL, 'owner must be a pupil login, p.<username>') }).strict(),
  z.object({ id: z.string(), class: z.string().regex(CLASS_ID, 'class must be a class id') }).strict(),
]);
const CopyBody = z.object({
  from: z.string().regex(PUPIL, 'from must be a pupil login, p.<username>'),
  to: z.string().regex(CHILD, 'to must be a child login, c.<username>'),
  ids: z.array(z.string().regex(ITEM, 'every id must be song:<id> or piece:<id>')).min(1, 'ids is empty').max(200, 'at most 200 ids at once'),
  key: z.string().regex(KEY, 'key must be letter:<letter id>'),
}).strict();

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new Refused(400, r.error.issues[0]?.message ?? 'That request is not one this brain knows.');
  return r.data;
}

export function createSchoolWorkRouter(deps: SchoolWorkDeps): Router {
  const now = deps.now ?? (() => new Date());
  const r = Router();

  r.use('/internal', (req, res, next) => {
    if (!fromThisComputer(req)) return res.status(404).json({ error: 'There is nothing here.' });
    if (!sameKey(req.headers['x-c64-bridge-key'], deps.key)) return res.status(401).json({ error: 'Wrong or missing bridge key (X-C64-Bridge-Key).' });
    next();
  });
  r.use('/internal', express.json({ limit: '64kb' }));

  const handle = (fn: (req: Request, res: Response) => void) => (req: Request, res: Response) => {
    try {
      fn(req, res);
    } catch (e) {
      if (e instanceof Refused) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  };

  /** The pupil's own work: songs and make·words's pieces (never class plays). */
  const workOf = (login: string): Item[] =>
    [...deps.songs.listProjects(ownerOfLogin(login)).map(songItem), ...deps.pieces.list(login).map(pieceItem)].sort((a, b) => b.updated - a.updated);

  r.get('/internal/work-of', handle((req, res) => {
    const login = req.query.login;
    if (typeof login !== 'string' || !PUPIL.test(login)) throw new Refused(400, 'login must be a pupil login, p.<username>');
    res.json({ login, items: workOf(login) });
  }));

  r.post('/internal/copy-work', handle((req, res) => {
    const { from, to, ids, key } = parse(CopyBody, req.body);
    const at = now();
    // Every id must be the pupil's own before anything is copied.
    const items = ids.map((id) => {
      const [, kind, raw] = ITEM.exec(id)!;
      if (kind === 'song') {
        const p = projectOf(deps.songs, from, raw!);
        if (!p) throw new Refused(404, `${id} is not one of ${from}'s songs.`);
        return { id, song: p } as const;
      }
      if (kind === 'piece') {
        const p = deps.pieces.get(from, raw!);
        if (!p) throw new Refused(404, `${id} is not one of ${from}'s pieces of writing.`);
        return { id, piece: p } as const;
      }
      throw new Refused(404, `${id} is not ${from}'s own work: class plays and musicals are the class's, and are never copied.`);
    });
    const done = deps.plays.db.prepare('SELECT from_login, to_login, new_id FROM work_copies WHERE copy_key = ? AND item_id = ?');
    const record = deps.plays.db.prepare('INSERT INTO work_copies (copy_key, item_id, from_login, to_login, new_id, at) VALUES (?, ?, ?, ?, ?, ?)');
    const before = (id: string) => {
      const row = done.get(key, id) as { from_login: string; to_login: string; new_id: string } | undefined;
      if (row && (row.from_login !== from || row.to_login !== to)) throw new Refused(409, `${key} copied ${id} from ${row.from_login} to ${row.to_login} already, not from ${from} to ${to}.`);
      return row?.new_id;
    };
    for (const it of items) before(it.id);
    const copied = items.map((it) => {
      const again = before(it.id);
      if (again) return { id: it.id, newId: again };
      if ('piece' in it) {
        const newId = `piece:${randomUUID()}`;
        deps.pieces.transaction(() => {
          deps.pieces.put(to, { ...it.piece!, id: newId.slice('piece:'.length) });
          record.run(key, it.id, from, to, newId, at.getTime());
        });
        return { id: it.id, newId };
      }
      const newId = `song:${copySong(deps, it.song!, to, at)}`;
      record.run(key, it.id, from, to, newId, at.getTime());
      return { id: it.id, newId };
    });
    res.json({ copied });
  }));

  /** The item a showcase names, checked against its owner or its class. */
  const showcaseTarget = (q: unknown) => {
    const query = parse(ShowcaseQuery, q);
    const m = ITEM.exec(query.id);
    if (!m) throw new Refused(400, 'id must be song:<id>, piece:<id> or play:<id>');
    const [, kind, raw] = m;
    if ('owner' in query) {
      if (kind === 'song') {
        const p = projectOf(deps.songs, query.owner, raw!);
        if (p) return { id: query.id, song: p } as const;
      } else if (kind === 'piece') {
        const p = deps.pieces.get(query.owner, raw!);
        if (p) return { id: query.id, piece: p } as const;
      }
      throw new Refused(404, `${query.id} is not one of ${query.owner}'s own.`);
    }
    if (kind === 'play') {
      const play = deps.plays.play(raw!);
      if (play && play.class_id === query.class) return { id: query.id, play } as const;
    }
    throw new Refused(404, `${query.id} is not one of that class's shared work${kind === 'musical' ? ' (MAKE has no class musicals)' : ''}.`);
  };

  r.get('/internal/showcase-item', handle((req, res) => {
    const t = showcaseTarget(req.query);
    if ('song' in t) return res.json({ id: t.id, kind: 'song', title: t.song!.title, text: null, ...audioOf(deps.renders, t.song!.songId) });
    if ('piece' in t) {
      const p = t.piece!;
      return res.json({ id: t.id, kind: ONE[p.kind], title: p.title.trim() || untitled(p.kind), text: p.text, audio: null, audioWords: null });
    }
    res.json({ id: t.id, kind: 'play', title: t.play!.title, text: playShowcaseText(deps.plays, t.play!.id), audio: null, audioWords: null });
  }));

  r.get('/internal/showcase-audio', handle((req, res) => {
    const t = showcaseTarget(req.query);
    if (!('song' in t)) throw new Refused(404, `${t.id} is not a song.`);
    const songId = t.song!.songId;
    const { audio, audioWords } = audioOf(deps.renders, songId);
    if (audio !== 'ready') throw new Refused(409, audioWords!);
    const file = deps.renders!.mp3Path(songId);
    if (!existsSync(file)) throw new Error(`song ${songId}'s render is done but its recording ${file} is missing`);
    res.setHeader('content-type', 'audio/mpeg');
    res.setHeader('cache-control', 'no-store');
    res.sendFile(file);
  }));

  r.get('/internal/class-work', handle((req, res) => {
    const classId = req.query.class;
    if (typeof classId !== 'string' || !CLASS_ID.test(classId)) throw new Refused(400, 'class must be a class id');
    const items: Item[] = playsOfClass(deps.plays, classId).map((p) => ({ id: `play:${p.id}`, title: p.title, kind: 'play', updated: p.updated_at }));
    res.json({ items });
  }));

  r.use('/internal', (_req, res) => res.status(404).json({ error: 'There is no such internal address.' }));
  return r;
}

/** Copies a pupil's song into a child's songs: a project of its own on the same song (songs are content-addressed, so
 *  a change on either side makes a new version that only that side's project moves to), with its title, its Pro-mode
 *  mix, what its lyrics are about and a copy of its artwork. The answer: the new project's id. */
function copySong(deps: SchoolWorkDeps, p: ProjectRow, to: string, at: Date): string {
  const owner = ownerOfLogin(to);
  const when = at.toISOString();
  const had = deps.songs.getProject(owner, p.songId);
  deps.songs.upsertProject({ ownerId: owner, songId: p.songId, title: had?.title ?? p.title, createdAt: had?.createdAt ?? when, updatedAt: when });
  if (had) return had.id;
  if (p.mixOverrides) deps.songs.setProjectMix({ ownerId: owner, songId: p.songId, mixOverrides: p.mixOverrides, updatedAt: p.mixUpdatedAt ?? when });
  if (p.lyricsAbout) deps.songs.setProjectLyricsAbout({ ownerId: owner, songId: p.songId, about: p.lyricsAbout });
  if (p.artwork?.state === 'done' && deps.artwork) {
    const task = randomUUID();
    const file = `${task}.png`;
    copyFileSync(deps.artwork.fileOf(p.artwork.file), deps.artwork.fileOf(file));
    deps.songs.setProjectArtwork({ ownerId: owner, songId: p.songId, artwork: { state: 'done', task, file } });
  }
  return deps.songs.getProject(owner, p.songId)!.id;
}
