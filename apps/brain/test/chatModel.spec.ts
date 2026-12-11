// The OpenAI-compatible chat model streams the answer and, apart from it, the model's reasoning (vLLM's DeepSeek sends
// it as delta.reasoning; owner 2026-12-11: the Lyrics window shows it so the writer does not look frozen).

import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpenAiChatModel } from '../src/llm/chatModel.js';

function sse(events: readonly unknown[]): Response {
  const body = [...events.map((e) => `data: ${JSON.stringify(e)}\n\n`), 'data: [DONE]\n\n'].join('');
  return new Response(new TextEncoder().encode(body), { status: 200 });
}

describe('the chat model', () => {
  afterEach(() => vi.restoreAllMocks());

  it('streams the reasoning apart from the answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      sse([
        { choices: [{ delta: { role: 'assistant', content: '' } }] },
        { choices: [{ delta: { reasoning: 'We need' } }] },
        { choices: [{ delta: { reasoning: ' a fruit.' } }] },
        { choices: [{ delta: { content: '{"fruit":' } }] },
        { choices: [{ delta: { content: '"pear"}' } }] },
      ]),
    );
    const model = new OpenAiChatModel({ baseUrl: 'http://model', model: 'm' });
    const texts: string[] = [];
    const thoughts: string[] = [];
    const out = await model.stream([{ role: 'user', content: 'a fruit' }], { thinking: true }, (t) => texts.push(t), (r) => thoughts.push(r));
    expect(out).toBe('{"fruit":"pear"}');
    expect(thoughts).toEqual(['We need', 'We need a fruit.']);
    expect(texts).toEqual(['{"fruit":', '{"fruit":"pear"}']);
  });
});
