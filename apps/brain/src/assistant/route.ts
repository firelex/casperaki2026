// POST /api/assistant/chat — the song assistant beside the Song tab.
//
// Body (the @teamsuzie/ui ChatThread request plus the open song):
//   { message, chatId (unused), history: [{role, content}], songId, song, title, pro, mix?, levels?, parts? }
// Answer: server-sent events, one `data: <json>` per event, of the ChatThread kinds
//   chunk {text} | tool_call {id,name,args} | tool_result {id,name,result} |
//   tool_error {id,name,error} | done | error {message}
// Tools run on a working copy of the song; an edit's result carries the whole
// new song, which the page applies as one undoable edit.

import { MixOverridesSchema, parseSong, type Song } from '@casperaki/song-schema';
import { Router, type Request } from 'express';
import { z } from 'zod';

import type { SongsStore } from '../store.js';
import type { AssistantLlm, ChatMessage } from './llm.js';
import { LevelsSchema, PartsSchema } from './explain.js';
import { songSummary } from './summary.js';
import { MixSnapshotSchema } from './mixTools.js';
import { MAX_ROUNDS, runToolLoop } from './loop.js';
import { runTool, toolSpecs, type ToolContext } from './tools.js';
import { savedSongsOf } from '../edits/bring-in.js';
import type { JobsContext } from './jobTools.js';
import type { LoudnessChecks } from '../render/loudnessCheck.js';
import { checkKey } from '../routes/loudness.js';
import type { BackgroundTasks } from '../tasks/tasks.js';

const Body = z.object({
  message: z.string().min(1).max(4000),
  chatId: z.unknown().optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).max(60).default([]),
  /** The editor's Pro-mode mix as it is now (the loudness check renders with it). */
  mixOverrides: MixOverridesSchema.optional(),
  songId: z.string().min(1),
  song: z.unknown(),
  title: z.string().default(''),
  /** Pro mode is on: the mix can be changed. */
  pro: z.boolean(),
  /** What the page read of the song so far: its mix, measured levels and the notes the engine plays. */
  mix: MixSnapshotSchema.optional(),
  levels: LevelsSchema.optional(),
  parts: PartsSchema.optional(),
  /** Why the page could not read the mix and notes, or the levels. */
  problems: z.object({ mix: z.string().optional(), levels: z.string().optional() }).default({}),
});

function systemPrompt(song: Song, title: string, pro: boolean): string {
  return [
    'You are the assistant inside Casperaki, an app for learning how songs are written and produced. The user has one song open in the song editor. You do two things: you explain this song (how it is composed, how it is mixed, and why), and you change or play it when asked.',
    '',
    'Answering questions:',
    '- A question is never a request to change the song. Answer it; you may offer one change at the end, but only one that your tools can make.',
    '- Look before you answer. Use the explain_ and get_ tools to see what this song really does, and read_guide for the principle behind it. Then connect the two: what happens here, why it works, and what to listen for or try. Do not announce that you are going to look, and never mention your tools or the guide: the user cannot see them.',
    '- The user may name an effect plugin (Thunder, Huge, Logical4, Simple Side …): get_mix lists the plugins on every bus, get_bus explains them.',
    '- Speak to a learner: plain words, and explain a technical term the first time you use it. Teach principles, not statistics. Give numbers only where they help (a bar, a note, a level in dB).',
    '- Be as short as the question allows: usually under 150 words, as one to three short paragraphs or a short list. Give more when the user asks for detail. No tables.',
    '- Level advice: look at get_levels and get_mix first. Suggest a direction and a small step in dB for a named track, and what to listen for. There is no single correct level, so do not claim one.',
    '- Be honest about reasons. The tools and the guide say what Casperaki does and why; many single choices were drawn by chance among options that fit. Never invent an intention, and never defend a weakness: if a part can hardly be heard, or clashes, say that it may be worth fixing. If you cannot find something out, say so.',
    '',
    'Changing the song:',
    '- You change the song only through the tools you are given. Each tool does exactly one thing the user could also do by hand in the editor. Every change you make can be undone by the user.',
    '- Do what the user asks with as few tool calls as needed, then answer in one or two short, friendly sentences saying what you did. Do not list ids.',
    '- Use the exact section and track names shown below. Section names are like verse1, chorus1, bridge1.',
    '- To change a sound, first find one with search_sounds and use the id it gives you. For a track, search with useAs set to the track kind; for a drum part, search with the family of that part (see get_drum_kit). Prefer sounds in the song\'s style. Never make up an id.',
    '- If a tool refuses, read why, fix the arguments and try again, or tell the user plainly what is not possible.',
    '- If a request for a change is unclear, ask one short question instead of guessing.',
    '- You cannot make the music video here, and you cannot change notes of the melody or the words of the lyrics by hand (the user right-clicks the Vocal track for that); say so if asked. Chords cannot be edited anywhere in Casperaki. Never describe a menu, button or window you have not read about here or in read_guide.',
    '',
    'Checking a change: check_loudness renders the song as exported (about 20 seconds, plus 20 for each group) and measures every section; it compares with the last check of this song. Use it before you claim that something got louder or quieter, and when the user asks whether a change worked or made a difference. A mix change you make in this reply is heard only in the next message\'s check. If the check says the audio is exactly the same, say plainly that the change made no audible difference.',
    '',
    'Jobs (Sing, Write lyrics, Write rap lyrics, AI tracks, ad-libs, Rap, vocal effects, cleaning or writing out the notes of an uploaded track):',
    '- Start a job only when the user clearly asks for it: jobs take minutes of computing and can replace what is there (Sing replaces the takes of the sections it sings). If the user only wonders about it, explain and offer it instead.',
    '- A job runs in the background. Its result goes into the song by itself when playback stops, and the Tasks menu shows how it is going. Tell the user that in one sentence. Never describe a result before it has arrived; when asked how it is going, use list_jobs.',
    '- Sing needs a singer: use the one the user names (list_singers gives the ids); if they named none, ask which, giving a few names.',
    '- Transcribing a recording of the user singing needs their audio: they use Transcribe melody on the Vocal track themselves.',
    pro
      ? '- Pro mode is on: you can change the mix (set_track_mix, set_bus_setting, reset_mix). Levels, sends and buses are set per instrument type, so tracks of the same type change together; say so when it happens. Read the mix before changing it.'
      : '- Pro mode is off: you can read the mix and give advice on it, but not change it. To change it, the user turns on Pro (at the right of the bar above the mixer).',
    '',
    'The song as it is right now:',
    songSummary(song, title),
  ].join('\n');
}

/** The job tools' brain side (jobTools.ts): the task manager and the owner's singers. */
export interface AssistantJobsDeps {
  readonly tasks: Pick<BackgroundTasks, 'check' | 'cancel' | 'adlibRange'>;
  readonly singers: (ownerId: string) => ReturnType<JobsContext['singers']>;
}

export function createAssistantRouter(deps: { store: SongsStore; ownerOf: (req: Request) => string; llm: AssistantLlm | undefined; jobs?: AssistantJobsDeps; loudness?: LoudnessChecks | undefined }): Router {
  const router = Router();
  const toolsFor = { pro: toolSpecs(true), plain: toolSpecs(false) };

  router.post('/api/assistant/chat', async (req, res) => {
    if (!deps.llm) {
      return res.status(503).json({ error: 'assistant_not_configured', message: 'The song assistant has no language model: set ASSISTANT_LLM_URL and ASSISTANT_LLM_MODEL in brain.env.' });
    }
    const body = Body.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    if (!deps.store.getProject(deps.ownerOf(req), body.data.songId)) return res.status(404).json({ error: 'not_found', id: body.data.songId });
    let song: Song;
    try {
      song = parseSong(body.data.song);
    } catch (err) {
      return res.status(400).json({ error: 'invalid_song', message: err instanceof Error ? err.message : String(err) });
    }

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const send = (event: Record<string, unknown>) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    const abort = new AbortController();
    res.on('close', () => abort.abort());

    const { title, pro, mix, levels, parts, problems } = body.data;
    const owner = deps.ownerOf(req);
    const jobsDeps = deps.jobs;
    const jobs: JobsContext | undefined = jobsDeps
      ? { ownerId: owner, songId: body.data.songId, tasks: jobsDeps.tasks, store: deps.store, singers: () => jobsDeps.singers(owner), now: () => new Date() }
      : undefined;
    const checks = deps.loudness;
    const project = deps.store.getProject(owner, body.data.songId)!;
    const mixOverrides = body.data.mixOverrides;
    const loudness = checks ? { run: (s: Song, groups: Parameters<LoudnessChecks['check']>[3]) => checks.check(checkKey(owner, project.createdAt), s, mixOverrides, groups) } : undefined;
    const ctx: ToolContext = { song, title, pro, mix, levels, parts, problems, jobs, loudness, songs: savedSongsOf(deps.store, owner) };
    const tools = pro ? toolsFor.pro : toolsFor.plain;
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt(ctx.song, ctx.title, pro) },
      ...body.data.history.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: body.data.message },
    ];
    try {
      const finished = await runToolLoop({
        llm: deps.llm,
        messages,
        tools,
        send,
        signal: abort.signal,
        runTool: (name, args) => runTool(name, args, ctx),
        refreshSystem: () => systemPrompt(ctx.song, ctx.title, pro),
      });
      if (finished) {
        send({ type: 'done' });
        return res.end();
      }
      send({ type: 'error', message: `The assistant stopped after ${MAX_ROUNDS} rounds of tool calls without finishing. The edits made so far are kept.` });
      res.end();
    } catch (err) {
      if (abort.signal.aborted) return res.end();
      console.error('[assistant]', err);
      send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
      res.end();
    }
  });
  return router;
}

