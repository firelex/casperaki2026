// The producer's client for the brain's producer routes (apps/brain/src/producer/routes.ts). The brain wants the
// session cookie of a signed-in user: it is taken from the Studio page's cookies (the Studio signed in with the demo
// account once, studio.ts), so the producer never signs in a second time.

import { z } from 'zod';
import type { Song } from '@casperaki/song-schema/schemas';

import type { ProducerSnapshot } from '../../web/src/producer/bridge';
import { PRODUCER_SECRET_HEADER, type ProducerConfig } from './config.js';
import { DEMO_LOGIN, GATEWAY_HEADER, type Studio } from './studio.js';

const ToolsAnswer = z.object({ tools: z.array(z.unknown()) });
const ListenAnswer = z.object({ text: z.string(), clip: z.object({ fromS: z.number(), toS: z.number() }) });
const VoiceAnswer = z.object({ lines: z.array(z.object({ id: z.string(), file: z.string(), seconds: z.number(), url: z.string() })) });
const SongsDbAnswer = z.object({ path: z.string() });
const DryRunAnswer = z.object({ summary: z.string(), song: z.unknown().optional(), action: z.unknown().optional() });
const RefusalAnswer = z.object({ error: z.string() });

function parsed<T>(schema: z.ZodType<T>, what: string, json: unknown): T {
  const r = schema.safeParse(json);
  if (!r.success) throw new Error(`The brain's answer to ${what} has the wrong shape: ${r.error.message} (answer: ${JSON.stringify(json)})`);
  return r.data;
}

/** `action`: what the page is to do (assistant/tools.ts ToolResult action), e.g. a job tool's { kind: 'startJob', job,
 *  label }: the job the page starts. */
export type DryRun = { readonly ok: true; readonly summary: string; readonly song?: Song; readonly action?: unknown } | { readonly ok: false; readonly error: string };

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
  tools(pro: boolean): Promise<{ tools: unknown[] }>;
  /** Runs the tool on the brain without saving: its summary and resulting song, or the refusal (HTTP 422). */
  dryRun(name: string, args: unknown, snapshot: ProducerSnapshot): Promise<DryRun>;
  listen(req: ListenRequest): Promise<{ text: string; clip: { fromS: number; toS: number } }>;
  voice(lines: readonly VoiceLine[]): Promise<{ lines: { id: string; file: string; seconds: number; url: string }[] }>;
  /** The songs database the brain writes (its full path). */
  songsDb(): Promise<{ path: string }>;
}

/** The headers every call to the brain's producer routes carries: the session cookie, the gateway sign-in and the
 *  producer's secret. */
export function producerHeaders(cfg: Pick<ProducerConfig, 'producerSecret'>, cookie: string): Record<string, string> {
  return { cookie, ...GATEWAY_HEADER, [PRODUCER_SECRET_HEADER]: cfg.producerSecret };
}

/** The Cookie header value for the brain, from the Studio page's cookies. Throws when the page holds none. */
export async function cookieOf(studio: Studio, cfg: ProducerConfig): Promise<string> {
  const cookies = await studio.page.cookies(cfg.brainUrl);
  if (cookies.length === 0) throw new Error(`The Studio page holds no cookies for ${cfg.brainUrl}: it is not signed in`);
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

/** Signs in to the brain with the demo account (for work without a Studio: the route check, the cut) and returns the
 *  Cookie header value. Throws when the sign-in fails or sets no cookie. */
export async function demoCookie(brainUrl: string): Promise<string> {
  const res = await fetch(new URL('/api/auth/login', brainUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...GATEWAY_HEADER },
    body: JSON.stringify(DEMO_LOGIN),
  });
  if (res.status !== 200) throw new Error(`The demo sign-in at ${brainUrl} answered ${res.status}: ${await res.text()}`);
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]!);
  if (cookies.length === 0) throw new Error(`The demo sign-in at ${brainUrl} set no cookie`);
  return cookies.join('; ');
}

export function brainClient(cfg: Pick<ProducerConfig, 'brainUrl' | 'producerSecret'>, cookie: string): BrainClient {
  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const res = await fetch(new URL(path, cfg.brainUrl), {
      method,
      headers: { ...producerHeaders(cfg, cookie), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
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
      return parsed(ToolsAnswer, 'tools', (await call('GET', `/api/producer/tools?pro=${pro ? 1 : 0}`)).json);
    },
    async dryRun(name, args, snapshot) {
      const { status, json } = await call('POST', '/api/producer/tool', { name, args, snapshot });
      if (status === 422) {
        return { ok: false, error: parsed(RefusalAnswer, `${name} (refusal)`, json).error };
      }
      const answer = parsed(DryRunAnswer, name, json);
      return { ok: true, summary: answer.summary, ...(answer.song !== undefined ? { song: answer.song as Song } : {}), ...(answer.action !== undefined ? { action: answer.action } : {}) };
    },
    async listen(req) {
      return parsed(ListenAnswer, 'listen', (await call('POST', '/api/producer/listen', req)).json);
    },
    async voice(lines) {
      return parsed(VoiceAnswer, 'voice', (await call('POST', '/api/producer/voice', { lines })).json);
    },
    async songsDb() {
      return parsed(SongsDbAnswer, 'songs-db', (await call('GET', '/api/producer/songs-db')).json);
    },
  };
}
