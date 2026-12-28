// The household's model for MAKE's helper and writing checks (owner, 2026-12-28: every helper uses the model the
// parents chose, once for the whole household, on Casperaki 64's parent page). The models are the ones casperaki code's
// helper offers, read from the same file (BRAIN_HELPER_MODELS: its config.json, "models": { id: { url, model, params } });
// which one is chosen, the parent server says (GET /api/me as the gateway's login: settings.helper.helperModel).
// The login is the gateway's or an app account's from the MAKE bridge (src/auth/c64Bridge.ts). A visitor with neither
// (casperaki.com's own visitors) gets this server's own model (ASSISTANT_LLM_*).

import { readFileSync } from 'node:fs';

import type { Request } from 'express';

import { c64Login } from '../auth/c64Bridge.js';
import { OpenAiCompatibleLlm, type AssistantLlm } from './llm.js';

export interface HelperModel {
  readonly url: string;
  readonly model: string;
  /** Extra request fields, as code's server sends them (temperature, chat_template_kwargs: { thinking: false }...). */
  readonly params: Readonly<Record<string, unknown>>;
}

/** The models in casperaki code's config.json; a missing or malformed file is an error that names it. */
export function readHelperModels(file: string): Record<string, HelperModel> {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`BRAIN_HELPER_MODELS: ${file} cannot be read (${(e as Error).message})`);
  }
  const models = (raw as { models?: unknown }).models;
  if (typeof models !== 'object' || models === null) throw new Error(`BRAIN_HELPER_MODELS: ${file} has no "models"`);
  const out: Record<string, HelperModel> = {};
  for (const [id, m] of Object.entries(models as Record<string, Record<string, unknown>>)) {
    if (typeof m.url !== 'string' || typeof m.model !== 'string') throw new Error(`BRAIN_HELPER_MODELS: ${file}: model "${id}" needs "url" and "model"`);
    out[id] = { url: m.url, model: m.model, params: (m.params ?? {}) as Record<string, unknown> };
  }
  if (!Object.keys(out).length) throw new Error(`BRAIN_HELPER_MODELS: ${file} lists no models`);
  return out;
}

/** For a request: the model the household of the gateway's login chose, or `own` for anyone else. Throws, naming the
 *  cause, when the parent server cannot say or names a model the file does not have. */
export function householdLlm(deps: {
  readonly models: Record<string, HelperModel>;
  readonly parentUrl: string;
  readonly own: AssistantLlm | undefined;
  readonly fetch?: typeof fetch;
}): (req: Request) => Promise<AssistantLlm | undefined> {
  const fetchImpl = deps.fetch ?? fetch;
  const made = new Map<string, AssistantLlm>();
  return async (req) => {
    const login = c64Login(req);
    if (!login) return deps.own;
    const r = await fetchImpl(`${deps.parentUrl.replace(/\/$/u, '')}/api/me`, { headers: { 'X-Gateway-Login': login, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    const text = await r.text();
    if (!r.ok) throw new Error(`Casperaki 64's parent server answered ${r.status}: ${text.slice(0, 200)}`);
    const id = (JSON.parse(text) as { settings?: { helper?: { helperModel?: unknown } } }).settings?.helper?.helperModel;
    if (typeof id !== 'string') throw new Error("Casperaki 64's parent server named no helper model");
    const m = deps.models[id];
    if (!m) throw new Error(`the parents chose the helper model "${id}", which BRAIN_HELPER_MODELS does not have (it has ${Object.keys(deps.models).join(', ')})`);
    let llm = made.get(id);
    if (!llm) {
      llm = new OpenAiCompatibleLlm({ baseUrl: m.url, model: m.model, thinkingSwitch: 'none', params: m.params });
      made.set(id, llm);
    }
    return llm;
  };
}
