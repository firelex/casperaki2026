// make·words's solo pieces (stories, books, poems and scripts) of Casperaki 64's app logins (p., t., c. and f.), kept
// in MAKE's own SQLite file (BRAIN_CLASS_PLAYS_DB, table make_pieces: migration 2 of make/classPlays/store.ts), so a
// pupil's writing is not left in a shared school browser and can be taken home with a take-home letter. The
// household's logins and signed-out visitors keep theirs in the browser, as before (apps/web's pages/make/writings.ts).
//
// A piece has the id the browser gave it (a UUID), so the browser's shelf can be brought here once without making
// copies: importing a piece whose id is there already changes nothing.

import type Database from 'better-sqlite3';

export const PIECE_KINDS = ['stories', 'books', 'poems', 'scripts'] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/** A piece as the web app has it (pages/make/writings.ts). */
export interface Piece {
  readonly id: string;
  readonly kind: PieceKind;
  readonly title: string;
  readonly text: string;
  /** ISO time of the last change. */
  readonly updatedAt: string;
}

export const PIECE_LIMITS = { title: 300, text: 1_000_000, perLogin: 2000 } as const;

interface Row { id: string; kind: PieceKind; title: string; text: string; updated_at: string }
const toPiece = (r: Row): Piece => ({ id: r.id, kind: r.kind, title: r.title, text: r.text, updatedAt: r.updated_at });

export class PieceStore {
  constructor(private readonly db: Database.Database) {}

  /** The login's pieces, newest first. */
  list(login: string): Piece[] {
    return (this.db.prepare('SELECT id, kind, title, text, updated_at FROM make_pieces WHERE login = ? ORDER BY updated_at DESC, id').all(login) as Row[]).map(toPiece);
  }

  get(login: string, id: string): Piece | undefined {
    const r = this.db.prepare('SELECT id, kind, title, text, updated_at FROM make_pieces WHERE login = ? AND id = ?').get(login, id) as Row | undefined;
    return r && toPiece(r);
  }

  count(login: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM make_pieces WHERE login = ?').get(login) as { n: number }).n;
  }

  /** Saves a piece (a new one, or a change to the login's own). */
  put(login: string, p: Piece): void {
    this.db
      .prepare(
        `INSERT INTO make_pieces (login, id, kind, title, text, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (login, id) DO UPDATE SET title = excluded.title, text = excluded.text, updated_at = excluded.updated_at`,
      )
      .run(login, p.id, p.kind, p.title, p.text, p.updatedAt);
  }

  /** Adds the pieces whose ids the login does not have yet (the browser's shelf, brought here once): how many were added. */
  importMissing(login: string, pieces: readonly Piece[]): number {
    const insert = this.db.prepare('INSERT OR IGNORE INTO make_pieces (login, id, kind, title, text, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    return this.db.transaction(() => pieces.reduce((n, p) => n + insert.run(login, p.id, p.kind, p.title, p.text, p.updatedAt).changes, 0))();
  }

  remove(login: string, id: string): boolean {
    return this.db.prepare('DELETE FROM make_pieces WHERE login = ? AND id = ?').run(login, id).changes > 0;
  }

  /** Runs `fn` in one transaction of this database (the take-home copies: the pieces and their records together). */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }
}
