// In-browser playback from another brain (docs/66-deployment.md, "Live playback from another brain").
//
// Only the brain with the sample library (production, datigator) can make playback payloads and cut sample slices.
// A brain without it (the Mac) can get them from that brain instead, by its base URL:
//
//   BRAIN_PLAYBACK_FROM=<base URL> + BRAIN_PLAYBACK_KEY   this brain forwards the playback routes there (this module)
//   BRAIN_PLAYBACK_KEY alone (with the sample library)    this brain answers other brains that send the key
//                                                         (createPlaybackServiceRouter in routes/playback.ts)
//
// The key travels in the X-Casperaki-Playback-Key header and is never logged. The payload's URLs are relative
// (/api/playback/samples/...), so the browser keeps asking the brain it talks to, which forwards them too.

import { createHash, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { Request, Response } from 'express';

export const PLAYBACK_KEY_HEADER = 'x-casperaki-playback-key';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** The request carries the playback key (compared in constant time). */
export function playbackKeyMatches(req: Request, key: string): boolean {
  const got = req.headers[PLAYBACK_KEY_HEADER];
  return typeof got === 'string' && timingSafeEqual(digest(got), digest(key));
}

/** Answers of the remote brain that are about the request itself (a song that is not one, an unknown sample): the
 *  browser gets them as they are. Any other error (the key refused, playback off there, a failure there) is the
 *  remote's problem, not the browser's: 502. */
const PASSED_THROUGH = new Set([400, 404]);

/** Response headers of a sound file that go back to the browser. */
const FILE_HEADERS = ['content-type', 'content-length', 'cache-control', 'etag', 'last-modified'] as const;
/** Request headers of a sound file that go to the remote (the browser's cached copy may still be good: 304). */
const CONDITIONAL_HEADERS = ['if-none-match', 'if-modified-since'] as const;

export interface RemotePlaybackOptions {
  /** BRAIN_PLAYBACK_FROM: the remote brain's base URL. */
  readonly baseUrl: string;
  /** BRAIN_PLAYBACK_KEY: the key the remote brain accepts. */
  readonly key: string;
  /** Tests may pass another fetch. */
  readonly fetch?: typeof fetch;
}

/** Forwards the playback routes to the remote brain. */
export class RemotePlayback {
  /** The remote brain's base URL, without a trailing slash. */
  readonly from: string;
  readonly #key: string;
  readonly #fetch: typeof fetch;

  constructor({ baseUrl, key, fetch: fetchImpl = fetch }: RemotePlaybackOptions) {
    this.from = baseUrl.replace(/\/+$/u, '');
    this.#key = key;
    this.#fetch = fetchImpl;
  }

  /** POST /api/playback on the remote with `body` (a song, its mix changes, the Dry switch); its answer goes to `res`. */
  async play(res: Response, body: unknown): Promise<void> {
    const path = '/api/playback';
    const remote = await this.#call(res, path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!remote) return;
    const text = await remote.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      this.#failed(res, path, `answered ${remote.status} with a body that is not JSON (${text.slice(0, 120)})`);
      return;
    }
    if (remote.ok || PASSED_THROUGH.has(remote.status)) {
      res.status(remote.status).json(json);
      return;
    }
    this.#failed(res, path, `answered ${remote.status}${errorMessage(json)}`, remote.status);
  }

  /** GET a sound file (`/api/playback/samples/<id>.ogg` or `/api/playback/stubs/<name>`) from the remote, streamed
   *  to `res` with its content type and cache headers. */
  async file(req: Request, res: Response, path: string): Promise<void> {
    const headers: Record<string, string> = {};
    for (const h of CONDITIONAL_HEADERS) {
      const v = req.headers[h];
      if (typeof v === 'string') headers[h] = v;
    }
    const remote = await this.#call(res, path, { method: 'GET', headers });
    if (!remote) return;
    if (remote.status === 304) {
      copyHeaders(remote, res);
      res.status(304).end();
      return;
    }
    if (!remote.ok) {
      const text = await remote.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      if (PASSED_THROUGH.has(remote.status) && json !== undefined) {
        res.status(remote.status).json(json);
        return;
      }
      this.#failed(res, path, `answered ${remote.status}${json === undefined ? '' : errorMessage(json)}`, remote.status);
      return;
    }
    if (!remote.body) {
      this.#failed(res, path, `answered ${remote.status} with no body`, remote.status);
      return;
    }
    copyHeaders(remote, res);
    res.status(remote.status);
    await pipeline(Readable.fromWeb(remote.body as NodeReadableStream<Uint8Array>), res);
  }

  /** The remote's response, or undefined when it could not be reached (then `res` has had its 502). */
  async #call(res: Response, path: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<globalThis.Response | undefined> {
    try {
      return await this.#fetch(this.from + path, { ...init, headers: { ...init.headers, [PLAYBACK_KEY_HEADER]: this.#key } });
    } catch (err) {
      const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
      this.#failed(res, path, `could not be reached: ${err instanceof Error ? err.message : String(err)}${cause}`);
      return undefined;
    }
  }

  #failed(res: Response, path: string, what: string, remoteStatus?: number): void {
    res.status(502).json({
      error: 'remote_playback_failed',
      message: `The playback brain at ${this.from} (BRAIN_PLAYBACK_FROM) ${what}, for ${path}.`,
      ...(remoteStatus !== undefined ? { remoteStatus } : {}),
    });
  }
}

function copyHeaders(remote: globalThis.Response, res: Response): void {
  for (const h of FILE_HEADERS) {
    const v = remote.headers.get(h);
    if (v !== null) res.setHeader(h, v);
  }
}

/** The remote's own explanation, when its error body has one. */
function errorMessage(json: unknown): string {
  if (typeof json !== 'object' || json === null) return '';
  const { error, message } = json as { error?: unknown; message?: unknown };
  const parts = [typeof error === 'string' ? error : undefined, typeof message === 'string' ? message : undefined].filter(Boolean);
  return parts.length ? `: ${parts.join(': ')}` : '';
}
