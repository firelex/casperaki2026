// The Lyrics window (owner 2026-12-05): the song's words by part, and the lyrics chat that changes them, checked as
// the writer's words are, then put into the song.
import { applyLyricsFirst, orchestrate, sungSections } from '@casperaki/arrangement';
import { describe, expect, it } from 'vitest';

import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { CHAT_ROUNDS, lyricParts, lyricsChatTurn } from '../src/lyrics/lyricsView.js';
import { createLyricsRouter } from '../src/routes/lyrics.js';
import express from 'express';
import type { AddressInfo } from 'node:net';

const LYRICS = {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
};
const song = applyLyricsFirst(orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' }), LYRICS);

function scripted(answers: readonly string[]): ChatModel & { calls: (readonly ChatMessage[])[] } {
  const calls: (readonly ChatMessage[])[] = [];
  return {
    calls,
    async complete(messages) {
      calls.push(messages);
      const a = answers[calls.length - 1];
      if (a === undefined) throw new Error('no scripted answer');
      return a;
    },
  };
}

describe('lyricParts', () => {
  it('lists the parts in song order with their words: every verse, every other sung type once', () => {
    const parts = lyricParts(song);
    expect(parts.filter((p) => p.type === 'verse').map((p) => p.label)).toEqual(parts.filter((p) => p.type === 'verse').map((_, i) => `Verse ${i + 1}`));
    const chorus = parts.find((p) => p.part === 'chorus')!;
    expect(chorus.label).toBe('Chorus');
    expect(chorus.lines.map((l) => l.toLowerCase())).toEqual(LYRICS.chorus.map((l) => l.toLowerCase()));
  });
});

describe('lyricsChatTurn', () => {
  const chorusLines = ['We gotta feel it', 'Take me home tonight', 'Maybe I was wrong', 'Hold me till the light'];

  it('a question changes nothing', async () => {
    const turn = await lyricsChatTurn(scripted([JSON.stringify({ reply: 'It is about a phone call.', sections: [] })]), song, 'Home Tonight', [], 'What is verse 1 about?');
    expect(turn).toEqual({ reply: 'It is about a phone call.', changes: {} });
  });

  it('a change is put into every chorus, and the reply comes back', async () => {
    const model = scripted([JSON.stringify({ reply: 'Done: "we" instead of "you".', sections: [{ name: 'Chorus', lines: chorusLines }] })]);
    const turn = await lyricsChatTurn(model, song, 'Home Tonight', [], 'Start the chorus with we');
    expect(turn.changes).toEqual({ Chorus: chorusLines });
    for (const s of sungSections(turn.song!).filter((x) => x.type === 'chorus')) expect(s.words[0]!.toLowerCase()).toBe('we gotta feel it');
    expect(model.calls[0]![0]!.content).toContain('Take me home tonight');
  });

  it('a line the checks refuse goes back, naming it; the repair is used', async () => {
    const bad = [...chorusLines.slice(0, 3), 'Hold me till the end'];
    const model = scripted([JSON.stringify({ reply: 'r', sections: [{ name: 'Chorus', lines: bad }] }), JSON.stringify({ reply: 'Fixed.', sections: [{ name: 'Chorus', lines: chorusLines }] })]);
    const turn = await lyricsChatTurn(model, song, 'Home Tonight', [], 'change it');
    expect(turn.reply).toBe('Fixed.');
    expect(model.calls[1]!.at(-1)!.content).toMatch(/Chorus, line 4/u);
  });

  it('an unknown part is sent back; still wrong after the last answer is an error', async () => {
    const wrong = JSON.stringify({ reply: 'r', sections: [{ name: 'Outro', lines: ['x'] }] });
    const model = scripted(Array.from({ length: CHAT_ROUNDS }, () => wrong));
    await expect(lyricsChatTurn(model, song, 'Home Tonight', [], 'change it')).rejects.toThrow(/no part named "Outro"/u);
    expect(model.calls).toHaveLength(CHAT_ROUNDS);
  });
});

// Owner 2026-12-13: the second change of a lyrics chat said ok but was not in the lyrics: the chat applies a tool
// result once per id, and every turn had the id "lyrics".
describe('POST /api/lyrics/chat', () => {
  it('gives every change its own tool id, so each one goes in', async () => {
    const lines = ['We gotta feel it', 'Take me home tonight', 'Maybe I was wrong', 'Hold me till the light'];
    const model = scripted([0, 1].map((i) => JSON.stringify({ reply: `change ${i}`, sections: [{ name: 'Chorus', lines: [lines[0]!.replace('We', i === 0 ? 'We' : 'They'), ...lines.slice(1)] }] })));
    const app = express();
    app.use(express.json({ limit: '16mb' }));
    app.use(createLyricsRouter({ store: { getProject: () => ({}) } as never, ownerOf: () => 'me', model }));
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lyrics/chat`;
      const ids: string[] = [];
      for (const message of ['Start the chorus with we', 'Now with they']) {
        const text = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, songId: 's', song, title: 'Home Tonight' }) })).text();
        const events = text.split('\n\n').filter(Boolean).map((e) => JSON.parse(e.replace(/^data: /u, '')) as { type: string; id?: string });
        const call = events.find((e) => e.type === 'tool_call')!;
        expect(events.find((e) => e.type === 'tool_result')!.id).toBe(call.id);
        ids.push(call.id!);
      }
      expect(new Set(ids).size).toBe(2);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

