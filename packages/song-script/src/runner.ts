// Run one script on one song: a fresh Lua state, the prelude, the script, then the checks on the result.
//
// The input song is never changed: the session works on its own copy. A script that fails changes nothing; one that
// succeeds hands back the whole new song, which the page applies as one replaceSong edit (one undo step).
import type { Song } from '@casperaki/song-schema';
import { parseSong } from '@casperaki/song-schema/parse';

import { errorInfo, ScriptError, type ScriptErrorInfo } from './errors.js';
import { LuaVM, type LuaLimits } from './lua.js';
import { PRELUDE } from './prelude.js';
import { SongSession, type PageAction } from './session.js';

/** The limits the editor runs scripts with. */
export const SCRIPT_LIMITS: LuaLimits = {
  timeLimitMs: 2000,
  memoryLimitBytes: 32 * 1024 * 1024,
};

export interface RunOptions {
  readonly song: Song;
  readonly code: string;
  /** The seed for random numbers until the script calls seed() itself (printed at the end when it was used). */
  readonly seed: number;
  readonly limits: LuaLimits;
  /** Called just before Lua starts (after the WebAssembly module is ready): the page's last-resort timer starts here. */
  readonly onStart?: () => void;
}

export type RunResult =
  | {
      readonly ok: true;
      /** The changed song, or null when the script changed nothing (then no undo step is added). */
      readonly song: Song | null;
      readonly output: readonly string[];
      readonly actions: readonly PageAction[];
    }
  | {
      readonly ok: false;
      readonly error: ScriptErrorInfo;
      /** What the script printed before it stopped. */
      readonly output: readonly string[];
    };

export async function runScript(options: RunOptions): Promise<RunResult> {
  const session = new SongSession(options.song, { seed: options.seed });
  const output = (): string[] => {
    const note = session.seedNote();
    return note === undefined ? [...session.output] : [...session.output, note];
  };
  const vm = await LuaVM.create(options.limits);
  try {
    for (const [name, fn] of Object.entries(session.hostFunctions())) vm.register(`__host_${name}`, fn);
    options.onStart?.();
    vm.runPrelude(PRELUDE);
    vm.runScript(options.code);
  } catch (e) {
    // A failed script is an answer for the person who wrote it, not a crash: anything else is a bug and is thrown.
    if (e instanceof ScriptError) return { ok: false, error: errorInfo(e), output: output() };
    throw e;
  } finally {
    vm.dispose();
  }

  let actions: PageAction[];
  try {
    actions = session.pageActions();
  } catch (e) {
    if (e instanceof ScriptError) return { ok: false, error: errorInfo(e), output: output() };
    throw e;
  }
  const song = session.result();
  try {
    parseSong(song);
  } catch (e) {
    const message = `the script left the song in a state that is not a valid song, so nothing was changed: ${(e as Error).message}`;
    return { ok: false, error: { kind: 'invalid-song', line: null, message }, output: output() };
  }
  const changed = JSON.stringify(song) !== JSON.stringify(options.song);
  return { ok: true, song: changed ? song : null, output: output(), actions };
}
