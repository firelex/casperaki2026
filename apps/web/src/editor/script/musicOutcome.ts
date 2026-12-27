// What the Script panel's "Make a song" mode shows after a run of a music program (kept apart from the panel so it
// can be tested without a page): the program's output, its error with its line, and once the song is made, what the
// song keeps of the program and what it could not keep.
import type { MusicRunResult } from '@casperaki/song-script';

import type { MusicSongReport } from '../../api/musicCode';

export interface MusicOutcome {
  /** What the program printed, in order. */
  readonly lines: readonly string[];
  /** The error, as the panel shows it ("Line 4: ..."), when the program or the song maker refused. */
  readonly error?: { readonly line: number | null; readonly text: string };
  /** What the new song keeps and what it lost (once it is made). */
  readonly report?: MusicSongReport;
  /** One sentence on what happened. */
  readonly summary: string;
}

const KIND_WORDS = {
  syntax: 'The program is not valid Lua',
  runtime: 'The program stopped',
  timeout: 'The program took too long',
  memory: 'The program ran out of memory',
  'invalid-song': 'The program made an invalid song',
} as const;

/** The run of the program, before the song is made: an error ends here. */
export function programOutcome(result: MusicRunResult): MusicOutcome {
  if (result.ok) return { lines: result.output, summary: 'The program ran. Making the song…' };
  const { kind, line, message } = result.error;
  const where = line === null ? '' : `Line ${line}: `;
  return { lines: result.output, error: { line, text: `${where}${message}` }, summary: `${KIND_WORDS[kind]}. No song was made.` };
}

/** The song maker refused the program's notes (a sentence from the brain). */
export function refusedOutcome(lines: readonly string[], message: string): MusicOutcome {
  return { lines, error: { line: null, text: message }, summary: 'The song could not be made. No song was made.' };
}

/** The song is made and open. */
export function madeOutcome(lines: readonly string[], report: MusicSongReport, title: string): MusicOutcome {
  const lost = report.lost.length === 0 ? 'nothing was lost' : `${report.lost.length} ${report.lost.length === 1 ? 'thing' : 'things'} the song could not keep (below)`;
  return { lines, report, summary: `Made the song "${title}" and opened it: ${lost}.` };
}
