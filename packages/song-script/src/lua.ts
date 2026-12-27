// A typed wrapper over the z8lua WebAssembly module (wasm/shim.cpp): PICO-8's Lua, the same Lua as the family's
// games console (casperaki64 apps/code/src/runtime/lua.ts is the console's version of this file; this one drops the
// console's PICO-8 RAM and adds the memory cap).
//
// Numbers in PICO-8's Lua are 16.16 fixed point: from -32768 to just under 32768, in steps of 1/65536. Every number
// going into Lua is checked here and refused with a clear error when it does not fit; numbers coming out are exact.
// Text crosses as UTF-8 bytes (the console uses PICO-8's own character set instead, because it draws text in its
// own font; the music app only shows text in the page).
import createModule from './wasm/z8lua.mjs';
import { ScriptError } from './errors.js';

export type LuaValue = number | string | boolean | null | { readonly kind: 'table' } | { readonly kind: 'function' } | { readonly kind: 'other' };
export type HostFn = (args: readonly LuaValue[]) => LuaValue | readonly LuaValue[] | void;

/** The functions and memory views the Emscripten build exports (wasm/build.sh, EXPORTED_FUNCTIONS). */
interface Z8Module {
  _z_init(hookEvery: number, memLimit: number): number;
  _z_register(name: number, id: number): void;
  _z_run(code: number, len: number, chunkName: number): number;
  _z_args(): number;
  _z_rets(): number;
  _z_retbuf(): number;
  _z_retbuf_size(): number;
  _z_errmsg(): number;
  _z_errmsg_len(): number;
  _z_errline(): number;
  _z_mem_used(): number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  readonly HEAPU8: Uint8Array;
  readonly HEAP32: Int32Array;
  /** Installed by LuaVM: a Lua call to a registered host function. */
  hostCall: ((id: number, nargs: number) => number) | null;
  /** Installed by LuaVM: the count hook asks whether the time limit is used up. */
  hook: (() => number) | null;
}

const VAL_SIZE = 16; // int32 type, int32 num, int32 str ptr, int32 len
const MAX_VALS = 8192;
const HOOK_EVERY = 1000; // Lua instructions between two checks of the clock

const LUA_ERRSYNTAX = 3;
const LUA_ERRMEM = 4;
/** The chunk name scripts run under (the shim's message handler looks for it to find the script's line). */
export const SCRIPT_CHUNK = '=script';
/** The chunk name music programs run under: the games console's name for a program, which the music library
 *  (music.lua) looks for to name the program's line, and the shim's message handler too. */
export const PROGRAM_CHUNK = '=cart';
const PRELUDE_CHUNK = '=prelude';
/** Calls the host makes into Lua (the music library's __music_tick and kin). */
const HOST_CHUNK = '=host';
/** The chunks whose lines are the person's own: an error there is shown with its line. */
const OWN_CHUNKS: ReadonlySet<string> = new Set([SCRIPT_CHUNK.slice(1), PROGRAM_CHUNK.slice(1)]);
/** Lua's own message when the allocator refuses to grow (the memory cap). */
const OUT_OF_MEMORY = 'not enough memory';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** A JS number as raw 16.16 bits, or an error naming the number when PICO-8's Lua cannot hold it. */
export function toFixBits(n: number): number {
  if (!Number.isFinite(n)) throw new Error(`the number ${n} cannot be passed to Lua`);
  const bits = Math.round(n * 65536);
  if (bits < -0x80000000 || bits > 0x7fffffff) {
    throw new Error(`the number ${n} is too big for Lua in this app: numbers go from -32768 to 32767`);
  }
  return bits;
}

/** Modules from finished machines, ready to be reused: one WebAssembly instance per run is wasteful. */
const SPARE: Z8Module[] = [];

export interface LuaLimits {
  /** Wall-clock time one run may take, in milliseconds. */
  readonly timeLimitMs: number;
  /** The most memory the Lua state may hold, in bytes. */
  readonly memoryLimitBytes: number;
}

export class LuaVM {
  private module: Z8Module | null;
  private readonly hosts: HostFn[] = [];
  private readonly argsPtr: number;
  private readonly retsPtr: number;
  private readonly retbuf: number;
  private readonly retbufSize: number;
  private startedAt = 0;
  /** Sticky once the time limit is used up, for the rest of the run. */
  private stalled = false;

  private constructor(m: Z8Module, private readonly limits: LuaLimits) {
    this.module = m;
    if (!Number.isInteger(limits.memoryLimitBytes) || limits.memoryLimitBytes <= 0 || limits.memoryLimitBytes > 0x7fffffff) {
      throw new Error(`the memory limit must be a whole number of bytes from 1 to 2147483647, not ${limits.memoryLimitBytes}`);
    }
    if (m._z_init(HOOK_EVERY, limits.memoryLimitBytes) !== 0) throw new Error('z8lua: could not create a Lua state');
    this.argsPtr = m._z_args();
    this.retsPtr = m._z_rets();
    this.retbuf = m._z_retbuf();
    this.retbufSize = m._z_retbuf_size();
    m.hostCall = (id, nargs) => this.dispatch(id, nargs);
    m.hook = () => this.hook();
  }

  /** The WebAssembly module; using a machine after dispose() is a bug and fails here. */
  private get m(): Z8Module {
    if (!this.module) throw new Error('this Lua machine was closed (dispose) and must not be used any more');
    return this.module;
  }

  static async create(limits: LuaLimits): Promise<LuaVM> {
    const m = SPARE.pop() ?? ((await createModule()) as Z8Module);
    return new LuaVM(m, limits);
  }

  /** Done with this machine: its module goes back for the next LuaVM.create, which starts a fresh Lua state in it. */
  dispose(): void {
    const m = this.m;
    this.module = null;
    m.hostCall = null;
    m.hook = null;
    SPARE.push(m);
  }

  /** Bytes the Lua state holds now (for tests of the memory cap). */
  memoryUsed(): number {
    return this.m._z_mem_used();
  }

  register(name: string, fn: HostFn): void {
    const id = this.hosts.length;
    this.hosts.push(fn);
    this.withCString(name, (p) => this.m._z_register(p, id));
  }

  /** Run the prelude: errors there are bugs in this package, not in a script. */
  runPrelude(code: string): void {
    this.runLibrary(code, PRELUDE_CHUNK);
  }

  /** Run a part of the preludes under its own chunk name (the music library runs as "=music", as in the console):
   *  errors there are bugs in this package, not in a script. */
  runLibrary(code: string, chunkName: string): void {
    this.startedAt = performance.now();
    this.stalled = false;
    try {
      this.runChunk(code, chunkName);
    } catch (e) {
      throw new Error(`internal: the Lua prelude ${chunkName} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Compile and run a script. Throws ScriptError on a syntax error, a runtime error or a broken limit. */
  runScript(code: string): void {
    this.startedAt = performance.now();
    this.stalled = false;
    this.runChunk(code, SCRIPT_CHUNK);
    // A script that catches the time-limit error itself (pcall at the very top) still ends here.
    if (this.stalled) throw this.timeoutError(null);
  }

  /** Compile and run a music program (chunk "=cart"). Starts the time limit, which covers the host calls that
   *  follow (runHost) until the next run. Throws ScriptError as runScript does. */
  runProgram(code: string): void {
    this.startedAt = performance.now();
    this.stalled = false;
    this.runChunk(code, PROGRAM_CHUNK);
    if (this.stalled) throw this.timeoutError(null);
  }

  /** Run a call into Lua made by the host (such as "__music_tick()") within the time limit of the program run
   *  before it. Errors are the program's (ScriptError, with its line when the error was in the program's code). */
  runHost(code: string): void {
    this.runChunk(code, HOST_CHUNK);
    if (this.stalled) throw this.timeoutError(null);
  }

  private runChunk(code: string, chunkName: string): void {
    const bytes = encoder.encode(code);
    const p = this.m._malloc(bytes.length + 1);
    try {
      this.m.HEAPU8.set(bytes, p);
      const status = this.withCString(chunkName, (n) => this.m._z_run(p, bytes.length, n));
      if (status !== 0) throw this.toError(status);
    } finally {
      this.m._free(p);
    }
  }

  private timeoutError(line: number | null): ScriptError {
    const seconds = this.limits.timeLimitMs / 1000;
    return new ScriptError('timeout', line, `the script took too long (more than ${seconds} seconds) and was stopped`);
  }

  private toError(status: number): ScriptError {
    const m = this.m;
    const raw = decoder.decode(m.HEAPU8.slice(m._z_errmsg(), m._z_errmsg() + m._z_errmsg_len()));
    const handlerLine = m._z_errline() > 0 ? m._z_errline() : null;
    // Lua puts "chunk:line: " in front of messages; only the script's own chunk gives a line worth showing.
    const prefix = /^([^:\s]+):(\d+): /.exec(raw);
    const prefixLine = prefix && OWN_CHUNKS.has(prefix[1]!) ? Number(prefix[2]) : null;
    const message = raw.replace(/^[^:\s]+:\d+: /, '');
    if (message === '__stalled') return this.timeoutError(handlerLine ?? prefixLine);
    if (status === LUA_ERRMEM || message === OUT_OF_MEMORY) {
      const mb = Math.round(this.limits.memoryLimitBytes / (1024 * 1024));
      // Lua raises "not enough memory" without running the message handler, so the line is not known.
      return new ScriptError('memory', handlerLine, `the script used more than ${mb} MB of memory and was stopped (out of memory)`);
    }
    if (status === LUA_ERRSYNTAX) return new ScriptError('syntax', prefixLine, message);
    return new ScriptError('runtime', handlerLine ?? prefixLine, message);
  }

  private hook(): number {
    if (!this.stalled && performance.now() - this.startedAt > this.limits.timeLimitMs) this.stalled = true;
    return this.stalled ? 1 : 0;
  }

  private withCString<T>(s: string, f: (p: number) => T): T {
    const bytes = encoder.encode(s);
    const p = this.m._malloc(bytes.length + 1);
    this.m.HEAPU8.set(bytes, p);
    this.m.HEAPU8[p + bytes.length] = 0;
    try {
      return f(p);
    } finally {
      this.m._free(p);
    }
  }

  private readVal(ptr: number): LuaValue {
    const h32 = this.m.HEAP32;
    const i = ptr >> 2;
    switch (h32[i]) {
      case 0: return null;
      case 1: return h32[i + 1] !== 0;
      case 2: return h32[i + 1]! / 65536;
      case 3: {
        const s = h32[i + 2]!, len = h32[i + 3]!;
        try {
          return decoder.decode(this.m.HEAPU8.subarray(s, s + len));
        } catch {
          // The text is cut in the middle of a letter (sub() counts bytes): say so instead of passing broken text.
          throw new Error('this text is not valid UTF-8 (was it cut in the middle of a letter with sub?)');
        }
      }
      case 4: return { kind: 'table' };
      case 5: return { kind: 'function' };
      default: return { kind: 'other' };
    }
  }

  private dispatch(id: number, nargs: number): number {
    // Every failure must become a Lua error: a JS exception thrown through the WebAssembly frames would skip Lua's
    // own unwinding and leave the Lua state broken. The error then stops the script with its line.
    try {
      const args: LuaValue[] = [];
      for (let i = 0; i < nargs; i++) args.push(this.readVal(this.argsPtr + i * VAL_SIZE));
      const fn = this.hosts[id];
      if (!fn) throw new Error(`internal: no host function with id ${id}`);
      const result = fn(args);
      if (result === undefined) return 0;
      const list: readonly LuaValue[] = Array.isArray(result) ? result : [result as LuaValue];
      this.writeRets(list);
      return list.length;
    } catch (e) {
      // Long messages are cut so that the message itself always fits the buffer for returned text.
      this.writeRets([(e instanceof Error ? e.message : String(e)).slice(0, 4000)]);
      return -1;
    }
  }

  private writeRets(list: readonly LuaValue[]): void {
    if (list.length > MAX_VALS) throw new Error(`too many values at once (${list.length}, the most is ${MAX_VALS})`);
    // Check and encode everything first, so a refused value leaves the buffers alone (the error message is
    // written into them next).
    const encoded = list.map((v) => {
      if (v === null) return { type: 0, num: 0 } as const;
      if (typeof v === 'boolean') return { type: 1, num: v ? 1 : 0 } as const;
      if (typeof v === 'number') return { type: 2, num: toFixBits(v) } as const;
      if (typeof v === 'string') return { type: 3, bytes: encoder.encode(v) } as const;
      throw new Error(`internal: a host function returned ${JSON.stringify(v)}, which cannot be passed to Lua`);
    });
    const total = encoded.reduce((n, e) => n + (e.type === 3 ? e.bytes.length : 0), 0);
    if (total > this.retbufSize) throw new Error(`text too long to pass to Lua (${total} bytes, the most is ${this.retbufSize})`);
    const h32 = this.m.HEAP32;
    const h8 = this.m.HEAPU8;
    let strOff = 0;
    encoded.forEach((e, n) => {
      const i = (this.retsPtr + n * VAL_SIZE) >> 2;
      h32[i] = e.type;
      if (e.type === 3) {
        h8.set(e.bytes, this.retbuf + strOff);
        h32[i + 2] = this.retbuf + strOff;
        h32[i + 3] = e.bytes.length;
        strOff += e.bytes.length;
      } else {
        h32[i + 1] = e.num;
      }
    });
  }
}
