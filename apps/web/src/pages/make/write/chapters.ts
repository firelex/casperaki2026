// The chapters of a book in make·write, found in its plain text. A chapter heading is a line of its own:
// "Chapter <number>", optionally followed by ": <title>" (for example "Chapter 3: Into the Woods"), at the start of the
// text or after a blank line. The same convention is used when a book is imported from or exported to .docx and .pdf
// (write/files.ts), so keep the two in step.

export interface Chapter {
  /** The number in the heading, as the child wrote it. */
  readonly number: number;
  /** The words after "Chapter 3:", trimmed; '' when the heading has none. */
  readonly title: string;
  /** Where the heading line starts in the text. */
  readonly start: number;
  /** Where the chapter ends: the start of the next heading, or the end of the text. */
  readonly end: number;
}

const HEADING = /^[ \t]*chapter[ \t]+(\d+)[ \t]*(?::[ \t]*(.*?))?[ \t]*$/iu;

/** The chapters of the text, in the order they appear. */
export function findChapters(text: string): Chapter[] {
  const found: { number: number; title: string; start: number }[] = [];
  let at = 0;
  let afterBlank = true;
  for (const line of text.split('\n')) {
    const m = afterBlank ? HEADING.exec(line) : null;
    if (m) found.push({ number: Number(m[1]), title: m[2] ?? '', start: at });
    afterBlank = line.trim() === '';
    at += line.length + 1;
  }
  return found.map((c, i) => ({ ...c, end: i + 1 < found.length ? found[i + 1].start : text.length }));
}

/** The index of the chapter the caret is in, or -1 when it is before the first heading (or there is none). */
export function chapterAt(chapters: readonly Chapter[], caret: number): number {
  let index = -1;
  chapters.forEach((c, i) => {
    if (c.start <= caret) index = i;
  });
  return index;
}

/** How a chapter is named in the list: "Chapter 1: The Storm", or "Chapter 2". */
export const chapterName = (c: Chapter) => (c.title ? `Chapter ${c.number}: ${c.title}` : `Chapter ${c.number}`);

/** The text without the blank lines (and spaces on them) at its end. */
const withoutBlankEnd = (text: string) => text.replace(/\n\s*$/u, '');

/**
 * The text with the next chapter's heading added at the end, and where the caret goes: on the empty line under the
 * heading, ready to write. The next number is one more than the highest so far. A book with text but no heading yet
 * gets "Chapter 1" at the top too, since what is written so far is its first chapter.
 */
export function newChapter(text: string): { text: string; caret: number } {
  const chapters = findChapters(text);
  const base = withoutBlankEnd(text);
  if (!base.trim()) return { text: 'Chapter 1\n', caret: 'Chapter 1\n'.length };
  const top = chapters.length === 0 ? 'Chapter 1\n\n' : '';
  const next = chapters.length === 0 ? 2 : Math.max(...chapters.map((c) => c.number)) + 1;
  const out = `${top}${base}\n\nChapter ${next}\n`;
  return { text: out, caret: out.length };
}

/** Whether the chapters are numbered 1, 2, 3... in order. */
export const inOrder = (chapters: readonly Chapter[]) => chapters.every((c, i) => c.number === i + 1);

/** The text with its chapters numbered 1, 2, 3... in the order they appear; titles and everything else stay. */
export function renumber(text: string): string {
  let out = '';
  let at = 0;
  findChapters(text).forEach((c, i) => {
    const line = text.slice(c.start, text.indexOf('\n', c.start) < 0 ? text.length : text.indexOf('\n', c.start));
    const m = /^([ \t]*chapter[ \t]+)\d+/iu.exec(line);
    if (!m) throw new Error(`renumber: the heading at ${c.start} is not a chapter heading`);
    out += text.slice(at, c.start) + m[1] + String(i + 1);
    at = c.start + m[0].length;
  });
  return out + text.slice(at);
}
