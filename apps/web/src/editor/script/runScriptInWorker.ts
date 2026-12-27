// Run a script, or a music program, in its own Web Worker and wait for the answer.
//
// The run's own time limit (SCRIPT_LIMITS or MUSIC_LIMITS, checked inside Lua) stops a slow one with a clear message.
// If even that fails (a bug, or time spent outside Lua), the page ends the worker a few seconds later and says so.
import {
  MUSIC_LIMITS,
  SCRIPT_LIMITS,
  type MusicRequest,
  type MusicRunResult,
  type MusicWorkerMessage,
  type RunResult,
  type ScriptRequest,
  type ScriptWorkerMessage,
} from '@casperaki/song-script';

/** Extra time after the run's own limit before the page ends the worker itself. */
export const WORKER_GRACE_MS = 3000;

/** The part of a Worker this needs (so tests can give a stand-in). */
export interface RunWorker<Req, Msg> {
  onmessage: ((e: MessageEvent<Msg>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(message: Req): void;
  terminate(): void;
}
export type ScriptWorker = RunWorker<ScriptRequest, ScriptWorkerMessage>;
export type MusicWorker = RunWorker<MusicRequest, MusicWorkerMessage>;

/** A real worker running scriptWorker.ts. */
export function makeScriptWorker(): ScriptWorker {
  return new Worker(new URL('./scriptWorker.ts', import.meta.url), { type: 'module' }) as unknown as ScriptWorker;
}

/** A real worker running musicWorker.ts. */
export function makeMusicWorker(): MusicWorker {
  return new Worker(new URL('./musicWorker.ts', import.meta.url), { type: 'module' }) as unknown as MusicWorker;
}

type Message<Res> = { readonly type: 'started' } | { readonly type: 'done'; readonly result: Res } | { readonly type: 'crashed'; readonly message: string };

/** How the messages name what runs ("script" or "program") and what is left unchanged. */
interface Words {
  readonly what: string;
  readonly unchanged: string;
}

function runInWorker<Req, Res>(request: Req, makeWorker: () => RunWorker<Req, Message<Res>>, limitMs: number, words: Words): Promise<Res> {
  return new Promise<Res>((resolve, reject) => {
    const worker = makeWorker();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      if (timer !== undefined) clearTimeout(timer);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'started') {
        const ms = limitMs + WORKER_GRACE_MS;
        timer = setTimeout(() => {
          end();
          reject(new Error(`The ${words.what} did not stop by itself, so the page ended it after ${ms / 1000} seconds. ${words.unchanged}`));
        }, ms);
        return;
      }
      end();
      if (m.type === 'done') resolve(m.result);
      else reject(new Error(`The ${words.what} runner failed (this is a bug in the app, not in the ${words.what}): ${m.message}`));
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(`The ${words.what} runner could not start: ${e.message}`));
    };
    worker.postMessage(request);
  });
}

export function runScriptInWorker(request: ScriptRequest, makeWorker: () => ScriptWorker): Promise<RunResult> {
  return runInWorker(request, makeWorker, SCRIPT_LIMITS.timeLimitMs, { what: 'script', unchanged: 'Nothing was changed.' });
}

export function runMusicInWorker(request: MusicRequest, makeWorker: () => MusicWorker): Promise<MusicRunResult> {
  return runInWorker(request, makeWorker, MUSIC_LIMITS.timeLimitMs, { what: 'program', unchanged: 'No song was made.' });
}
