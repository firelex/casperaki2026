// The Lyrics window's routes (owner 2026-12-05: the words streamed in as they are written, editable by hand or by a
// chat beside them):
//   POST /api/lyrics/parts  { song }  →  { parts: [{ part, type, label, section, lines }] }  (lyricParts)
//   POST /api/lyrics/chat   the @teamsuzie/ui ChatThread request { message, history, songId, song, title } →
//     server-sent events: chunk {text} (the writer's reply), tool_call / tool_result {name: 'change_lyrics', result:
//     {song, changes}} when it changed words (the page applies the song as one undoable edit), done | error {message}.

import { randomUUID } from 'node:crypto';

import { parseSong, type Song } from '@casperaki/song-schema';
import { Router, type Request } from 'express';
import { z } from 'zod';

import type { ChatModel } from '../llm/chatModel.js';
import { lyricParts, lyricsChatTurn } from '../lyrics/lyricsView.js';
import type { SongsStore } from '../store.js';

const PartsBody = z.object({ song: z.unknown() });
const ChatBody = z.object({
  message: z.string().min(1).max(4000),
  chatId: z.unknown().optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).max(60).default([]),
  songId: z.string().min(1),
  song: z.unknown(),
  title: z.string().min(1),
});

export function createLyricsRouter(deps: { store: SongsStore; ownerOf: (req: Request) => string; model: ChatModel | undefined }): Router {
  const router = Router();
  const songOf = (raw: unknown): Song | string => {
    try {
      return parseSong(raw);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  router.post('/api/lyrics/parts', (req, res) => {
    const body = PartsBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_body', message: body.error.issues[0]?.message ?? 'invalid body' });
    const song = songOf(body.data.song);
    if (typeof song === 'string') return res.status(400).json({ error: 'invalid_song', message: song });
    try {
      return res.json({ parts: lyricParts(song) });
    } catch (err) {
      return res.status(422).json({ error: 'no_lyrics', message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/api/lyrics/chat', async (req, res) => {
    if (!deps.model) return res.status(503).json({ error: 'lyrics_not_configured', message: 'The lyric writer has no language model: set ASSISTANT_LLM_URL in brain.env.' });
    const body = ChatBody.safeParse(req.body);
    if (!body.success) {
      const issue = body.error.issues[0];
      return res.status(400).json({ error: 'invalid_body', message: issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid body' });
    }
    if (!deps.store.getProject(deps.ownerOf(req), body.data.songId)) return res.status(404).json({ error: 'not_found', id: body.data.songId });
    const song = songOf(body.data.song);
    if (typeof song === 'string') return res.status(400).json({ error: 'invalid_song', message: song });

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const send = (event: Record<string, unknown>) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    try {
      const turn = await lyricsChatTurn(deps.model, song, body.data.title, body.data.history, body.data.message);
      if (turn.song) {
        const args = { parts: Object.keys(turn.changes) };
        // An id of its own each turn: the chat applies a tool result once per id, so a fixed id applied only the
        // first change of a conversation (owner 2026-12-13: the second change said ok but was not in the lyrics).
        const id = `lyrics-${randomUUID()}`;
        send({ type: 'tool_call', id, name: 'change_lyrics', args });
        send({ type: 'tool_result', id, name: 'change_lyrics', result: { song: turn.song, changes: turn.changes } });
      }
      send({ type: 'chunk', text: turn.reply });
      send({ type: 'done' });
    } catch (err) {
      console.error('[lyrics chat]', err);
      send({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    res.end();
  });
  return router;
}
