// The ad-lib lines the Ad-libs dialog suggests (docs/superpowers/specs/2026-12-13-soulx-adlibs-design.md): asked of
// the language model from the chorus's lyrics; a line with a word the singer does not know is sent back once.

import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';

import { applyLyricsFirst, orchestrate, sungSections } from '@casperaki/arrangement';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { openSongsStore } from '../src/store.js';
import { suggestAdlibLines } from '../src/sing/adlibLines.js';

const song0 = applyLyricsFirst(orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' }), {
  verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
  preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
  chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
  bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
});

const song = song0;
const sections = sungSections(song).map((x) => x.name);
const chorus = sections.find((n) => n.startsWith('chorus'))!;
const verse = sections.find((n) => n.startsWith('verse'))!;

/** A stand-in language model answering in turn; the messages it was sent. */
function model(answers: string[]): ChatModel & { asked: (readonly ChatMessage[])[] } {
  const asked: (readonly ChatMessage[])[] = [];
  return {
    asked,
    complete: async (messages) => {
      asked.push([...messages]);
      const a = answers.shift();
      if (a === undefined) throw new Error('asked more often than expected');
      return a;
    },
  };
}

describe('suggestAdlibLines', () => {
  it('asks once and returns the lines', async () => {
    const m = model([JSON.stringify({ lines: ['oh yeah', 'take me higher', 'hey', 'come on', 'all night'] })]);
    expect(await suggestAdlibLines(m, song, [chorus])).toEqual(['oh yeah', 'take me higher', 'hey', 'come on', 'all night']);
    expect(m.asked).toHaveLength(1);
    const prompt = m.asked[0]!.map((x) => x.content).join('\n');
    expect(prompt).toMatch(/take me home tonight/iu);
    expect(prompt).toMatch(/1 to 4 words/u);
  });

  it('a line with an unknown word is sent back once, then refused', async () => {
    const m = model([JSON.stringify({ lines: ['oh yeah', 'skrrrtzz', 'hey', 'come on', 'all night'] }), JSON.stringify({ lines: ['oh yeah', 'hey'] })]);
    expect(await suggestAdlibLines(m, song, [chorus])).toEqual(['oh yeah', 'hey']);
    expect(m.asked[1]!.at(-1)!.content).toContain('skrrrtzz');
    const twice = model([JSON.stringify({ lines: ['skrrrtzz'] }), JSON.stringify({ lines: ['skrrrtzz'] })]);
    await expect(suggestAdlibLines(twice, song, [chorus])).rejects.toThrow(/skrrrtzz/u);
  });

  it('a line of more than 4 words is sent back too', async () => {
    const m = model([JSON.stringify({ lines: ['oh yeah', 'take me home to the light tonight'] }), JSON.stringify({ lines: ['oh yeah', 'take me home'] })]);
    expect(await suggestAdlibLines(m, song, [chorus])).toEqual(['oh yeah', 'take me home']);
  });
});

describe('the lines take after what the lead sings where they go', () => {
  // owner 2026-12-13: "the lyrics should take inspiration from what's being sung in the relevant segment"
  it("the model is shown the words the lead sings in the chosen sections, not the chorus's", async () => {
    const m = model([JSON.stringify({ lines: ['oh yeah'] })]);
    await suggestAdlibLines(m, song, [verse]);
    const prompt = m.asked[0]!.map((x) => x.content).join('\n');
    expect(prompt).toMatch(/saw your phone light up again/iu);
    expect(prompt).not.toMatch(/take me home tonight/iu);
  });
});

describe('POST /api/adlibs/suggest', () => {
  const serve = async (chat: ChatModel) => {
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }), lyricModel: chat });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/adlibs/suggest`, stop: () => new Promise<void>((r) => server.close(() => r())) };
  };
  const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('answers the lines; a song without lyrics is refused', async () => {
    const s = await serve(model([JSON.stringify({ lines: ['oh yeah', 'hey'] })]));
    try {
      const r = await post(s.url, { song, sections: [chorus] });
      expect((await post(s.url, { song })).status).toBe(400);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ lines: ['oh yeah', 'hey'] });
      const none = await post(s.url, { song: orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'b' }), sections: ['chorus1'] });
      expect(none.status).toBe(400);
    } finally {
      await s.stop();
    }
  });
});

describe("the ad-lib singer's range", () => {
  it("is measured on the singer's voice reference: its median sung pitch, 3 semitones under to 12 over (ad-libs sit high)", async () => {
    const { adlibRangeOf } = await import('../src/sing/adlibLines.js');
    const meta = new URL('../../models/services/vocals/voices/yue2_female_dry2.json', import.meta.url).pathname;
    expect(adlibRangeOf(meta)).toEqual({ low: 61, high: 76 });
  });
});
