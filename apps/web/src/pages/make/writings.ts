import { useCallback, useState } from 'react';

import type { WriteKind } from './programs';

/** A piece of make·words: a story, a book, a poem or a script. */
export interface Piece {
  readonly id: string;
  readonly kind: WriteKind;
  readonly title: string;
  readonly text: string;
  readonly updatedAt: string;
}

/**
 * make·words keeps the child's writing in this browser (localStorage), one shelf per login ("guest" signed out), until
 * the brain stores it. A shelf that cannot be read is an error naming its key: nothing is thrown away.
 */
export const shelfKey = (login: string) => `casperaki.make.write.v1:${login}`;

export function readShelf(login: string, storage: Storage = localStorage): Piece[] {
  const raw = storage.getItem(shelfKey(login));
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error(`make·words: ${shelfKey(login)} in this browser is not a list of pieces`);
  return parsed as Piece[];
}

function writeShelf(login: string, pieces: readonly Piece[], storage: Storage = localStorage) {
  storage.setItem(shelfKey(login), JSON.stringify(pieces));
}

/** The pieces of one login, newest first, and the ways to change them (each change is saved at once). */
export function useShelf(login: string) {
  const [pieces, setPieces] = useState<Piece[]>(() => readShelf(login));
  const save = useCallback(
    (next: Piece[]) => {
      writeShelf(login, next);
      setPieces(next);
    },
    [login],
  );
  const add = useCallback(
    (kind: WriteKind): Piece => {
      const piece: Piece = { id: crypto.randomUUID(), kind, title: '', text: '', updatedAt: new Date().toISOString() };
      save([piece, ...readShelf(login)]);
      return piece;
    },
    [login, save],
  );
  const update = useCallback(
    (id: string, change: Partial<Pick<Piece, 'title' | 'text'>>) => {
      const all = readShelf(login);
      const i = all.findIndex((p) => p.id === id);
      if (i < 0) throw new Error(`make·words: no piece ${id} on this browser's shelf`);
      const changed = { ...all[i], ...change, updatedAt: new Date().toISOString() };
      save([changed, ...all.slice(0, i), ...all.slice(i + 1)]);
    },
    [login, save],
  );
  const remove = useCallback((id: string) => save(readShelf(login).filter((p) => p.id !== id)), [login, save]);
  return { pieces, add, update, remove };
}
