// The tool-call loop both assistant routes share: ask the model, run the tools it calls, show it the results,
// and ask again until it answers in words. The caller decides what a tool may do and how the end is reported.

import type { AssistantLlm, ChatMessage } from './llm.js';
import { ToolError, type ToolResult } from './tools.js';

export const MAX_ROUNDS = 10;

export type SendEvent = (event: Record<string, unknown>) => void;

export interface LoopOptions {
  readonly llm: AssistantLlm;
  /** The conversation so far; the loop appends to it. messages[0] is the system prompt. */
  readonly messages: ChatMessage[];
  readonly tools: readonly unknown[];
  readonly send: SendEvent;
  readonly signal: AbortSignal;
  readonly runTool: (name: string, args: unknown) => ToolResult | Promise<ToolResult>;
  /** When a tool changed the song, the system prompt is rebuilt with this so the model sees the song as it is now. */
  readonly refreshSystem?: () => string;
}

/** True when the model finished its answer; false when MAX_ROUNDS of tool calls went by without one. */
export async function runToolLoop(o: LoopOptions): Promise<boolean> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const turn = await o.llm.turn(o.messages, o.tools, (text) => o.send({ type: 'chunk', text }), o.signal);
    if (turn.toolCalls.length === 0) return true;
    o.messages.push({ role: 'assistant', content: turn.content || null, tool_calls: turn.toolCalls });
    let changed = false;
    for (const call of turn.toolCalls) {
      const { id, function: fn } = call;
      let args: unknown;
      try {
        args = JSON.parse(fn.arguments);
      } catch {
        const error = `The arguments for ${fn.name} are not valid JSON.`;
        o.send({ type: 'tool_error', id, name: fn.name, error });
        o.messages.push({ role: 'tool', tool_call_id: id, content: `Error: ${error}` });
        continue;
      }
      o.send({ type: 'tool_call', id, name: fn.name, args });
      try {
        const result = await o.runTool(fn.name, args);
        if (result.song) changed = true;
        o.send({ type: 'tool_result', id, name: fn.name, result });
        o.messages.push({ role: 'tool', tool_call_id: id, content: result.summary });
      } catch (err) {
        if (!(err instanceof ToolError)) throw err;
        o.send({ type: 'tool_error', id, name: fn.name, error: err.message });
        o.messages.push({ role: 'tool', tool_call_id: id, content: `Error: ${err.message}` });
      }
    }
    if (changed && o.refreshSystem) o.messages[0] = { role: 'system', content: o.refreshSystem() };
  }
  return false;
}
