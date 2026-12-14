export { SCHEMA_VERSION, SCHEMA_ID, compareVersions, migrate } from './version.js';
export type { SchemaVersion } from './version.js';
export * from './schemas/index.js';
export { parseSong, safeParseSong } from './parse.js';
export type { ParseOptions } from './parse.js';
export { validateSemantics } from './semantic.js';
export type { SemanticIssue, SemanticReport } from './semantic.js';
export {
  canonicalStringifySong,
  stableStringify,
  normalizeSong,
  normalizeBarBeatKey,
  contentHash,
} from './canonical/index.js';
export { vocalTakeFingerprint, isTakeFresh, staleLines, partStates, withLineParts, staleLineSilences, LEAD_REST_SEC, isVocalFxPlaying, lineFingerprint, sectionFingerprintForLines, SUNG_TAKE_KINDS } from './vocal-takes.js';
export { isTighteningOn, takeOutputAsHeard, vocalSwitchesAvailable, dryVocals } from './vocal-switches.js';
export * from './ace-layer.js';
export * from './vocal-fx.js';
export * from './user-audio.js';
export * from './adlibs.js';
export * from './genres.js';
export * from './section-types.js';
export * from './vocal-lanes.js';
export * from './stress.js';
export * from './lyric-lines.js';
export * from './note-levels.js';
export * from './part-notes.js';
export * from './snare-rolls.js';
export * from './pickup.js';
export * from './small-words.js';
export * from './sung-lines.js';
export * from './line-takes.js';
export { generateSongJsonSchema } from './json-schema/generate.js';
export * from './adapters/index.js';
export {
  SchemaValidationError,
  AdapterError,
  type AdapterDiagnostic,
  type AdapterDiagnostics,
  type DiagnosticSeverity,
  type DiagnosticAction,
} from './errors.js';
export { seedValue } from './seed.js';
