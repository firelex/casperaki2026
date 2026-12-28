// MAKE's class plays over HTTP (behind the brain's sign-in): a class writes one play together in make·words, scene by
// scene, and the teacher looks after it. The rules are in service.ts; the data in store.ts.
//
//   GET    /api/make/class-plays                          {me, classes (a teacher's), plays}
//   POST   /api/make/class-plays {classId, title, scenes: [{title, writers}]}         the teacher starts one
//   GET    /api/make/class-plays/:id                       the whole play
//   PATCH  /api/make/class-plays/:id {title?, locked?}     DELETE /api/make/class-plays/:id          (the teacher)
//   POST   /api/make/class-plays/:id/scenes {title, writers}                         (the teacher)
//   PATCH  /api/make/class-plays/:id/scenes/:sid {title?, writers?, position?}      DELETE ...      (the teacher)
//   GET    /api/make/class-plays/:id/scenes/:sid/history                             (the teacher)
//   POST   /api/make/class-plays/:id/scenes/:sid/comments {text}  DELETE /api/make/class-plays/:id/comments/:cid
//   POST   /api/make/class-plays/:id/scenes/:sid/claim     a pupil takes an open scene
//   PUT    /api/make/class-plays/:id/scenes/:sid/text {text, baseVersion}  {version, text, updatedBy, conflict}
//   POST   /api/make/class-plays/:id/scenes/:sid/here      a writer's page has it open: {version, text, here}
//   POST   /api/make/class-plays/:id/helper {message, history, chatId: null, sceneId}   the helper (server-sent events)
//
// Who asks: the Casperaki 64 login (the gateway's, or the MAKE bridge's app login) and its school when one is named.
// Errors are {error} with the status; nothing the children write is logged.

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import type { AssistantLlm, ChatMessage } from '../../assistant/llm.js';
import { runToolLoop } from '../../assistant/loop.js';
import { ToolError } from '../../assistant/tools.js';
import { c64Login } from '../../auth/c64Bridge.js';
import { gatewayLogin } from '../../auth/demoAuth.js';
import { classPlayPrompt } from './prompt.js';
import { PLAY_LIMITS, PlayError, type Asker, type ClassPlays } from './service.js';

const Title = z.string().trim().min(1, 'Give it a title.').max(PLAY_LIMITS.title);
const SceneTitle = z.string().trim().min(1, 'Give the scene a title.').max(PLAY_LIMITS.sceneTitle);
const Writers = z.array(z.string().min(1).max(80)).max(40);
const Create = z.object({ classId: z.string().min(1).max(80), title: Title, scenes: z.array(z.object({ title: SceneTitle, writers: Writers }).strict()).max(PLAY_LIMITS.scenes) }).strict();
const Update = z.object({ title: Title.optional(), locked: z.boolean().optional() }).strict();
const AddScene = z.object({ title: SceneTitle, writers: Writers }).strict();
const UpdateScene = z.object({ title: SceneTitle.optional(), writers: Writers.optional(), position: z.number().int().min(0).max(PLAY_LIMITS.scenes).optional() }).strict();
const Comment = z.object({ text: z.string().trim().min(1, 'Write the comment first.').max(PLAY_LIMITS.comment) }).strict();
const Save = z.object({ text: z.string().max(PLAY_LIMITS.sceneText, 'This scene is too long to save: split it into two scenes.'), baseVersion: z.number().int().min(0) }).strict();
const Help = z.object({
  message: z.string().min(1).max(2000),
  chatId: z.null().optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() }).strict()).max(400),
  sceneId: z.string().min(1).max(80).nullable(),
}).strict();
const MODEL_HISTORY = 40;
const NOT_SET = 'Set BRAIN_CLASS_PLAYS_DB and the MAKE bridge (BRAIN_C64_ACCOUNTS_URL, BRAIN_C64_BRIDGE_KEY, BRAIN_C64_CLIENT_IP, BRAIN_C64_URL) in brain.env.';

/** Who asks: the Casperaki 64 login (the gateway's, or the MAKE bridge's app login: auth/c64Bridge.ts) and the school
 *  named with it (X-Casperaki-School from the gateway, or the bridge's), or a 403 for any other sign-in. */
export function askerOf(req: Request): Asker {
  const login = c64Login(req);
  if (!login) throw new PlayError(403, 'Class plays are for pupils and teachers with a school account.');
  const header = req.headers['x-casperaki-school'];
  const school = typeof header === 'string' && header !== '' ? header : gatewayLogin(req) ? null : (req.c64?.schoolId ?? null);
  return { login, school };
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new PlayError(400, i ? `${i.message}${i.path.length ? ` (${i.path.join('.')})` : ''}` : 'The request could not be read.');
  }
  return r.data;
}

/** `plays`: undefined when the brain has no BRAIN_C64_ACCOUNTS_URL / BRAIN_CLASS_PLAYS_DB (the routes answer 503 naming
 *  them). `llmFor`: the helper's model for a request (the school's or household's, as MAKE's helper). */
export function createClassPlaysRouter(deps: { plays: ClassPlays | undefined; llmFor: (req: Request) => Promise<AssistantLlm | undefined> }): Router {
  const r = Router();
  const base = '/api/make/class-plays';

  const handle = (work: (req: Request, plays: ClassPlays) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (!deps.plays) return res.status(503).json({ error: 'Class plays are not set up on this server.', message: NOT_SET });
    try {
      const out = await work(req, deps.plays);
      return out === undefined ? res.status(204).end() : res.json(out);
    } catch (e) {
      if (e instanceof PlayError) return res.status(e.status).json({ error: e.message });
      console.error('[class-plays]', req.method, req.path, 'failed:', (e as Error).message);
      return res.status(502).json({ error: 'The class play could not be reached just now. Please try again.', message: (e as Error).message });
    }
  };

  r.get(base, handle((req, p) => p.list(askerOf(req))));
  r.post(base, handle((req, p) => p.create(askerOf(req), parse(Create, req.body))));
  r.get(`${base}/:id`, handle((req, p) => p.get(askerOf(req), req.params.id)));
  r.patch(`${base}/:id`, handle((req, p) => p.update(askerOf(req), req.params.id, parse(Update, req.body))));
  r.delete(`${base}/:id`, handle(async (req, p) => void (await p.remove(askerOf(req), req.params.id))));
  r.post(`${base}/:id/scenes`, handle((req, p) => p.addScene(askerOf(req), req.params.id, parse(AddScene, req.body))));
  r.patch(`${base}/:id/scenes/:sid`, handle((req, p) => p.updateScene(askerOf(req), req.params.id, req.params.sid, parse(UpdateScene, req.body))));
  r.delete(`${base}/:id/scenes/:sid`, handle((req, p) => p.removeScene(askerOf(req), req.params.id, req.params.sid)));
  r.get(`${base}/:id/scenes/:sid/history`, handle(async (req, p) => ({ changes: await p.history(askerOf(req), req.params.id, req.params.sid) })));
  r.post(`${base}/:id/scenes/:sid/comments`, handle((req, p) => p.comment(askerOf(req), req.params.id, req.params.sid, parse(Comment, req.body).text)));
  r.delete(`${base}/:id/comments/:cid`, handle((req, p) => p.removeComment(askerOf(req), req.params.id, req.params.cid)));
  r.post(`${base}/:id/scenes/:sid/claim`, handle((req, p) => p.claim(askerOf(req), req.params.id, req.params.sid)));
  r.put(`${base}/:id/scenes/:sid/text`, handle((req, p) => {
    const b = parse(Save, req.body);
    return p.save(askerOf(req), req.params.id, req.params.sid, b.text, b.baseVersion);
  }));
  r.post(`${base}/:id/scenes/:sid/here`, handle((req, p) => p.present(askerOf(req), req.params.id, req.params.sid)));

  r.post(`${base}/:id/helper`, async (req, res) => {
    if (!deps.plays) return res.status(503).json({ error: 'Class plays are not set up on this server.', message: NOT_SET });
    let messages: ChatMessage[];
    let llm: AssistantLlm | undefined;
    try {
      const b = parse(Help, req.body);
      const play = await deps.plays.forHelper(askerOf(req), req.params.id, b.sceneId);
      try {
        llm = await deps.llmFor(req);
      } catch (e) {
        return res.status(502).json({ error: 'The helper is not available right now.', code: 'helper_model_unavailable', message: (e as Error).message });
      }
      if (!llm) return res.status(503).json({ error: 'The helper is not available right now.', code: 'assistant_not_configured', message: 'The helper has no language model: set ASSISTANT_LLM_URL and ASSISTANT_LLM_MODEL in brain.env.' });
      messages = [
        { role: 'system', content: classPlayPrompt(play) },
        ...b.history.slice(-MODEL_HISTORY).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: b.message },
      ];
    } catch (e) {
      if (e instanceof PlayError) return res.status(e.status).json({ error: e.message });
      console.error('[class-plays] helper failed before answering:', (e as Error).message);
      return res.status(502).json({ error: 'The helper is not available right now.', message: (e as Error).message });
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const send = (event: Record<string, unknown>) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    try {
      const finished = await runToolLoop({ llm, messages, tools: [], send, signal: abort.signal, runTool: (name) => { throw new ToolError(`There is no tool "${name}".`); } });
      send(finished ? { type: 'done' } : { type: 'error', message: 'The helper did not answer. Please ask again.' });
      res.end();
    } catch (err) {
      if (abort.signal.aborted) return res.end();
      // Only the kind of error: its text could carry the children's words.
      console.error('[class-plays] the model call failed:', err instanceof Error ? err.name : typeof err);
      send({ type: 'error', message: 'The helper could not answer just now. Please try again.' });
      res.end();
    }
  });
  return r;
}
