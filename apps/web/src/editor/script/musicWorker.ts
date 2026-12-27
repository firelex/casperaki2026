// The Web Worker that runs one music program for a song (@casperaki/song-script) away from the page, so a runaway
// program cannot freeze the editor: the page ends the worker if it does not answer in time (runMusicInWorker).
import { handleMusicRequest, type MusicRequest } from '@casperaki/song-script';

self.onmessage = (e: MessageEvent<MusicRequest>) => {
  void handleMusicRequest(e.data, (message) => self.postMessage(message));
};
