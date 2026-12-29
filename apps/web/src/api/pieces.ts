import { defaultBrainClient } from './client';
import type { Piece } from '../pages/make/writings';

/** make·words's pieces of a Casperaki 64 app account, kept by the brain (apps/brain/src/make/pieces/route.ts). */
const base = '/api/make/pieces';
const at = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const piecesApi = {
  list: () => defaultBrainClient.get<{ pieces: Piece[] }>(base),
  /** The browser's shelf, brought to the brain once: pieces it has already are left as they are there. */
  bring: (pieces: readonly Piece[]) => defaultBrainClient.post<{ pieces: Piece[]; added: number }>(`${base}/import`, { pieces }),
  save: (p: Pick<Piece, 'id' | 'kind' | 'title' | 'text'>) => defaultBrainClient.put<{ piece: Piece }>(at(p.id), { kind: p.kind, title: p.title, text: p.text }),
  remove: (id: string) => defaultBrainClient.delete(at(id)),
  /** A save as the page goes away (pagehide): the browser sends it even after the page has gone. */
  saveAsLeaving: (p: Pick<Piece, 'id' | 'kind' | 'title' | 'text'>) =>
    void fetch(at(p.id), { method: 'PUT', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: p.kind, title: p.title, text: p.text }) }),
};
