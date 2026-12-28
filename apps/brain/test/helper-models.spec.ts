// MAKE's helper and checks use the household's model (src/assistant/helperModels.ts): the one the parent server names
// for the gateway's login, from casperaki code's model list; anyone else gets the brain's own model.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Request } from 'express';
import { describe, expect, it } from 'vitest';

import { householdLlm, readHelperModels } from '../src/assistant/helperModels.js';
import type { AssistantLlm } from '../src/assistant/llm.js';

const file = (content: unknown) => {
  const f = join(mkdtempSync(join(tmpdir(), 'helpers-')), 'config.json');
  writeFileSync(f, JSON.stringify(content));
  return f;
};
const MODELS = readHelperModels(file({ models: { casper: { url: 'http://casper.test/v1', model: 'casper-2b' }, deepseek: { url: 'http://ds.test/v1', model: 'ds', params: { chat_template_kwargs: { thinking: false } } } } }));
const req = (login?: string) => ({ headers: login ? { 'x-gateway-login': login } : {} }) as unknown as Request;
const own = { turn: async () => ({ text: 'own', toolCalls: [] }) } as unknown as AssistantLlm;
const parentSays = (helperModel: string, status = 200) => (async () => new Response(JSON.stringify({ settings: { helper: { helperModel } } }), { status })) as unknown as typeof fetch;

describe('the household model', () => {
  it('is the one the parents chose, for a Casperaki 64 login; the brain\'s own for anyone else', async () => {
    const llmFor = householdLlm({ models: MODELS, parentUrl: 'http://parent.test', own, fetch: parentSays('deepseek') });
    const chosen = (await llmFor(req('ben'))) as unknown as { endpoint: { baseUrl: string; model: string; params: unknown } };
    expect(chosen.endpoint).toMatchObject({ baseUrl: 'http://ds.test/v1', model: 'ds', params: { chat_template_kwargs: { thinking: false } } });
    expect(await llmFor(req())).toBe(own);
  });

  it('names a model the list does not have, and a parent server that cannot say', async () => {
    await expect(householdLlm({ models: MODELS, parentUrl: 'http://p', own, fetch: parentSays('mistral') })(req('ben'))).rejects.toThrow('does not have (it has casper, deepseek)');
    await expect(householdLlm({ models: MODELS, parentUrl: 'http://p', own, fetch: parentSays('x', 500) })(req('ben'))).rejects.toThrow('answered 500');
  });

  it('refuses a model list it cannot use', () => {
    expect(() => readHelperModels('/no/such/file.json')).toThrow('cannot be read');
    expect(() => readHelperModels(file({ models: { x: { url: 'http://x' } } }))).toThrow('needs "url" and "model"');
  });
});
