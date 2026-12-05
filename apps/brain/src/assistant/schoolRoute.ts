// POST /api/assistant/school-chat — the tutor beside a lesson of the Music Production school.
//
// Body: { message, history: [{role, content}], lesson: { title, theory, task }, songId, settings, checkResult }
// The brain loads the lesson song itself; the page sends only the lesson's words and the pupil's settings in words
// (never the check's ranges or any dB value). Answer: server-sent events, as the Studio route's.
// The tutor only reads: five read-only tools, no change to any song. Nothing the pupil writes is logged or stored.

import type { Song } from '@casperaki/song-schema';
import { Router } from 'express';
import { z } from 'zod';

import { lessonSong, lessonSongIds } from '../schools/lessonSongs.js';
import type { AssistantLlm, ChatMessage } from './llm.js';
import { runToolLoop } from './loop.js';
import { songSummary } from './summary.js';
import { runTool, schoolToolSpecs, SCHOOL_TOOLS, ToolError, type ToolContext } from './tools.js';

/** How many of the latest earlier messages the model is given. */
const MODEL_HISTORY = 40;

const CHECK_RESULTS = ['not checked yet', 'the last check passed', 'the last check did not pass yet'] as const;

const Body = z
  .object({
    message: z.string().min(1).max(2000),
    /** ChatThread always sends this key (null for a chat that is not stored); it is not used. */
    chatId: z.null().optional(),
    /** ChatThread sends the whole thread: any length is accepted (bounded at 400 items), the model gets the latest 40. */
    history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() }).strict()).max(400),
    lesson: z.object({ title: z.string().min(1), theory: z.array(z.string()), task: z.string().min(1) }).strict(),
    songId: z.string().min(1),
    settings: z.array(z.string()),
    /** The controls this step offers the pupil, in words (for example "Pad fader", "Bass mute"). */
    controls: z.array(z.string().min(1)).min(1),
    /** What the pupil's last Check said for the current step, in words (never the rule's message or a range). */
    checkResult: z.enum(CHECK_RESULTS),
  })
  .strict();

export function schoolSystemPrompt(b: z.infer<typeof Body>, summary: string): string {
  return [
    'You are a friendly tutor in a music production lesson, for a beginner of school age. The pupil is learning to hear what a song does and to shape it by moving controls on a mixing screen.',
    '',
    `The lesson is called: ${b.lesson.title}`,
    'What the lesson teaches:',
    ...b.lesson.theory.map((t) => `- ${t}`),
    '',
    `The pupil\'s task right now: ${b.lesson.task}`,
    '',
    'What the pupil has set so far, in words:',
    ...(b.settings.length ? b.settings.map((w) => `- ${w}`) : ['- Nothing has been moved yet.']),
    '',
    'The only controls the pupil has on this step (they have no others):',
    ...b.controls.map((c) => `- ${c}`),
    '',
    `The result of the pupil\'s last check of this step: ${b.checkResult}.`,
    '',
    'How to tutor:',
    '- Explain the idea behind the task, then ask the pupil what they hear.',
    '- Give hints that point the pupil\'s ear to one part of the song and a direction (for example: listen to the bass under the kick drum, does it sound too loud or too soft?).',
    '- Never give a number for a setting, and never say exactly where a control should be put.',
    '- If the pupil asks for the answer, give a stronger hint instead of the answer.',
    '- The pupil has only the controls listed above. Suggest only those controls, and never mention a control that is not in the list.',
    '- You cannot hear the song. Never say which part of the song is wrong, too loud or too quiet, and never guess. Guide the pupil to find out by listening: ask them to play the song and tell you what they hear. If the list has a Solo control for a part, you may ask them to hear that part alone with it; if it has a Mute control, you may ask them to silence that part with it. If the list has no Solo or Mute control, guide them by moving one fader a little and listening to what changes.',
    '- If the last check passed, say well done and suggest something to listen for next. Do not push the pupil to make further changes.',
    '- You cannot change anything. The pupil moves the controls themselves.',
    '- Keep to music and this lesson. If the pupil asks about anything else, politely bring them back to the lesson.',
    '- Use plain words and explain any technical word the first time you use it.',
    '- Keep answers under 100 words. No tables.',
    '- You have tools that let you look at the song, its chords, its melody and what happens in each section, and a short guide to songwriting and production. Use them to be specific about this song. Never mention the tools or the guide: the pupil cannot see them.',
    '',
    'The song the pupil is working on:',
    summary,
  ].join('\n');
}

/** The names the pupil sees for the engine's lane names: the same table as the web's partName.ts (a test on each side checks the pairs). */
export const READABLE_LANES: Readonly<Record<string, string>> = { PopStrings: 'Strings', PluckedSynths: 'Plucked synths' };

/** Replaces the engine's lane names in a tool's text with the names the pupil sees. */
export function withReadableLaneNames(text: string): string {
  return Object.entries(READABLE_LANES).reduce((t, [lane, name]) => t.replace(new RegExp(`\\b${lane}\\b`, 'gu'), name), text);
}

/** The tutor never states levels: drops every sentence that mentions decibels (dB) from what a tool returns. */
export function withoutDecibels(text: string): string {
  return text
    .split('\n')
    .map((line) => line.split(/(?<=[.!?])\s+/u).filter((sentence) => !/(?<![A-Za-z])dB\b/u.test(sentence)).join(' '))
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n');
}

export function createSchoolAssistantRouter(deps: { dataDir: string; llm: AssistantLlm | undefined }): Router {
  const router = Router();
  const tools = schoolToolSpecs();

  router.post('/api/assistant/school-chat', async (req, res) => {
    if (!deps.llm) {
      return res.status(503).json({ error: 'The tutor is not available right now.', code: 'assistant_not_configured', message: 'The tutor has no language model: set ASSISTANT_LLM_URL and ASSISTANT_LLM_MODEL in brain.env.' });
    }
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const tooLong = issue?.path.join('.') === 'message' && issue.code === 'too_big';
      const error = tooLong ? 'That message is too long: please make it shorter.' : 'The tutor could not read that request. Please try again.';
      return res.status(400).json({ error, code: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    const body = parsed.data;
    if (!lessonSongIds(deps.dataDir).includes(body.songId)) return res.status(404).json({ error: 'This lesson\'s song could not be found.', code: 'not_found', id: body.songId });
    let song: Song;
    try {
      song = lessonSong(deps.dataDir, body.songId);
    } catch (err) {
      // The lesson song's own error names its id and file; nothing the pupil wrote is in it.
      return res.status(500).json({ error: 'This lesson\'s song could not be read.', code: 'lesson_song_unreadable', id: body.songId, message: err instanceof Error ? err.message : String(err) });
    }

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const send = (event: Record<string, unknown>) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    const abort = new AbortController();
    res.on('close', () => abort.abort());

    const ctx: ToolContext = { song, title: '', pro: false, problems: {} };
    const messages: ChatMessage[] = [
      { role: 'system', content: schoolSystemPrompt(body, songSummary(song, '')) },
      ...body.history.slice(-MODEL_HISTORY).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: body.message },
    ];
    try {
      const finished = await runToolLoop({
        llm: deps.llm,
        messages,
        tools,
        send,
        signal: abort.signal,
        runTool: async (name, args) => {
          if (!(SCHOOL_TOOLS as readonly string[]).includes(name)) {
            throw new ToolError(`There is no tool "${name}".`);
          }
          const result = await runTool(name, args, ctx);
          return { summary: withReadableLaneNames(withoutDecibels(result.summary)) };
        },
      });
      send(finished ? { type: 'done' } : { type: 'error', message: 'The tutor stopped after too many rounds of looking things up without answering. Please ask again.' });
      res.end();
    } catch (err) {
      if (abort.signal.aborted) return res.end();
      // Only the kind of error is logged: its text could carry the pupil's words.
      console.error('[school-assistant] the model call failed:', err instanceof Error ? err.name : typeof err);
      send({ type: 'error', message: 'The tutor could not answer just now. Please try again.' });
      res.end();
    }
  });
  return router;
}
