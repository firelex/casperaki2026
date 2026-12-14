// The producer's client for the brain's producer routes (apps/brain/src/producer/routes.ts). The brain wants the
// session cookie of a signed-in user: it is taken from the Studio page's cookies (the Studio signed in with the demo
// account once, studio.ts), so the producer never signs in a second time.

import type { Song } from '@casperaki/song-schema/schemas';

import type { ProducerSnapshot } from '../../web/src/producer/bridge';
import type { ProducerConfig } from './config.js';
import type { Studio } from './studio.js';

export type DryRun = { readonly ok: true; readonly summary: string; readonly song?: Song } | { readonly ok: false; readonly error: string };

export interface ListenRequest {
  readonly songId: string;
  readonly question: string;
  readonly fromSection?: string;
  readonly seconds: number;
}
export interface VoiceLine {
  readonly id: string;
  readonly text: string;
  readonly direction?: string;
}

export interface BrainClient {
  tools(pro: boolean): Promise<unknown>;
  /** Runs the tool on the brain without saving: its summary and resulting song, or the refusal (HTTP 422). */
  dryRun(name: string, args: unknown, snapshot: ProducerSnapshot): Promise<DryRun>;
  listen(req: ListenRequest): Promise<{ text: string; clip: { fromS: number; toS: number } }>;
  voice(lines: readonly VoiceLine[]): Promise<{ lines: { id: string; file: string; seconds: number; url: string }[] }>;
}

/** The Cookie header value for the brain, from the Studio page's cookies. Throws when the page holds none. */
export async function cookieOf(studio: Studio, cfg: ProducerConfig): Promise<string> {
  const cookies = await studio.page.cookies(cfg.brainUrl);
  if (cookies.length === 0) throw new Error(`The Studio page holds no cookies for ${cfg.brainUrl}: it is not signed in`);
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

export function brainClient(cfg: ProducerConfig, cookie: string): BrainClient {
  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const res = await fetch(new URL(path, cfg.brainUrl), {
      method,
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }), 'x-gateway-login': 'producer' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (res.status !== 200 && !(res.status === 422 && path === '/api/producer/tool')) {
      throw new Error(`${method} ${path} answered ${res.status}: ${text}`);
    }
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch (err) {
      throw new Error(`${method} ${path} answered ${res.status} with a body that is not JSON: ${text}`, { cause: err });
    }
  }
  return {
    async tools(pro) {
      return (await call('GET', `/api/producer/tools?pro=${pro ? 1 : 0}`)).json;
    },
    async dryRun(name, args, snapshot) {
      const { status, json } = await call('POST', '/api/producer/tool', { name, args, snapshot });
      if (status === 422) {
        if (typeof json.error !== 'string') throw new Error(`The brain refused ${name} without an error message: ${JSON.stringify(json)}`);
        return { ok: false, error: json.error };
      }
      if (typeof json.summary !== 'string') throw new Error(`The brain's answer to ${name} has no summary: ${JSON.stringify(json)}`);
      return json.song === undefined ? { ok: true, summary: json.summary } : { ok: true, summary: json.summary, song: json.song as Song };
    },
    async listen(req) {
      return (await call('POST', '/api/producer/listen', req)).json;
    },
    async voice(lines) {
      return (await call('POST', '/api/producer/voice', { lines })).json;
    },
  };
}
