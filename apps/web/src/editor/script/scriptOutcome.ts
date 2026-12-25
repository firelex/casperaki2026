// What the Script panel shows and does after a run (kept apart from the panel so it can be tested without a page).
import type { PageAction, RunResult } from '@casperaki/song-script';
import type { Song } from '@casperaki/song-schema';

export interface ScriptOutcome {
  /** The song to apply as one replaceSong edit, or null when the run changed nothing or failed. */
  readonly song: Song | null;
  /** What the script printed, in order. */
  readonly lines: readonly string[];
  /** The error, as the panel shows it ("Line 4: ..."), when the run failed. */
  readonly error?: { readonly line: number | null; readonly text: string };
  /** One sentence on what happened. */
  readonly summary: string;
  /** Play, loop or stop, once the new song is on screen. */
  readonly actions: readonly PageAction[];
}

const KIND_WORDS = {
  syntax: 'The script is not valid Lua',
  runtime: 'The script stopped',
  timeout: 'The script took too long',
  memory: 'The script ran out of memory',
  'invalid-song': 'The script made the song invalid',
} as const;

export function scriptOutcome(result: RunResult): ScriptOutcome {
  if (!result.ok) {
    const { kind, line, message } = result.error;
    const where = line === null ? '' : `Line ${line}: `;
    return {
      song: null,
      lines: result.output,
      error: { line, text: `${where}${message}` },
      summary: `${KIND_WORDS[kind]}. Nothing in the song was changed.`,
      actions: [],
    };
  }
  return {
    song: result.song,
    lines: result.output,
    summary: result.song ? 'Done. The song was changed: one undo (Ctrl+Z) takes the whole script back.' : 'Done. The script did not change the song.',
    actions: result.actions,
  };
}
