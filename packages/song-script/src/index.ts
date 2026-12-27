// Lua scripting for songs (docs/lua-scripting-proposal.md): small programs in PICO-8's Lua, the same Lua as the
// family's games console, that read and change a song. A run returns the whole changed song, applied by the editor as
// one replaceSong edit.
export { runScript, SCRIPT_LIMITS, type RunOptions, type RunResult } from './runner.js';
export { ScriptError, type ScriptErrorInfo, type ScriptErrorKind } from './errors.js';
export { EXAMPLE_SCRIPTS, type ExampleScript } from './examples.js';
export { handleScriptRequest, type ScriptRequest, type ScriptWorkerMessage } from './worker.js';
export { DRUM_PITCHES, MAX_ADDED_NOTES, MAX_PRINTED_LINES, type PageAction } from './session.js';
export type { LuaLimits } from './lua.js';
export { runMusicProgram, MUSIC_LIMITS, MAX_SONG_BARS, type MusicRunOptions, type MusicRunResult } from './music/runner.js';
export { handleMusicRequest, type MusicRequest, type MusicWorkerMessage } from './music/worker.js';
export { COMMON_SOUNDS, LIBRARY_TEMPO, MAX_PIECE_NOTES, MUSIC_DRUMS } from './music/host.js';
export { MUSIC_EXAMPLES, type MusicExample } from './music/examples.js';
export { TICKS_PER_BEAT, type MusicPiece, type PieceNote, type PieceSection, type PieceSettings, type StudioSounds } from './music/piece.js';
