import { useCallback, useEffect, useRef, useState } from 'react';

import { piecesApi } from '../../api/pieces';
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
 * make·words keeps the writing of the household's logins and of visitors in this browser (localStorage), one shelf per
 * login ("guest" signed out). A Casperaki 64 app account's (a pupil's, teacher's, child's or parent's) is kept by the
 * brain instead (useBrainShelf below). A shelf that cannot be read is an error naming its key: nothing is thrown away.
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

/** Where a shelf is: loading (the brain's, not here yet), ready, or an error saying what failed. */
export type ShelfState = { readonly ready: boolean; readonly error: string | null; readonly where: 'browser' | 'brain' };

/** The pieces of one login, newest first, and the ways to change them: in the brain for an app account (`inBrain`),
 *  else in this browser. */
export function useShelf(login: string, inBrain: boolean) {
  const local = useBrowserShelf(login);
  const brain = useBrainShelf(login, inBrain);
  return inBrain ? brain : { ...local, ready: true, error: null, where: 'browser' as const };
}

/** An app account's pieces from the brain, with the shelf this browser still has for the login brought there first
 *  and then cleared here (only once the brain has them: a failure leaves the browser's shelf as it was). */
export async function openBrainShelf(login: string, api: Pick<typeof piecesApi, 'list' | 'bring'> = piecesApi, storage: Storage = localStorage): Promise<Piece[]> {
  const here = readShelf(login, storage);
  if (!here.length) return (await api.list()).pieces;
  const { pieces } = await api.bring(here);
  storage.removeItem(shelfKey(login));
  return pieces;
}

/** How long after the last change a piece is saved to the brain. */
export const SAVE_AFTER_MS = 700;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * An app account's shelf, kept by the brain (/api/make/pieces). On opening, a shelf this browser still has for the login
 * is brought to the brain first and then cleared here; bringing it again (after a reload partway) adds nothing twice,
 * as the brain keeps each piece's id. Changes are saved a moment after typing stops, and at once when the page goes.
 */
export function useBrainShelf(login: string, enabled: boolean) {
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<Piece[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const show = useCallback((next: Piece[]) => {
    latest.current = next;
    setPieces(next);
  }, []);
  const failed = useCallback((what: string) => (e: unknown) => setError(`${what}: ${messageOf(e)}`), []);

  useEffect(() => {
    if (!enabled) return;
    let gone = false;
    openBrainShelf(login).then((all) => !gone && show(all), failed('Your writing could not be loaded'));
    return () => {
      gone = true;
    };
  }, [enabled, login, show, failed]);

  const saveNow = useCallback(
    (id: string, leaving = false) => {
      const t = timers.current.get(id);
      if (t === undefined) return;
      clearTimeout(t);
      timers.current.delete(id);
      const p = latest.current.find((x) => x.id === id);
      if (!p) return;
      if (leaving) piecesApi.saveAsLeaving(p);
      else piecesApi.save(p).catch(failed(`“${p.title || 'Untitled'}” could not be saved`));
    },
    [failed],
  );
  // Whatever is waiting is saved when the page goes or the desk closes.
  useEffect(() => {
    if (!enabled) return;
    const waiting = timers.current;
    const leave = () => [...waiting.keys()].forEach((id) => saveNow(id, true));
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      [...waiting.keys()].forEach((id) => saveNow(id));
    };
  }, [enabled, saveNow]);

  const add = useCallback(
    (kind: WriteKind): Piece => {
      const piece: Piece = { id: crypto.randomUUID(), kind, title: '', text: '', updatedAt: new Date().toISOString() };
      show([piece, ...latest.current]);
      piecesApi.save(piece).catch(failed('The new piece could not be saved'));
      return piece;
    },
    [show, failed],
  );
  const update = useCallback(
    (id: string, change: Partial<Pick<Piece, 'title' | 'text'>>) => {
      const all = latest.current;
      const i = all.findIndex((p) => p.id === id);
      if (i < 0) throw new Error(`make·words: no piece ${id} on this shelf`);
      const changed = { ...all[i], ...change, updatedAt: new Date().toISOString() };
      show([changed, ...all.slice(0, i), ...all.slice(i + 1)]);
      const t = timers.current.get(id);
      if (t !== undefined) clearTimeout(t);
      timers.current.set(id, setTimeout(() => saveNow(id), SAVE_AFTER_MS));
    },
    [show, saveNow],
  );
  const remove = useCallback(
    (id: string) => {
      const t = timers.current.get(id);
      if (t !== undefined) clearTimeout(t);
      timers.current.delete(id);
      show(latest.current.filter((p) => p.id !== id));
      piecesApi.remove(id).catch(failed('The piece could not be deleted'));
    },
    [show, failed],
  );
  return { pieces: pieces ?? [], add, update, remove, ready: pieces !== null, error, where: 'brain' as const };
}

/** The pieces of one login in this browser, newest first, and the ways to change them (each change is saved at once). */
function useBrowserShelf(login: string) {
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
