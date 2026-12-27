// Run a music program for a song (docs/music-code-studio.md): a fresh Lua state with the PICO-8 helpers and the
// music library, the program's top level, then one pass that makes every note to the end of the song. Nothing is
// heard; the notes come back as a MusicPiece for the brain to turn into a song ("Make song").
import { errorInfo, ScriptError, type ScriptErrorInfo } from '../errors.js';
import { LuaVM, type LuaLimits } from '../lua.js';
import { HELPERS, HIDE } from '../prelude.js';
import { StudioHost } from './host.js';
import { MUSIC_LUA } from './music-lua.js';
import type { MusicPiece, StudioSounds } from './piece.js';
import { MUSIC_GLUE } from './prelude.js';

/** The limits a music program runs with: longer than a song script's, since it makes every note of a song. */
export const MUSIC_LIMITS: LuaLimits = {
  timeLimitMs: 5000,
  memoryLimitBytes: 32 * 1024 * 1024,
};

/** The longest song a program may make, in bars (16.16 numbers count bars below 32767; a song this long is hours). */
export const MAX_SONG_BARS = 512;

export interface MusicRunOptions {
  readonly code: string;
  /** The seed for the random choices until the program calls seed() itself (1 to 32767). */
  readonly seed: number;
  /** The studio's sounds, as the brain lists them. */
  readonly sounds: StudioSounds;
  /** How many bars the song has when the program has no arrangement (an arrangement sets its own length). */
  readonly barsWithoutArrangement: number;
  readonly limits: LuaLimits;
  /** Called just before Lua starts: the page's last-resort timer starts here. */
  readonly onStart?: () => void;
}

export type MusicRunResult =
  | { readonly ok: true; readonly piece: MusicPiece; readonly output: readonly string[] }
  | { readonly ok: false; readonly error: ScriptErrorInfo; readonly output: readonly string[] };

export async function runMusicProgram(options: MusicRunOptions): Promise<MusicRunResult> {
  const host = new StudioHost(options.sounds, options.seed, options.code);
  const output = (): string[] => {
    const note = host.seedNote();
    return note === undefined ? [...host.output] : [...host.output, note];
  };
  const vm = await LuaVM.create(options.limits);
  try {
    for (const [name, fn] of Object.entries(host.functions())) vm.register(name, fn);
    vm.runLibrary(HELPERS + MUSIC_GLUE, '=prelude');
    vm.runLibrary(MUSIC_LUA, '=music');
    vm.runLibrary(HIDE, '=prelude');
    options.onStart?.();
    vm.runProgram(options.code);
    // The top level has run: the music starts (if the program made loops), as the console does after it.
    vm.runHost('__music_begin()');
    if (!host.hasMusic) {
      throw new ScriptError('runtime', null, 'the program made no loops, so there is no music to make a song of: add a loop, as in loop("drums", "kick . snare .")');
    }
    vm.runHost('__song_arrangement(__music_arrangement())');
    const arranged = host.arrangementBars();
    const bars = arranged ?? options.barsWithoutArrangement;
    if (!Number.isInteger(bars) || bars < 1 || bars > MAX_SONG_BARS) {
      throw new ScriptError(
        'runtime',
        null,
        arranged === null
          ? `the song's length must be a whole number of bars from 1 to ${MAX_SONG_BARS}, not ${bars}`
          : `the arrangement is ${bars} bars long, more than a song made from a program can be (${MAX_SONG_BARS} bars)`,
      );
    }
    host.setLength(bars);
    vm.runHost('__music_tick()');
    const failure = host.takeFailure();
    if (failure) throw failure;
    vm.runHost('__song_reports(__music_reports())');
    vm.runHost('__song_draws(_draw ~= nil or _update ~= nil or _update60 ~= nil)');
  } catch (e) {
    // A program that fails is an answer for the person who wrote it, not a crash: anything else is a bug and is thrown.
    if (e instanceof ScriptError) return { ok: false, error: errorInfo(e), output: output() };
    throw e;
  } finally {
    vm.dispose();
  }
  return { ok: true, piece: host.piece(), output: output() };
}
