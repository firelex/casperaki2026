// The messages between the page and the Web Worker that runs a music program for a song. The worker file itself
// lives in the web app (a bundler has to see it as a worker); it only calls handleMusicRequest.
import { MUSIC_LIMITS, runMusicProgram, type MusicRunResult } from './runner.js';
import type { StudioSounds } from './piece.js';

export interface MusicRequest {
  readonly code: string;
  readonly seed: number;
  readonly sounds: StudioSounds;
  readonly barsWithoutArrangement: number;
}

export type MusicWorkerMessage =
  /** Lua is about to start: the page's last-resort timer runs from here. */
  | { readonly type: 'started' }
  | { readonly type: 'done'; readonly result: MusicRunResult }
  /** A bug in the runner (not a mistake in the program). */
  | { readonly type: 'crashed'; readonly message: string };

/** Run the request with the music limits and post the messages above. */
export async function handleMusicRequest(request: MusicRequest, post: (message: MusicWorkerMessage) => void): Promise<void> {
  try {
    const result = await runMusicProgram({ ...request, limits: MUSIC_LIMITS, onStart: () => post({ type: 'started' }) });
    post({ type: 'done', result });
  } catch (e) {
    post({ type: 'crashed', message: e instanceof Error ? e.message : String(e) });
  }
}
