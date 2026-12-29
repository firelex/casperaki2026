// make·words's pieces of the signed-in app login (Casperaki 64's p., t., c. and f. accounts: the MAKE bridge's login or
// casperaki.com's accounts session), behind the brain's sign-in. The data: store.ts.
//
//   GET    /api/make/pieces                                {pieces}       newest first
//   PUT    /api/make/pieces/:id {kind, title, text}        {piece}        a new piece, or a change to one (its kind stays)
//   DELETE /api/make/pieces/:id                            204, or 404
//   POST   /api/make/pieces/import {pieces: [Piece]}       {pieces, added} the browser's shelf, brought here once: pieces
//                                                                         whose id is here already are left as they are
//
// Any other login (the household's, through the gateway) is 403: its writing stays in the browser. Errors are {error};
// nothing the children write is logged.

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { appAccount } from '../../auth/accounts.js';
import { PIECE_KINDS, PIECE_LIMITS, type Piece, type PieceStore } from './store.js';

const Id = z.string().regex(/^[A-Za-z0-9-]{1,64}$/u);
const Kind = z.enum(PIECE_KINDS);
const Title = z.string().max(PIECE_LIMITS.title, 'This title is too long.');
const Text = z.string().max(PIECE_LIMITS.text, 'This piece is too long to keep: split it into two.');
const Put = z.object({ kind: Kind, title: Title, text: Text }).strict();
const Imported = z.object({ id: Id, kind: Kind, title: Title, text: Text, updatedAt: z.string().datetime({ offset: true }) }).strict();
const Import = z.object({ pieces: z.array(Imported).max(PIECE_LIMITS.perLogin) }).strict();

const NOT_SET = "make·words keeps app accounts' writing in the brain's MAKE database: set BRAIN_CLASS_PLAYS_DB and the MAKE bridge in brain.env.";
const FULL = `You have ${PIECE_LIMITS.perLogin} pieces already: delete some you no longer need first.`;

/** The app login asking, or null (then it answered 403). */
function loginOf(req: Request, res: Response): string | null {
  const a = appAccount(req);
  if (!a) {
    res.status(403).json({ error: "This sign-in keeps its writing in the browser, not here: these addresses are for Casperaki 64's accounts." });
    return null;
  }
  return a.login;
}

function parse<T>(schema: z.ZodType<T>, body: unknown, res: Response): T | null {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  res.status(400).json({ error: r.error.issues[0]?.message ?? 'That is not a piece of writing.' });
  return null;
}

export function createPiecesRouter(deps: { pieces: PieceStore | undefined; now?: () => Date }): Router {
  const now = deps.now ?? (() => new Date());
  const r = Router();
  r.use('/api/make/pieces', (_req, res, next) => (deps.pieces ? next() : res.status(503).json({ error: NOT_SET })));
  const store = () => deps.pieces!;

  r.get('/api/make/pieces', (req, res) => {
    const login = loginOf(req, res);
    if (login) res.json({ pieces: store().list(login) });
  });

  r.put('/api/make/pieces/:id', (req, res) => {
    const login = loginOf(req, res);
    if (!login) return;
    const id = parse(Id, req.params.id, res);
    const body = id && parse(Put, req.body, res);
    if (!id || !body) return;
    const before = store().get(login, id);
    if (before && before.kind !== body.kind) return res.status(409).json({ error: `This piece is one of your ${before.kind}, not ${body.kind}.` });
    if (!before && store().count(login) >= PIECE_LIMITS.perLogin) return res.status(409).json({ error: FULL });
    const piece: Piece = { id, kind: body.kind, title: body.title, text: body.text, updatedAt: now().toISOString() };
    store().put(login, piece);
    res.json({ piece });
  });

  r.delete('/api/make/pieces/:id', (req, res) => {
    const login = loginOf(req, res);
    if (!login) return;
    if (!store().remove(login, req.params.id)) return res.status(404).json({ error: 'There is no such piece.' });
    res.status(204).end();
  });

  r.post('/api/make/pieces/import', (req, res) => {
    const login = loginOf(req, res);
    if (!login) return;
    const body = parse(Import, req.body, res);
    if (!body) return;
    const ids = new Set(store().list(login).map((p) => p.id));
    const fresh = body.pieces.filter((p) => !ids.has(p.id));
    if (ids.size + new Set(fresh.map((p) => p.id)).size > PIECE_LIMITS.perLogin) return res.status(409).json({ error: FULL });
    const added = store().importMissing(login, body.pieces);
    res.json({ pieces: store().list(login), added });
  });

  return r;
}
