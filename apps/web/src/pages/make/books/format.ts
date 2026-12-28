// MAKE's books (make·music's Learn shelf): each book is a folder, content/<book>/, with book.json (its number, title,
// subtitle, blurb and cover colours) and one small text file per chapter, NN-<id>.md. A chapter starts with its details
//   ---
//   title: Notes have names
//   summary: the musical alphabet, A to G, and how it repeats
//   ---
// and then uses a few Markdown shapes only:
//   paragraphs (lines together; **bold**), "## " headings, "- " lists, "> " boxes (a tip or "Did you know?"),
//   ```abc            a score to see and hear (ABC notation, drawn and played; the notes light up as they sound)
//   ```beat           a drum grid to hear: one line per drum ("kick: x . . . x . . ."), and optionally "tempo: 96"
//                     and "steps: 4" (steps per beat, 4 by default) before them
//   ```listen effect=reverb   a before-and-after: the score (ABC) or drum grid below it, played with the effect on or
//                     off (effects: EFFECTS below; "source=beat" when the body is a drum grid)
// The writing books (make·words's shelf) have their own two kinds of example instead:
//   ```sample A story opening   a passage to read, set apart like a printed page (its line breaks kept: poems and
//                     scripts); the words after "sample" are its label (optional)
//   ```rewrite        a before-and-after of some writing: the first version, a line "---", the better version
//   # Things to try   the last section of every chapter: ideas to try at the piano, in Studio or out loud.

export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; text: string }
  | { kind: 'try'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'tip'; text: string[] }
  | { kind: 'abc'; abc: string }
  | { kind: 'beat'; beat: Beat }
  | { kind: 'listen'; effect: Effect; source: { abc: string } | { beat: Beat } }
  | { kind: 'sample'; label: string | null; lines: string[] }
  | { kind: 'rewrite'; before: string[]; after: string[] };

/** The two shelves: make·music's Learn and make·words's Learn. */
export const SHELVES = ['music', 'write'] as const;
export type Shelf = (typeof SHELVES)[number];

export const DRUMS = ['kick', 'snare', 'hat', 'open', 'clap', 'tom', 'crash'] as const;
export type Drum = (typeof DRUMS)[number];
export interface Beat {
  tempo: number;
  stepsPerBeat: number;
  /** Each drum's steps: true where it plays. All rows have the same length. */
  rows: { drum: Drum; steps: boolean[] }[];
}

/** What a "listen" example can switch on and off. */
export const EFFECTS = ['reverb', 'echo', 'bass-cut', 'treble-cut', 'pan', 'louder', 'compress', 'distort'] as const;
export type Effect = (typeof EFFECTS)[number];

export const TRY_HEADING = 'Things to try';

export interface Chapter {
  /** From the file name: NN-<id>.md. */
  id: string;
  number: number;
  title: string;
  summary: string;
  blocks: Block[];
}

export interface BookInfo {
  /** Which Learn shelf it stands on; numbered from 1 on each. */
  shelf: Shelf;
  number: number;
  title: string;
  subtitle: string;
  blurb: string;
  cover: { board: string; ink: string };
}

export interface Book extends BookInfo {
  id: string;
  chapters: Chapter[];
}

function frontMatter(lines: string[], name: string): { meta: Record<string, string>; rest: string[]; offset: number } {
  if (lines[0] !== '---') throw new Error(`${name}: must start with "---" and the chapter's title and summary`);
  const end = lines.indexOf('---', 1);
  if (end < 0) throw new Error(`${name}: the details at the top are not closed with "---"`);
  const meta: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const m = /^(title|summary): (.+)$/u.exec(line);
    if (!m) throw new Error(`${name}: unknown line in the details at the top: "${line}"`);
    if (m[1]! in meta) throw new Error(`${name}: "${m[1]}" twice in the details at the top`);
    meta[m[1]!] = m[2]!.trim();
  }
  for (const k of ['title', 'summary']) if (!meta[k]) throw new Error(`${name}: no "${k}" in the details at the top`);
  return { meta, rest: lines.slice(end + 1), offset: end + 1 };
}

export function parseBeat(lines: string[], name: string): Beat {
  let tempo = 100;
  let stepsPerBeat = 4;
  const rows: Beat['rows'] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([a-z]+):\s*(.+)$/u.exec(line);
    if (!m) throw new Error(`${name}: a drum grid line must be "drum: x . . ." (or tempo: / steps:), not "${line}"`);
    const [, key, value] = m as unknown as [string, string, string];
    if (key === 'tempo') {
      tempo = Number(value);
      if (!Number.isInteger(tempo) || tempo < 40 || tempo > 200) throw new Error(`${name}: tempo must be a whole number from 40 to 200, not "${value}"`);
    } else if (key === 'steps') {
      stepsPerBeat = Number(value);
      if (![2, 3, 4].includes(stepsPerBeat)) throw new Error(`${name}: steps (per beat) must be 2, 3 or 4, not "${value}"`);
    } else {
      if (!(DRUMS as readonly string[]).includes(key)) throw new Error(`${name}: no drum called "${key}" (drums: ${DRUMS.join(', ')})`);
      const cells = value.split(/\s+/u).filter((c) => c !== '|');
      for (const c of cells) if (c !== 'x' && c !== '.') throw new Error(`${name}: a drum grid cell is "x" (plays) or "." (rest), not "${c}"`);
      rows.push({ drum: key as Drum, steps: cells.map((c) => c === 'x') });
    }
  }
  if (!rows.length) throw new Error(`${name}: a drum grid needs at least one drum line`);
  const n = rows[0]!.steps.length;
  for (const r of rows) if (r.steps.length !== n) throw new Error(`${name}: every drum line needs the same number of steps (${rows[0]!.drum} has ${n}, ${r.drum} has ${r.steps.length})`);
  if (n % stepsPerBeat !== 0) throw new Error(`${name}: ${n} steps do not make whole beats of ${stepsPerBeat} steps`);
  return { tempo, stepsPerBeat, rows };
}

export function parseChapter(md: string, name: string): Omit<Chapter, 'id' | 'number'> {
  const { meta, rest: lines, offset } = frontMatter(md.replace(/\r/gu, '').split('\n'), name);
  const blocks: Block[] = [];
  let para: string[] = [];
  let tip: string[] | null = null;
  let list: string[] | null = null;
  let inTry = false;
  let tries = 0;
  const flush = () => {
    if (para.length) blocks.push(inTry ? { kind: 'try', text: para.join(' ') } : { kind: 'p', text: para.join(' ') });
    para = [];
    if (tip) blocks.push({ kind: 'tip', text: tip });
    tip = null;
    if (list) blocks.push({ kind: 'list', items: list });
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^```(\w+)(.*)$/u.exec(line);
    if (fence) {
      flush();
      const end = lines.indexOf('```', i + 1);
      if (end < 0) throw new Error(`${name}: an example opened at line ${offset + i + 1} is not closed with \`\`\``);
      const body = lines.slice(i + 1, end);
      const kind = fence[1]!;
      const where = `${name} line ${offset + i + 1}`;
      if (kind === 'sample') {
        const label = fence[2]!.trim();
        const sampleLines = trimBlank(body);
        if (!sampleLines.length) throw new Error(`${where}: a sample is empty`);
        blocks.push({ kind: 'sample', label: label || null, lines: sampleLines });
        i = end;
        continue;
      }
      if (kind === 'rewrite') {
        if (fence[2]!.trim()) throw new Error(`${where}: a rewrite takes no label`);
        const cut = body.indexOf('---');
        if (cut < 0 || body.indexOf('---', cut + 1) >= 0) throw new Error(`${where}: a rewrite is the first version, one line "---", then the better version`);
        const before = trimBlank(body.slice(0, cut));
        const after = trimBlank(body.slice(cut + 1));
        if (!before.length || !after.length) throw new Error(`${where}: a rewrite needs both versions`);
        blocks.push({ kind: 'rewrite', before, after });
        i = end;
        continue;
      }
      const opts = Object.fromEntries(fence[2]!.trim().split(/\s+/u).filter(Boolean).map((o) => o.split('=') as [string, string]));
      if (kind === 'abc') {
        if (Object.keys(opts).length) throw new Error(`${where}: an abc example takes no options`);
        blocks.push({ kind: 'abc', abc: body.join('\n') });
      } else if (kind === 'beat') {
        if (Object.keys(opts).length) throw new Error(`${where}: a beat example takes no options`);
        blocks.push({ kind: 'beat', beat: parseBeat(body, where) });
      } else if (kind === 'listen') {
        const effect = opts.effect;
        if (!effect || !(EFFECTS as readonly string[]).includes(effect)) throw new Error(`${where}: a listen example needs effect=<one of ${EFFECTS.join(', ')}>`);
        const source = opts.source ?? 'abc';
        if (source !== 'abc' && source !== 'beat') throw new Error(`${where}: source must be abc or beat, not "${source}"`);
        for (const k of Object.keys(opts)) if (k !== 'effect' && k !== 'source') throw new Error(`${where}: unknown option "${k}"`);
        blocks.push({ kind: 'listen', effect: effect as Effect, source: source === 'beat' ? { beat: parseBeat(body, where) } : { abc: body.join('\n') } });
      } else throw new Error(`${where}: unknown kind of example "${kind}" (abc, beat, listen, sample or rewrite)`);
      i = end;
      continue;
    }
    if (line.startsWith('# ')) {
      flush();
      if (line.slice(2).trim() !== TRY_HEADING) throw new Error(`${name}: the only "# " heading is "# ${TRY_HEADING}", not "${line}"`);
      tries++;
      inTry = true;
      blocks.push({ kind: 'h', text: TRY_HEADING });
    } else if (line.startsWith('## ')) {
      flush();
      if (inTry) throw new Error(`${name}: "# ${TRY_HEADING}" must be the last section`);
      blocks.push({ kind: 'h', text: line.slice(3).trim() });
    } else if (line.startsWith('> ')) {
      if (!tip) flush();
      (tip ??= []).push(line.slice(2));
    } else if (line.startsWith('- ')) {
      if (!list) flush();
      (list ??= []).push(line.slice(2));
    } else if (line.trim() === '') flush();
    else {
      if (list || tip) flush();
      para.push(line.trim());
    }
  }
  flush();
  if (tries !== 1) throw new Error(`${name}: needs exactly one "# ${TRY_HEADING}" section, at the end (it has ${tries})`);
  if (/(^|[^*])\*[^*\s][^*]*\*(?!\*)/u.test(md.replace(/```[\s\S]*?```/gu, ''))) throw new Error(`${name}: no italics (*like this*): use **bold** or quotes`);
  return { title: meta.title!, summary: meta.summary!, blocks };
}

/** Lines without the blank ones at the start and end. */
function trimBlank(lines: string[]): string[] {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a]!.trim()) a++;
  while (b > a && !lines[b - 1]!.trim()) b--;
  return lines.slice(a, b);
}

const COLOUR = /^#[0-9a-f]{6}$/u;

export function parseBookInfo(json: unknown, name: string): BookInfo {
  if (typeof json !== 'object' || json === null) throw new Error(`${name}: not an object`);
  const j = json as Record<string, unknown>;
  for (const k of Object.keys(j)) if (!['shelf', 'number', 'title', 'subtitle', 'blurb', 'cover'].includes(k)) throw new Error(`${name}: unknown key "${k}"`);
  if (!(SHELVES as readonly unknown[]).includes(j.shelf)) throw new Error(`${name}: "shelf" must be ${SHELVES.map((x) => `"${x}"`).join(' or ')}`);
  const text = (k: string) => {
    if (typeof j[k] !== 'string' || !(j[k] as string).trim()) throw new Error(`${name}: "${k}" must be text`);
    return j[k] as string;
  };
  if (!Number.isInteger(j.number)) throw new Error(`${name}: "number" must be a whole number`);
  const cover = j.cover as Record<string, unknown> | undefined;
  if (!cover || !COLOUR.test(String(cover.board)) || !COLOUR.test(String(cover.ink))) throw new Error(`${name}: "cover" must be { "board": "#rrggbb", "ink": "#rrggbb" }`);
  return { shelf: j.shelf as Shelf, number: j.number as number, title: text('title'), subtitle: text('subtitle'), blurb: text('blurb'), cover: { board: String(cover.board), ink: String(cover.ink) } };
}

/** A book from its folder's files: book.json's text and each chapter file's name and text. */
export function makeBook(id: string, bookJson: string, chapterFiles: Record<string, string>): Book {
  const info = parseBookInfo(JSON.parse(bookJson), `${id}/book.json`);
  const chapters = Object.entries(chapterFiles)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, md], i) => {
      const m = /^(\d\d)-([a-z0-9-]+)\.md$/u.exec(file);
      if (!m) throw new Error(`${id}/${file}: a chapter file is named NN-<id>.md`);
      if (Number(m[1]) !== i + 1) throw new Error(`${id}/${file}: chapter ${i + 1} expected here (the chapters are numbered 01, 02, ... with no gaps)`);
      return { id: m[2]!, number: i + 1, ...parseChapter(md, `${id}/${file}`) };
    });
  if (!chapters.length) throw new Error(`${id}: a book needs at least one chapter`);
  return { id, ...info, chapters };
}

/** Builds the books from files keyed "./content/<book>/<file>"; on each shelf, a book's number orders it. */
export function booksFrom(jsonFiles: Record<string, string>, chapterFiles: Record<string, string>): Book[] {
  const books = Object.entries(jsonFiles).map(([path, json]) => {
    const id = /^\.\/content\/([a-z0-9-]+)\/book\.json$/u.exec(path)?.[1];
    if (!id) throw new Error(`MAKE's books: a book folder is named in lower case letters, digits and dashes: ${path}`);
    const chapters = Object.fromEntries(
      Object.entries(chapterFiles)
        .filter(([p]) => p.startsWith(`./content/${id}/`))
        .map(([p, md]) => [p.slice(`./content/${id}/`.length), md]),
    );
    return makeBook(id, json, chapters);
  });
  for (const p of Object.keys(chapterFiles)) {
    const folder = /^\.\/content\/([^/]+)\//u.exec(p)?.[1];
    if (!books.some((b) => b.id === folder)) throw new Error(`MAKE's books: ${p} is in a folder without a book.json`);
  }
  books.sort((a, b) => a.shelf.localeCompare(b.shelf) || a.number - b.number);
  for (let i = 1; i < books.length; i++) {
    const [p, b] = [books[i - 1]!, books[i]!];
    if (p.shelf === b.shelf && p.number === b.number) throw new Error(`MAKE's books: two books on the ${b.shelf} shelf are number ${b.number}`);
  }
  return books;
}
