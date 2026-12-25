// The Script panel's runner (src/editor/script): the worker's answer becomes one edit and the output box's lines, and
// a worker that never answers is ended by the page.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunResult, ScriptRequest, ScriptWorkerMessage } from '@casperaki/song-script';
import { SCRIPT_LIMITS } from '@casperaki/song-script';
import type { Song } from '@casperaki/song-schema';

import { runScriptInWorker, WORKER_GRACE_MS, type ScriptWorker } from '../src/editor/script/runScriptInWorker';
import { scriptOutcome } from '../src/editor/script/scriptOutcome';

const song = { title: 'x' } as unknown as Song;
const request: ScriptRequest = { song, code: 'print(1)', seed: 3 };

/** A stand-in worker: answers with `messages` when it gets the request. */
function fakeWorker(messages: ScriptWorkerMessage[]) {
  const w: ScriptWorker & { posted: ScriptRequest[]; terminated: number } = {
    onmessage: null,
    onerror: null,
    posted: [],
    terminated: 0,
    postMessage(m) {
      this.posted.push(m);
      for (const data of messages) queueMicrotask(() => w.onmessage?.({ data } as MessageEvent<ScriptWorkerMessage>));
    },
    terminate() {
      this.terminated += 1;
    },
  };
  return w;
}

describe('runScriptInWorker', () => {
  afterEach(() => vi.useRealTimers());

  it('posts the request and resolves with the result, ending the worker', async () => {
    const result: RunResult = { ok: true, song: null, output: ['1'], actions: [] };
    const w = fakeWorker([{ type: 'started' }, { type: 'done', result }]);
    await expect(runScriptInWorker(request, () => w)).resolves.toEqual(result);
    expect(w.posted).toEqual([request]);
    expect(w.terminated).toBe(1);
  });

  it('a runner bug is an error that says it is not the script', async () => {
    const w = fakeWorker([{ type: 'crashed', message: 'boom' }]);
    await expect(runScriptInWorker(request, () => w)).rejects.toThrow('The script runner failed (this is a bug in the app, not in the script): boom');
  });

  it('ends a worker that does not answer after the time limit and the grace time', async () => {
    vi.useFakeTimers();
    const w = fakeWorker([{ type: 'started' }]);
    const p = runScriptInWorker(request, () => w);
    const seen = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(SCRIPT_LIMITS.timeLimitMs + WORKER_GRACE_MS + 1);
    expect(await seen).toBe('The script did not stop by itself, so the page ended it after 5 seconds. Nothing was changed.');
    expect(w.terminated).toBe(1);
  });
});

describe('scriptOutcome', () => {
  it('a changed song is applied, with what the script printed and its page actions', () => {
    const o = scriptOutcome({ ok: true, song, output: ['hi'], actions: [{ kind: 'loop', section: 'verse1' }] });
    expect(o).toEqual({
      song,
      lines: ['hi'],
      summary: 'Done. The song was changed: one undo (Ctrl+Z) takes the whole script back.',
      actions: [{ kind: 'loop', section: 'verse1' }],
    });
  });

  it('an unchanged song adds no edit', () => {
    expect(scriptOutcome({ ok: true, song: null, output: [], actions: [] }).song).toBeNull();
  });

  it('an error shows its line and changes nothing', () => {
    const o = scriptOutcome({ ok: false, error: { kind: 'runtime', line: 4, message: 'pitch must be from 0 to 127, not 200' }, output: ['a'] });
    expect(o).toMatchObject({ song: null, lines: ['a'], error: { line: 4, text: 'Line 4: pitch must be from 0 to 127, not 200' } });
    expect(o.summary).toBe('The script stopped. Nothing in the song was changed.');
  });
});
