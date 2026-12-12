// Sub-phrases (docs/superpowers/specs/2026-12-05-phrase-endings-and-sub-phrases-design.md): the lyric writer puts " / "
// between the parts of a line a singer sings in one breath ("I was wrong / a thousand ways"). In songs made with
// phrasing, a note held 1.5 beats or more, or a rest of half a beat or more, falls only at the end of a sub-phrase (or
// at a comma or dash, or the line's end). The marks are stored apart from the words, in params[SUB_PHRASES_PARAM], so
// display, singing, video and rap never see them.

import { z } from 'zod';

import { wordsOf } from './written-lyrics.js';

export const SUB_PHRASES_PARAM = 'subPhrases';

/** One line's marks: its word count when marked (wordsOf), and the words (0-based) a sub-phrase ends after. */
export interface LineMarks {
  readonly words: number;
  readonly breaks: readonly number[];
}
/** By part (verse, chorus …, or a section's own name), by line. */
export type SubPhrases = Readonly<Record<string, readonly LineMarks[]>>;

const MARK = '/';

/** The line without its marks, and the words a sub-phrase ends after. A mark at the line's start or end, or two in a
 *  row, is an error. */
export function splitMarks(line: string): { text: string; breaks: number[] } {
  const parts = line.split(MARK).map((p) => p.trim());
  if (parts.length === 1) return { text: parts[0]!, breaks: [] };
  if (parts[0] === '') throw new Error(`sub-phrases: the line "${line}" starts with a "${MARK}"`);
  if (parts.at(-1) === '') throw new Error(`sub-phrases: the line "${line}" ends with a "${MARK}"`);
  if (parts.some((p) => p === '' || wordsOf(p).length === 0)) throw new Error(`sub-phrases: the line "${line}" has two "${MARK}" in a row`);
  const breaks: number[] = [];
  let words = 0;
  for (const p of parts.slice(0, -1)) {
    words += wordsOf(p).length;
    breaks.push(words - 1);
  }
  return { text: parts.join(' '), breaks };
}

export const hasMarks = (line: string): boolean => line.includes(MARK);

/** The line with its marks written in (" / " after each word a sub-phrase ends after): splitMarks the other way round.
 *  Throws when the marks do not fit the line (a break past its words, or after its last word). */
export function withMarks(line: string, breaks: readonly number[]): string {
  if (breaks.length === 0) return line;
  const tokens = line.trim().split(/\s+/u);
  const out: string[] = [];
  let words = 0;
  for (const t of tokens) {
    out.push(t);
    const n = wordsOf(t).length;
    words += n;
    if (n > 0 && breaks.includes(words - 1)) out.push(MARK);
  }
  const marked = out.join(' ');
  const back = splitMarks(marked);
  if (back.text !== tokens.join(' ') || back.breaks.join() !== [...breaks].join()) {
    throw new Error(`sub-phrases: the marks after words ${breaks.join(', ')} do not fit the line "${line}"`);
  }
  return marked;
}

/** The stored marks of a part's lines; a line whose word count changed since it was marked has none. */
export function marksOf(stored: SubPhrases | undefined, part: string, lines: readonly string[]): number[][] {
  const marks = stored?.[part];
  return lines.map((line, i) => {
    const m = marks?.[i];
    return m && m.words === wordsOf(line).length ? [...m.breaks] : [];
  });
}

const SubPhrasesSchema = z.record(z.string(), z.array(z.object({ words: z.number().int().positive(), breaks: z.array(z.number().int().nonnegative()) }).strict()));

/** The song's stored marks (params[SUB_PHRASES_PARAM]); none stored is none. */
export function subPhrasesOf(params: Readonly<Record<string, unknown>> | undefined): SubPhrases | undefined {
  const raw = params?.[SUB_PHRASES_PARAM];
  if (raw === undefined) return undefined;
  const parsed = SubPhrasesSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`sub-phrases: the song's stored marks are malformed: ${parsed.error.message}`);
  return parsed.data;
}
