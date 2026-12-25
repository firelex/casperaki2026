// Run a script in its own Web Worker and wait for the answer.
//
// The script's own time limit (SCRIPT_LIMITS, checked inside Lua) stops a slow script with a clear message. If even
// that fails (a bug, or time spent outside Lua), the page ends the worker a few seconds later and says so.
import { SCRIPT_LIMITS, type RunResult, type ScriptRequest, type ScriptWorkerMessage } from '@casperaki/song-script';

/** Extra time after the script's own limit before the page ends the worker itself. */
export const WORKER_GRACE_MS = 3000;

/** The part of a Worker this needs (so tests can give a stand-in). */
export interface ScriptWorker {
  onmessage: ((e: MessageEvent<ScriptWorkerMessage>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(message: ScriptRequest): void;
  terminate(): void;
}

/** A real worker running scriptWorker.ts. */
export function makeScriptWorker(): ScriptWorker {
  return new Worker(new URL('./scriptWorker.ts', import.meta.url), { type: 'module' }) as unknown as ScriptWorker;
}

export function runScriptInWorker(request: ScriptRequest, makeWorker: () => ScriptWorker): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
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
        const ms = SCRIPT_LIMITS.timeLimitMs + WORKER_GRACE_MS;
        timer = setTimeout(() => {
          end();
          reject(new Error(`The script did not stop by itself, so the page ended it after ${ms / 1000} seconds. Nothing was changed.`));
        }, ms);
        return;
      }
      end();
      if (m.type === 'done') resolve(m.result);
      else reject(new Error(`The script runner failed (this is a bug in the app, not in the script): ${m.message}`));
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(`The script runner could not start: ${e.message}`));
    };
    worker.postMessage(request);
  });
}
