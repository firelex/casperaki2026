// Errors from a script run, with what kind of failure it was and the script line where it happened (when known).

export type ScriptErrorKind =
  /** The script is not valid Lua: it could not be read at all. */
  | 'syntax'
  /** The script stopped with an error while it ran (a mistake in the script or a refused song change). */
  | 'runtime'
  /** The script ran longer than the time limit. */
  | 'timeout'
  /** The script used more memory than the memory limit. */
  | 'memory'
  /** The script finished, but the song it left behind is not a valid song. */
  | 'invalid-song';

export class ScriptError extends Error {
  constructor(
    readonly kind: ScriptErrorKind,
    /** The line of the script (counting from 1), or null when no line belongs to the error. */
    readonly line: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'ScriptError';
  }
}

/** The plain form of a ScriptError, as it crosses from the Web Worker to the page. */
export interface ScriptErrorInfo {
  readonly kind: ScriptErrorKind;
  readonly line: number | null;
  readonly message: string;
}

export function errorInfo(e: ScriptError): ScriptErrorInfo {
  return { kind: e.kind, line: e.line, message: e.message };
}
