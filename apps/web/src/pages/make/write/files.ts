/**
 * Import and export for make·write: a piece to and from a file, all in the browser (nothing is sent anywhere).
 *
 *   .txt       the title on top (underlined with "="), a blank line, then the text exactly as written. A script's .txt
 *              is its Fountain text, like .fountain.
 *   .fountain  a script's Fountain text (write/script.ts) under a Fountain title page ("Title: ...").
 *   .docx      written with `docx` (MIT), read with `mammoth` (BSD-2-Clause).
 *   .pdf       written with `jspdf` (MIT; its built-in Times and Courier, so no font files), read with `pdfjs-dist`
 *              (Apache-2.0).
 * The libraries are loaded only when a file is made or opened (dynamic import), so the page itself stays as light.
 *
 * A .txt or .fountain written here and opened again gives back the same title and text. A .docx keeps paragraphs and
 * headings; a PDF has no paragraphs, only lines on pages, so they are guessed (fromPdfLines says how).
 *
 * Books' chapter headings follow write/chapters.ts (findChapters): a line of its own, "Chapter <number>" with an
 * optional ": <title>", at the start of the text or after a blank line.
 */
import type { WriteKind } from '../programs';
import { findChapters } from './chapters';
import { parseScript, serializeScript, type Kind, type ScriptElement } from './script';

export type FileFormat = 'txt' | 'fountain' | 'docx' | 'pdf';

/** What a piece is made of, for a file: its kind, its title (never empty: the caller names an untitled piece) and text. */
export interface PieceForFile {
  readonly kind: WriteKind;
  readonly title: string;
  readonly text: string;
}

/** What comes out of a file: the new piece's title and text. */
export interface Imported {
  readonly title: string;
  readonly text: string;
}

/** A file that cannot be opened or made, with a message for the child that says why. */
export class FileProblem extends Error {
  override name = 'FileProblem';
}

const MB = 1024 * 1024;
/** The biggest files opened: text files 2 MB; Word and PDF files 10 MB (they carry pictures and fonts, which are skipped). */
export const LIMITS = { textBytes: 2 * MB, packedBytes: 10 * MB, characters: 200_000 } as const;

// ---- Names ----

const EXT: Record<FileFormat, string> = { txt: '.txt', fountain: '.fountain', docx: '.docx', pdf: '.pdf' };

/** The choices of the Export button for a kind of piece. */
export function exportChoices(kind: WriteKind): { format: FileFormat; label: string }[] {
  const all: { format: FileFormat; label: string }[] = [
    { format: 'txt', label: 'Text (.txt)' },
    { format: 'docx', label: 'Word (.docx)' },
    { format: 'pdf', label: 'PDF (.pdf)' },
  ];
  return kind === 'scripts' ? [...all, { format: 'fountain', label: 'Fountain (.fountain)' }] : all;
}

/** The file picker's accept list for a kind of piece. */
export const acceptFor = (kind: WriteKind) => (kind === 'scripts' ? '.txt,.docx,.pdf,.fountain' : '.txt,.docx,.pdf');

/** The format of a file to open, from its name; a FileProblem when this tab does not open that kind of file. */
export function formatOf(fileName: string, kind: WriteKind): FileFormat {
  const ext = /\.([^.]+)$/u.exec(fileName)?.[1].toLowerCase();
  if (ext === 'txt' || ext === 'docx' || ext === 'pdf') return ext;
  if (ext === 'fountain' && kind === 'scripts') return 'fountain';
  if (ext === 'doc') throw new FileProblem('That is an old Word file (.doc). Open it in Word and save it as .docx, then try again.');
  const can = kind === 'scripts' ? '.txt, .docx, .pdf and .fountain' : '.txt, .docx and .pdf';
  throw new FileProblem(`I can open ${can} files here, not this one.`);
}

/** A file's name without its extension, as a title. */
export const titleFromFileName = (fileName: string) => fileName.replace(/\.[^.]*$/u, '').trim();

/** The name of the downloaded file: the title, without the characters computers do not allow in file names. */
export function fileNameFor(title: string, format: FileFormat): string {
  const safe = title
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^\.+/u, '')
    .slice(0, 100)
    .trim();
  if (!safe) throw new Error(`fileNameFor: the title "${title}" leaves nothing to name the file with`);
  return safe + EXT[format];
}

// ---- Text and checks shared by every format ----

const unixLines = (text: string) => text.replace(/^﻿/u, '').replace(/\r\n?/gu, '\n');

function checked(imported: Imported, format: FileFormat): Imported {
  if (imported.text.length > LIMITS.characters) {
    throw new FileProblem(
      `That file has ${imported.text.length.toLocaleString('en-GB')} characters of text. I can open up to ${LIMITS.characters.toLocaleString('en-GB')}.`,
    );
  }
  if (imported.text.trim() === '') {
    throw new FileProblem(
      format === 'pdf'
        ? 'I could not find any text in that PDF. It may be a scan (pictures of pages), which has no letters I can read.'
        : 'There is no text in that file.',
    );
  }
  return imported;
}

/** A chapter heading written another way ("Chapter 3 - Night", "CHAPTER 3. Night") as the books' rule writes it. */
function chapterLine(line: string): string {
  const m = /^\s*chapter\s+(\d+)\s*(?:[:.\-–—]\s*(.*?))?\s*$/iu.exec(line);
  if (!m) return line;
  return m[2] ? `Chapter ${m[1]}: ${m[2]}` : `Chapter ${m[1]}`;
}

const isChapterHeading = (line: string) => findChapters(line).length === 1;

/** The paragraphs of a text (blank lines between them), each a list of its lines. */
const paragraphs = (text: string) =>
  text
    .split(/\n[ \t]*\n/u)
    .map((p) => p.replace(/^\n+|\n+$/gu, ''))
    .filter((p) => p.trim() !== '')
    .map((p) => p.split('\n'));

// ---- .txt and .fountain ----

const FOUNTAIN_KEYS = /^(title|credit|authors?|source|draft date|date|contact|copyright|notes|revision)\s*:/iu;

/** A piece as a .txt (or, for a script, as .fountain: the same text). */
export function toTxt(piece: PieceForFile): string {
  if (piece.kind === 'scripts') return `Title: ${piece.title}\n\n${piece.text}`;
  return `${piece.title}\n${'='.repeat(Math.max(3, [...piece.title].length))}\n\n${piece.text}`;
}

/**
 * A .txt or .fountain as a piece. A title on top ("=" under it, or a Fountain title page for a script) is the title,
 * else the file name is. The rest is the text exactly as it is (only Windows line ends become plain ones).
 */
export function fromTxt(content: string, kind: WriteKind, fileName: string): Imported {
  const text = unixLines(content);
  if (kind === 'scripts') {
    const end = text.indexOf('\n\n');
    const head = end < 0 ? text : text.slice(0, end);
    if (FOUNTAIN_KEYS.test(head)) {
      // A title page: "Key: value" lines (a value may go on under its key, indented); "Title" is the piece's title.
      const lines = head.split('\n');
      const at = lines.findIndex((l) => /^title\s*:/iu.test(l));
      let title = '';
      if (at >= 0) {
        const more = [];
        for (let i = at + 1; i < lines.length && /^(\t| {3,})/u.test(lines[i]); i++) more.push(lines[i].trim());
        title = [lines[at].replace(/^title\s*:/iu, '').trim(), ...more].filter(Boolean).join(' ');
      }
      return checked({ title: title || titleFromFileName(fileName), text: end < 0 ? '' : text.slice(end + 2) }, 'fountain');
    }
    return checked({ title: titleFromFileName(fileName), text }, 'fountain');
  }
  const m = /^([^\n]+)\n=+[ \t]*\n(?:[ \t]*\n)?/u.exec(text);
  if (m && m[1].trim()) return checked({ title: m[1].trim(), text: text.slice(m[0].length) }, 'txt');
  return checked({ title: titleFromFileName(fileName), text }, 'txt');
}

// ---- .docx ----

/** The script elements' paragraph styles in the .docx written here (their names in Word, as on the script page), and
 * how mammoth reads them back. */
const SCRIPT_STYLES: Record<Kind, string> = {
  scene: 'Scene Heading',
  action: 'Scene Description',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
};

/** mammoth's options for reading a .docx: the Title style and the script styles marked, empty paragraphs kept. */
export const DOCX_READ_OPTIONS = {
  ignoreEmptyParagraphs: false,
  styleMap: [
    "p[style-name='Title'] => h1.title:fresh",
    ...Object.entries(SCRIPT_STYLES).map(([kind, name]) => `p[style-name='${name}'] => p.${kind}:fresh`),
  ],
};

interface Block {
  /** p, h1 ... h6 or li. */
  tag: string;
  cls: string;
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    const named = ENTITIES[e.toLowerCase()];
    if (named === undefined) throw new Error(`docx: the HTML from mammoth has an entity it should not: ${whole}`);
    return named;
  });

/** mammoth's HTML as blocks of text: paragraphs, headings and list items; a line break inside one is "\n". */
export function htmlBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  const flush = (keepEmpty: boolean) => {
    if (open) {
      const text = open.text.trim();
      if (text !== '' || keepEmpty) blocks.push({ ...open, text });
    }
    open = null;
  };
  const re = /<(\/?)([a-z][a-z0-9]*)([^>]*)>|([^<]+)/giu;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const [, closing, rawTag, attrs, text] = m;
    if (text !== undefined) {
      if (!open) open = { tag: 'p', cls: '', text: '' };
      open.text += decode(text);
      continue;
    }
    const tag = rawTag.toLowerCase();
    if (tag === 'br') {
      if (!open) open = { tag: 'p', cls: '', text: '' };
      open.text += '\n';
    } else if (/^(p|h[1-6]|li|td|th)$/u.test(tag)) {
      flush(closing === '/' && tag === 'p');
      if (!closing) open = { tag, cls: /class="([^"]*)"/u.exec(attrs)?.[1] ?? '', text: '' };
    }
  }
  flush(false);
  return blocks;
}

const isCaps = (s: string) => /\p{L}/u.test(s) && s === s.toUpperCase();

/** Script elements from blocks: the script styles give each kind; plain paragraphs are read like a screenplay. */
function scriptFromBlocks(blocks: Block[]): ScriptElement[] {
  const out: ScriptElement[] = [];
  for (const b of blocks) {
    const text = b.text.trim();
    if (text === '') continue;
    const prev = out[out.length - 1]?.kind;
    if (b.cls in SCRIPT_STYLES) {
      const kind = b.cls as Kind;
      out.push({ kind, text: kind === 'parenthetical' ? text.replace(/^\(|\)$/gu, '') : text });
      continue;
    }
    const alone = parseScript(text.replace(/\n/gu, ' '))[0].kind;
    if (alone === 'scene' || alone === 'transition') out.push({ kind: alone, text });
    else if (/^\(.*\)$/su.test(text) && (prev === 'character' || prev === 'dialogue')) out.push({ kind: 'parenthetical', text: text.slice(1, -1) });
    else if (prev === 'character' || prev === 'parenthetical') out.push({ kind: 'dialogue', text });
    else if (b.tag === 'p' && !text.includes('\n') && isCaps(text.split('(')[0]) && text.length <= 40) out.push({ kind: 'character', text });
    else out.push({ kind: 'action', text });
  }
  return out;
}

/**
 * A .docx (as mammoth's HTML, read with DOCX_READ_OPTIONS) as a piece. The title is the paragraph in Word's Title
 * style, or a heading before any other text; else the file name. Stories and books: one paragraph per paragraph and
 * heading ("Chapter 3 - Night" written as "Chapter 3: Night"). Poems: if the paragraphs have line breaks in them, each
 * is a stanza; else each paragraph is a line and an empty paragraph ends a stanza. Scripts: see scriptFromBlocks.
 */
export function fromDocxHtml(html: string, kind: WriteKind, fileName: string): Imported {
  const blocks = htmlBlocks(html);
  const first = blocks.findIndex((b) => b.text !== '');
  let title = titleFromFileName(fileName);
  if (first >= 0) {
    const b = blocks[first];
    if (b.cls === 'title' || (/^h[1-6]$/u.test(b.tag) && !isChapterHeading(chapterLine(b.text)) && !b.text.includes('\n'))) {
      title = b.text.trim();
      blocks.splice(first, 1);
    }
  }
  if (kind === 'scripts') return checked({ title, text: serializeScript(scriptFromBlocks(blocks)) }, 'docx');
  if (kind === 'poems') {
    if (blocks.some((b) => b.text.includes('\n'))) {
      return checked({ title, text: blocks.filter((b) => b.text !== '').map((b) => b.text).join('\n\n') }, 'docx');
    }
    const stanzas: string[][] = [[]];
    for (const b of blocks) {
      if (b.text === '' || /^h[1-6]$/u.test(b.tag)) stanzas.push([]);
      if (b.text !== '') stanzas[stanzas.length - 1].push(b.text);
      if (/^h[1-6]$/u.test(b.tag)) stanzas.push([]);
    }
    return checked({ title, text: stanzas.filter((s) => s.length).map((s) => s.join('\n')).join('\n\n') }, 'docx');
  }
  const text = blocks
    .filter((b) => b.text !== '')
    .map((b) => (/^h[1-6]$/u.test(b.tag) ? chapterLine(b.text) : b.text))
    .join('\n\n');
  return checked({ title, text }, 'docx');
}

/** A piece as a .docx file. */
export async function toDocx(piece: PieceForFile): Promise<ArrayBuffer> {
  const { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx');
  const runs = (lines: string[]) => lines.map((line, i) => new TextRun({ text: line, break: i > 0 ? 1 : undefined }));
  const inch = 1440;

  if (piece.kind === 'scripts') {
    const font = 'Courier New';
    const size = 24;
    const style = (kind: Kind, indent: { left?: number; right?: number }, before: boolean, extra: object = {}) => ({
      id: SCRIPT_STYLES[kind].replace(/ /gu, ''),
      name: SCRIPT_STYLES[kind],
      basedOn: 'Normal',
      next: 'Normal',
      quickFormat: true,
      run: { font, size },
      paragraph: { indent, spacing: { before: before ? 240 : 0, after: 0, line: 240 }, ...extra },
    });
    const children = [
      new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, spacing: { before: 3 * inch }, children: [new TextRun(piece.title)] }),
      ...parseScript(piece.text)
        .filter((e) => e.text.trim() !== '')
        .map((e, i) => {
          const lines = (e.kind === 'parenthetical' ? `(${e.text})` : e.text).split('\n');
          return new Paragraph({ style: SCRIPT_STYLES[e.kind].replace(/ /gu, ''), pageBreakBefore: i === 0, children: runs(lines) });
        }),
    ];
    const doc = new Document({
      title: piece.title,
      styles: {
        default: { document: { run: { font, size } }, title: { run: { font, size, bold: true, allCaps: true, color: '000000' } } },
        paragraphStyles: [
          style('scene', {}, true, { keepNext: true }),
          style('action', {}, true),
          style('character', { left: 2.2 * inch }, true, { keepNext: true }),
          style('parenthetical', { left: 1.6 * inch, right: 1.9 * inch }, false, { keepNext: true }),
          style('dialogue', { left: 1.0 * inch, right: 1.5 * inch }, false),
          style('transition', {}, true, { alignment: AlignmentType.RIGHT }),
        ],
      },
      sections: [{ properties: { page: { margin: { top: inch, bottom: inch, left: 1.5 * inch, right: inch } } }, children }],
    });
    return Packer.toArrayBuffer(doc);
  }

  const font = 'Times New Roman';
  const children = [new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, children: [new TextRun(piece.title)] })];
  if (piece.kind === 'poems') {
    paragraphs(piece.text).forEach((lines, i) => {
      if (i > 0) children.push(new Paragraph({ children: [] }));
      for (const line of lines) children.push(new Paragraph({ children: [new TextRun(line)] }));
    });
  } else {
    for (const lines of paragraphs(piece.text)) {
      if (piece.kind === 'books' && isChapterHeading(lines[0])) {
        children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, children: [new TextRun(lines[0].trim())] }));
        if (lines.length > 1) children.push(new Paragraph({ children: runs(lines.slice(1)) }));
      } else {
        children.push(new Paragraph({ children: runs(lines) }));
      }
    }
  }
  const poem = piece.kind === 'poems';
  const doc = new Document({
    title: piece.title,
    styles: {
      default: {
        document: { run: { font, size: 24 }, paragraph: { spacing: { after: poem ? 0 : 160, line: poem ? 276 : 320 } } },
        title: { run: { font, size: 44, bold: true, color: '000000' }, paragraph: { spacing: { after: 480 } } },
        heading1: { run: { font, size: 32, bold: true, color: '000000' }, paragraph: { spacing: { after: 360 } } },
      },
    },
    sections: [{ properties: { page: { margin: { top: inch, bottom: inch, left: 1.25 * inch, right: 1.25 * inch } } }, children }],
  });
  return Packer.toArrayBuffer(doc);
}

// ---- .pdf ----

/** One line of text on a PDF page: where it starts (x from the left, y from the bottom) and its size, in points. */
export interface PdfLine {
  text: string;
  x: number;
  y: number;
  size: number;
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

/** The lines of each page of a PDF, as pdf.js reads its text (a PDF has no paragraphs, only text placed on pages). */
export async function pdfLines(data: ArrayBuffer, pdfjs: PdfJs): Promise<PdfLine[][]> {
  let pdf;
  try {
    pdf = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 }).promise;
  } catch (err) {
    if (err instanceof Error && err.name === 'PasswordException') throw new FileProblem('That PDF is locked with a password, so I cannot open it.');
    if (err instanceof Error && err.name === 'InvalidPDFException') throw new FileProblem('That file is not a PDF I can read. It may be damaged.');
    throw err;
  }
  const pages: PdfLine[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    const lines: PdfLine[] = [];
    let line: PdfLine | null = null;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const [, , , d, x, y] = item.transform as number[];
      const size = Math.abs(d) || item.height;
      if (line && Math.abs(line.y - y) > size * 0.5) {
        lines.push(line);
        line = null;
      }
      if (item.str !== '') {
        if (line) line.text += item.str;
        else if (item.str.trim() !== '') line = { text: item.str, x, y, size };
      }
      if (item.hasEOL && line) {
        lines.push(line);
        line = null;
      }
    }
    if (line) lines.push(line);
    pages.push(lines.map((l) => ({ ...l, text: l.text.replace(/\s+/gu, ' ').trim() })).filter((l) => l.text !== ''));
  }
  return pages;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Two lines of a paragraph as one: with a space, or none after a word broken with a hyphen ("some-" "thing"). */
const joinLines = (a: string, b: string) => (/\p{L}-$/u.test(a) ? a + b : `${a} ${b}`);

/**
 * A PDF's lines as a piece. PDF text has no paragraphs, so they are guessed, page by page:
 *   - a page number alone on the first or last line of a page is left out;
 *   - a new paragraph (or stanza) starts where the gap above a line is clearly bigger (by a third) than the smallest
 *     gap between lines on that page (or than two lines, when every line is a paragraph of its own), or (stories and books) where a line starts further right than the page's usual left edge (a
 *     first-line indent);
 *   - a chapter heading ("Chapter 3: Night") is always a paragraph of its own;
 *   - the lines of a paragraph are joined with spaces; poems keep each line; scripts keep a character's name and a
 *     parenthetical on lines of their own and join the rest;
 *   - a paragraph at the end of a page that does not end a sentence goes on with the first one on the next page.
 * The title is the first line of the first page when it is set bigger than the text, or is alone on its page (a title
 * page); else the file name.
 */
export function fromPdfLines(pages: PdfLine[][], kind: WriteKind, fileName: string): Imported {
  const all = pages.map((lines) => lines.filter((l, i) => !((i === 0 || i === lines.length - 1) && /^(page )?\d+\.?$/iu.test(l.text))));
  let title = titleFromFileName(fileName);
  const firstPage = all.find((p) => p.length);
  const rest = all.flat().slice(1);
  if (firstPage && rest.length) {
    if (firstPage.length === 1 || firstPage[0].size > median(rest.map((l) => l.size)) * 1.2) {
      title = firstPage[0].text;
      firstPage.shift();
    }
  }

  const blocks: string[][] = [];
  let carry = false;
  for (const lines of all) {
    if (!lines.length) continue;
    const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0);
    // The usual gap: the smallest on the page (the lines inside a paragraph), at most two lines of the text's size.
    const usual = gaps.length ? Math.min(...gaps, median(lines.map((l) => l.size)) * 2) : Infinity;
    const left = Math.min(...lines.map((l) => l.x));
    lines.forEach((l, i) => {
      const chapter = kind === 'books' && isChapterHeading(chapterLine(l.text));
      const gap = i > 0 ? lines[i - 1].y - l.y : 0;
      const after = i > 0 && kind === 'books' && isChapterHeading(chapterLine(lines[i - 1].text));
      const indented = (kind === 'stories' || kind === 'books') && l.x > left + l.size * 1.2;
      const fresh = i === 0 ? !carry : gap > usual * 1.3 || gap < 0 || indented || chapter || after;
      if (fresh || !blocks.length) blocks.push([]);
      blocks[blocks.length - 1].push(chapter ? chapterLine(l.text) : l.text);
    });
    const last = blocks[blocks.length - 1];
    carry = kind !== 'poems' && kind !== 'scripts' && !/[.!?:"'”’)]$/u.test(last[last.length - 1]);
  }

  const asText = (lines: string[]) => {
    if (kind === 'poems') return lines.join('\n');
    if (kind === 'scripts') {
      const out: string[] = [];
      lines.forEach((l, i) => {
        const afterName = out.length === 1 && isCaps(out[0].split('(')[0]);
        const own = i === 0 || afterName || /^\(/u.test(l) || /\)$/u.test(out[out.length - 1]);
        if (own) out.push(l);
        else out[out.length - 1] = joinLines(out[out.length - 1], l);
      });
      return out.join('\n');
    }
    return lines.reduce(joinLines);
  };
  return checked({ title, text: blocks.map(asText).join('\n\n') }, 'pdf');
}

/** The characters PDF's built-in fonts can show (Windows-1252, the "WinAnsi" encoding jsPDF writes them in). */
const PDF_CHARS = /[^\n\t\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu;

/** A piece as a .pdf file (A4). */
export async function toPdf(piece: PieceForFile): Promise<ArrayBuffer> {
  const cannot = [...new Set(`${piece.title}\n${piece.text}`.match(PDF_CHARS))];
  if (cannot.length) {
    throw new FileProblem(`A PDF cannot show ${cannot.slice(0, 5).join(' ')}. Take ${cannot.length > 1 ? 'them' : 'it'} out, or export as Word (.docx) instead.`);
  }
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setProperties({ title: piece.title });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const tabs = (s: string) => s.replace(/\t/gu, '    ');
  const wrap = (s: string, width: number): string[] => doc.splitTextToSize(tabs(s), width) as string[];

  if (piece.kind === 'scripts') {
    // A screenplay: Courier 12 (ten letters an inch, six lines an inch), 1.5 inch on the left, 1 inch elsewhere.
    const inch = 72;
    const line = 12;
    const L = 1.5 * inch;
    const R = W - inch;
    const top = inch;
    const bottom = H - inch;
    doc.setFont('courier', 'normal');
    doc.setFontSize(12);
    // The title page.
    doc.setFont('courier', 'bold');
    wrap(piece.title.toUpperCase(), R - L).forEach((t, i) => doc.text(t, W / 2, H / 3 + i * line, { align: 'center' }));
    doc.setFont('courier', 'normal');
    const COL: Record<Kind, { x: number; width: number; before: boolean }> = {
      scene: { x: L, width: R - L, before: true },
      action: { x: L, width: R - L, before: true },
      character: { x: L + 2.2 * inch, width: R - L - 2.2 * inch, before: true },
      parenthetical: { x: L + 1.6 * inch, width: 2.0 * inch, before: false },
      dialogue: { x: L + 1.0 * inch, width: 3.5 * inch, before: false },
      transition: { x: R, width: R - L, before: true },
    };
    const elements = parseScript(piece.text).filter((e) => e.text.trim() !== '');
    let y = Infinity;
    const newPage = () => {
      doc.addPage();
      y = top;
    };
    elements.forEach((e, i) => {
      const col = COL[e.kind];
      const lines = (e.kind === 'parenthetical' ? `(${e.text})` : e.text).split('\n').flatMap((l) => wrap(l, col.width));
      const gap = col.before && y !== top ? line : 0;
      // A scene heading or a character's name is not left alone at the foot of a page.
      const keep = e.kind === 'scene' || e.kind === 'character' || e.kind === 'parenthetical' ? 2 : 1;
      if (y + gap + Math.min(lines.length, keep) * line > bottom || i === 0) newPage();
      else y += gap;
      for (const t of lines) {
        if (y + line > bottom) newPage();
        doc.text(t, col.x, y + 9, e.kind === 'transition' ? { align: 'right' } : {});
        y += line;
      }
    });
    if (elements.length === 0) newPage();
    // Page numbers, top right, from the script's second page (the title page has none).
    for (let p = 3; p <= doc.getNumberOfPages(); p++) {
      doc.setPage(p);
      doc.text(`${p - 1}.`, R, inch / 2 + 9, { align: 'right' });
    }
    return doc.output('arraybuffer');
  }

  // Stories, books and poems: Times 12, a margin of an inch, the title at the top, a blank line between paragraphs.
  const M = 72;
  const size = 12;
  const lead = piece.kind === 'poems' ? size * 1.35 : size * 1.45;
  let y = M;
  const ensure = (h: number) => {
    if (y + h > H - M) {
      doc.addPage();
      y = M;
    }
  };
  const heading = (text: string, fontSize: number, after: number) => {
    doc.setFont('times', 'bold');
    doc.setFontSize(fontSize);
    for (const t of wrap(text, W - 2 * M)) {
      ensure(fontSize * 1.3);
      doc.text(t, W / 2, y + fontSize, { align: 'center' });
      y += fontSize * 1.3;
    }
    y += after;
    doc.setFont('times', 'normal');
    doc.setFontSize(size);
  };
  heading(piece.title, 22, 24);
  const blocks = paragraphs(piece.text);
  blocks.forEach((lines, b) => {
    if (piece.kind === 'books' && isChapterHeading(lines[0])) {
      doc.addPage();
      y = M;
      heading(lines[0].trim(), 16, 18);
      lines = lines.slice(1);
      if (!lines.length) return;
    } else if (b > 0) {
      y += lead;
    }
    for (const l of lines) {
      // A poem's long line goes on under itself, set in a little, so it still reads as one line.
      const parts = piece.kind === 'poems' ? wrap(l, W - 2 * M - 24) : wrap(l, W - 2 * M);
      parts.forEach((t, i) => {
        ensure(lead);
        doc.text(t, M + (piece.kind === 'poems' && i > 0 ? 24 : 0), y + size);
        y += lead;
      });
    }
  });
  // Page numbers at the foot of every page but the first.
  doc.setFontSize(10);
  for (let p = 2; p <= doc.getNumberOfPages(); p++) {
    doc.setPage(p);
    doc.text(String(p), W / 2, H - M / 2, { align: 'center' });
  }
  return doc.output('arraybuffer');
}

// ---- In the browser: opening a picked file, making a file to download ----

/** A picked file as a piece of this kind (and its format, so the page can say that a PDF is best effort). */
export async function importFile(file: File, kind: WriteKind): Promise<Imported & { format: FileFormat }> {
  const format = formatOf(file.name, kind);
  const limit = format === 'txt' || format === 'fountain' ? LIMITS.textBytes : LIMITS.packedBytes;
  if (file.size > limit) {
    throw new FileProblem(`That file is too big (${(file.size / MB).toFixed(1)} MB). I can open ${EXT[format]} files up to ${limit / MB} MB.`);
  }
  const data = await file.arrayBuffer();
  const magic = new TextDecoder('latin1').decode(data.slice(0, 5));
  if (format === 'txt' || format === 'fountain') {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      throw new FileProblem('That text file uses a kind of lettering I cannot read. Open it in another program, save it as "UTF-8" text, and try again.');
    }
    return { ...fromTxt(text, kind, file.name), format };
  }
  if (format === 'docx') {
    if (!magic.startsWith('PK')) throw new FileProblem('That file is not a Word document (.docx), even though its name ends in .docx.');
    const mammoth = (await import('mammoth')).default;
    let html: string;
    try {
      html = (await mammoth.convertToHtml({ arrayBuffer: data }, DOCX_READ_OPTIONS)).value;
    } catch (err) {
      throw new FileProblem('I could not read that Word document. It may be damaged, or not really a .docx.', { cause: err });
    }
    return { ...fromDocxHtml(html, kind, file.name), format };
  }
  if (!magic.startsWith('%PDF')) throw new FileProblem('That file is not a PDF, even though its name ends in .pdf.');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  return { ...fromPdfLines(await pdfLines(data, pdfjs), kind, file.name), format };
}

const MIME: Record<FileFormat, string> = {
  txt: 'text/plain;charset=utf-8',
  fountain: 'text/plain;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
};

/** A piece as a file in a format. */
export async function exportPiece(piece: PieceForFile, format: FileFormat): Promise<Blob> {
  if (format === 'fountain' && piece.kind !== 'scripts') throw new Error(`exportPiece: only scripts are written as Fountain, not ${piece.kind}`);
  if (format === 'txt' || format === 'fountain') return new Blob([toTxt(piece)], { type: MIME[format] });
  if (format === 'docx') return new Blob([await toDocx(piece)], { type: MIME.docx });
  return new Blob([await toPdf(piece)], { type: MIME.pdf });
}

/** Downloads a file: a link to the file in memory, clicked, and the memory freed afterwards. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
