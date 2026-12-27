// The Script panel's "Make a song" mode (src/editor/script): the music program's worker answer, what the panel shows
// for a failed run, a refused piece and a made song, and a worker that never answers being ended by the page.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MUSIC_LIMITS, type MusicRequest, type MusicRunResult, type MusicWorkerMessage, type MusicPiece } from '@casperaki/song-script';

import { runMusicInWorker, WORKER_GRACE_MS, type MusicWorker } from '../src/editor/script/runScriptInWorker';
import { madeOutcome, programOutcome, refusedOutcome } from '../src/editor/script/musicOutcome';

const request: MusicRequest = { code: 'loop("d", "kick")', seed: 3, sounds: { instruments: [], kits: [], common: {} }, barsWithoutArrangement: 4 };

function fakeWorker(messages: MusicWorkerMessage[]) {
  const w: MusicWorker & { posted: MusicRequest[]; terminated: number } = {
    onmessage: null,
    onerror: null,
    posted: [],
    terminated: 0,
    postMessage(m) {
      this.posted.push(m);
      for (const data of messages) queueMicrotask(() => w.onmessage?.({ data } as MessageEvent<MusicWorkerMessage>));
    },
    terminate() {
      this.terminated += 1;
    },
  };
  return w;
}

describe('runMusicInWorker', () => {
  afterEach(() => vi.useRealTimers());

  it('posts the request and resolves with the piece, ending the worker', async () => {
    const result: MusicRunResult = { ok: true, piece: { bars: 4 } as MusicPiece, output: ['hello'] };
    const w = fakeWorker([{ type: 'started' }, { type: 'done', result }]);
    await expect(runMusicInWorker(request, () => w)).resolves.toEqual(result);
    expect(w.posted).toEqual([request]);
    expect(w.terminated).toBe(1);
  });

  it('ends a worker that does not answer after the music limit and the grace time', async () => {
    vi.useFakeTimers();
    const w = fakeWorker([{ type: 'started' }]);
    const p = runMusicInWorker(request, () => w);
    const check = expect(p).rejects.toThrow('The program did not stop by itself, so the page ended it after 8 seconds. No song was made.');
    await vi.advanceTimersByTimeAsync(MUSIC_LIMITS.timeLimitMs + WORKER_GRACE_MS);
    await check;
    expect(w.terminated).toBe(1);
  });

  it('says a crash is the app\'s bug, not the program\'s', async () => {
    const w = fakeWorker([{ type: 'crashed', message: 'boom' }]);
    await expect(runMusicInWorker(request, () => w)).rejects.toThrow('The program runner failed (this is a bug in the app, not in the program): boom');
  });
});

describe('what the panel shows', () => {
  it('a program that stopped: its line and that no song was made', () => {
    const o = programOutcome({ ok: false, error: { kind: 'runtime', line: 4, message: "loop 'p': 'studio.Zzz' is not a sound the studio has" }, output: ['a'] });
    expect(o.error?.text).toBe("Line 4: loop 'p': 'studio.Zzz' is not a sound the studio has");
    expect(o.summary).toBe('The program stopped. No song was made.');
    expect(o.lines).toEqual(['a']);
  });

  it('a piece the song maker refused, and a made song with what it kept and lost', () => {
    expect(refusedOutcome([], 'a song plays one drum kit').summary).toBe('The song could not be made. No song was made.');
    const made = madeOutcome([], { kept: ['tempo 124'], lost: ['attack in loop \'pad\''] }, 'Disco');
    expect(made.summary).toBe('Made the song "Disco" and opened it: 1 thing the song could not keep (below).');
    expect(madeOutcome([], { kept: [], lost: [] }, 'X').summary).toBe('Made the song "X" and opened it: nothing was lost.');
  });
});
