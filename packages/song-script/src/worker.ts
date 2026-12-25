// The messages between the page and the Web Worker that runs a script. The worker file itself lives in the web app
// (a bundler has to see it as a worker); it only calls handleScriptRequest.
import type { Song } from '@casperaki/song-schema';

import { runScript, SCRIPT_LIMITS, type RunResult } from './runner.js';

export interface ScriptRequest {
  readonly song: Song;
  readonly code: string;
  readonly seed: number;
}

export type ScriptWorkerMessage =
  /** Lua is about to start: the page's last-resort timer runs from here. */
  | { readonly type: 'started' }
  | { readonly type: 'done'; readonly result: RunResult }
  /** A bug in the runner (not a mistake in the script). */
  | { readonly type: 'crashed'; readonly message: string };

/** Run the request with the editor's limits and post the messages above. */
export async function handleScriptRequest(request: ScriptRequest, post: (message: ScriptWorkerMessage) => void): Promise<void> {
  try {
    const result = await runScript({ ...request, limits: SCRIPT_LIMITS, onStart: () => post({ type: 'started' }) });
    post({ type: 'done', result });
  } catch (e) {
    // Reported to the page, which shows it; the worker ends after one request either way.
    post({ type: 'crashed', message: e instanceof Error ? e.message : String(e) });
  }
}
