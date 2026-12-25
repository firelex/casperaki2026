// The Web Worker that runs one Lua script (@casperaki/song-script) away from the page, so a runaway script cannot
// freeze the editor: the page ends the worker if it does not answer in time (runScriptInWorker).
import { handleScriptRequest, type ScriptRequest } from '@casperaki/song-script';

self.onmessage = (e: MessageEvent<ScriptRequest>) => {
  void handleScriptRequest(e.data, (message) => self.postMessage(message));
};
