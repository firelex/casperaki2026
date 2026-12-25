// Lua scripting for songs (docs/lua-scripting-proposal.md): small programs in PICO-8's Lua, the same Lua as the
// family's games console, that read and change a song. A run returns the whole changed song, applied by the editor as
// one replaceSong edit.
export { runScript, SCRIPT_LIMITS, type RunOptions, type RunResult } from './runner.js';
export { ScriptError, type ScriptErrorInfo, type ScriptErrorKind } from './errors.js';
export { EXAMPLE_SCRIPTS, type ExampleScript } from './examples.js';
export { handleScriptRequest, type ScriptRequest, type ScriptWorkerMessage } from './worker.js';
export { DRUM_PITCHES, MAX_ADDED_NOTES, MAX_PRINTED_LINES, type PageAction } from './session.js';
export type { LuaLimits } from './lua.js';
