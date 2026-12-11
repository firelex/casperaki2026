// A chat language model that answers with JSON text (the self-hosted DeepSeek in production), used to write the
// artwork briefs.

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

/** A chat model that answers with text; `thinking`: let it reason before it answers. */
export interface ChatModel {
  complete(messages: readonly ChatMessage[], options: { readonly thinking: boolean }): Promise<string>;
  /** The same answer, with `onText` called with the text so far as it arrives (the Lyrics window watches the words
   *  being written: owner 2026-12-05). */
  stream?(messages: readonly ChatMessage[], options: { readonly thinking: boolean }, onText: (soFar: string) => void, onReasoning?: (soFar: string) => void): Promise<string>;
}

export interface ChatEndpoint {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string;
}

const TIMEOUT_MS = 300_000;

/** Any OpenAI-compatible chat endpoint (vLLM's DeepSeek in production), JSON answers. */
export class OpenAiChatModel implements ChatModel {
  constructor(private readonly ep: ChatEndpoint) {}

  async complete(messages: readonly ChatMessage[], options: { readonly thinking: boolean }): Promise<string> {
    const res = await this.request(messages, options, false);
    const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    const text = body.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new Error('the language model answered without any text');
    return text;
  }

  async stream(messages: readonly ChatMessage[], options: { readonly thinking: boolean }, onText: (soFar: string) => void, onReasoning?: (soFar: string) => void): Promise<string> {
    const res = await this.request(messages, options, true);
    if (!res.body) throw new Error('the language model answered without a body to stream');
    const decoder = new TextDecoder();
    let pending = '';
    let text = '';
    let reasoning = '';
    let done = false;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          done = true;
          continue;
        }
        const event = JSON.parse(data) as { choices?: { delta?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null } }[] };
        const delta = event.choices?.[0]?.delta;
        // The reasoning, streamed apart from the answer (vLLM names it "reasoning", other servers "reasoning_content").
        const thought = delta?.reasoning ?? delta?.reasoning_content;
        if (typeof thought === 'string' && thought.length > 0) {
          reasoning += thought;
          onReasoning?.(reasoning);
        }
        const piece = delta?.content;
        if (typeof piece === 'string' && piece.length > 0) {
          text += piece;
          onText(text);
        }
      }
    }
    if (!done) throw new Error('the language model stopped streaming before it finished its answer');
    if (text.length === 0) throw new Error('the language model answered without any text');
    return text;
  }

  private async request(messages: readonly ChatMessage[], options: { readonly thinking: boolean }, stream: boolean): Promise<Response> {
    const url = `${this.ep.baseUrl.replace(/\/+$/u, '')}/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(this.ep.apiKey ? { authorization: `Bearer ${this.ep.apiKey}` } : {}) },
      body: JSON.stringify({
        model: this.ep.model,
        messages,
        temperature: 0.9,
        // A cap, not a target: the lyric writer's answers (several versions of every line of a song) run to about
        // 8000 tokens without reasoning.
        max_tokens: options.thinking ? 32000 : 16000,
        response_format: { type: 'json_object' },
        chat_template_kwargs: { thinking: options.thinking },
        ...(stream ? { stream: true } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`the language model (${this.ep.model}) answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  }
}
