// MAKE's helper route with a scripted fake model: validation, the prompt it is given (the child's work inside, the
// rule never to write it for them), and that nothing the child writes is logged.

import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AssistantLlm, ChatMessage, ModelTurn } from '../src/assistant/llm.js';
import { makeSystemPrompt } from '../src/assistant/makeRoute.js';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore } from '../src/store.js';

class FakeLlm implements AssistantLlm {
  seen: { messages: ChatMessage[]; tools: readonly unknown[] }[] = [];
  constructor(private readonly answer: string) {}
  async turn(messages: readonly ChatMessage[], tools: readonly unknown[], onText: (t: string) => void): Promise<ModelTurn> {
    this.seen.push({ messages: [...messages], tools });
    onText(this.answer);
    return { content: this.answer, toolCalls: [] };
  }
}
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
  vi.restoreAllMocks();
});

async function boot(llm: AssistantLlm | undefined): Promise<string> {
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store, ...(llm ? { assistantLlm: llm } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/assistant/make-chat`;
}

const STORY = { title: 'The Lighthouse Cat', text: 'zebra-umbrella-story: Milo the cat lived at the top of the lighthouse.' };

describe('MAKE’s helper', () => {
  it('answers with the child’s story in its prompt, no tools, and logs none of the child’s words', async () => {
    const llm = new FakeLlm('What does Milo want most?');
    const url = await boot(llm);
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
    const res = await post(url, { message: 'zebra-umbrella-question: what next?', chatId: null, history: [], part: 'stories', work: STORY });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('What does Milo want most?');
    expect(body).toContain('"type":"done"');
    const [{ messages, tools }] = llm.seen;
    expect(tools).toEqual([]);
    expect(messages[0].content).toContain('Milo the cat lived at the top of the lighthouse.');
    expect(messages[0].content).toContain('Never write the child’s text for them');
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'zebra-umbrella-question: what next?' });
    for (const spy of logs) for (const args of spy.mock.calls) expect(JSON.stringify(args)).not.toContain('zebra-umbrella');
  });

  it('turns away a part it does not know, and says so when it has no model', async () => {
    const url = await boot(new FakeLlm('hi'));
    expect((await post(url, { message: 'hi', history: [], part: 'paintings', work: null })).status).toBe(400);
    await stop?.();
    stop = undefined;
    const none = await boot(undefined);
    const res = await post(none, { message: 'hi', history: [], part: 'studio', work: null });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('assistant_not_configured');
  });

  it('on the Studio tab helps with the song the child picked, and makes nothing itself', () => {
    const prompt = makeSystemPrompt({ message: 'hi', history: [], part: 'studio', work: { title: 'Rainy Monday', text: '' } });
    expect(prompt).toContain('The song the child has selected is called: Rainy Monday');
    expect(prompt).toContain('The child makes the song themselves.');
    expect(makeSystemPrompt({ message: 'hi', history: [], part: 'poems', work: null })).toContain('The child has nothing open yet.');
  });
});
