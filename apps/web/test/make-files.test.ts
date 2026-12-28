import { inflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';
import mammoth from 'mammoth';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

import {
  DOCX_READ_OPTIONS,
  FileProblem,
  LIMITS,
  exportChoices,
  fileNameFor,
  formatOf,
  fromDocxHtml,
  fromPdfLines,
  fromTxt,
  htmlBlocks,
  pdfLines,
  titleFromFileName,
  toDocx,
  toPdf,
  toTxt,
  type PdfLine,
  type PieceForFile,
} from '../src/pages/make/write/files';
import { parseScript } from '../src/pages/make/write/script';

const story: PieceForFile = {
  kind: 'stories',
  title: 'The Lost Kite',
  text: 'Mia had a red kite.\n\nOne windy day it flew away.\n"Come back!" she shouted.\n\nIt never did.',
};
const book: PieceForFile = {
  kind: 'books',
  title: 'The Cave',
  text: 'A short note before it starts.\n\nChapter 1: Into the Dark\n\nThe cave was cold.\n\nTom shivered.\n\nChapter 2\n\nMorning came.',
};
const poem: PieceForFile = {
  kind: 'poems',
  title: 'Rain',
  text: 'Rain on the roof,\nrain on the street,\n\nrain in my boots\nand on my feet.',
};
const script: PieceForFile = {
  kind: 'scripts',
  title: 'The Dog Who Talked',
  text: 'INT. KITCHEN - DAY\n\nSAM opens the fridge. The dog watches.\n\nDOG\n(quietly)\nAny ham in there?\n\nSAM\nYou can talk?\n\nCUT TO:\n\n.THE GARDEN',
};
const all = [story, book, poem, script];

/** One file of a .docx (a zip), read straight from its local header. */
function zipEntry(data: ArrayBuffer, name: string): string {
  const buf = Buffer.from(data);
  for (let at = buf.indexOf('PK\x03\x04', 0, 'latin1'); at >= 0; at = buf.indexOf('PK\x03\x04', at + 4, 'latin1')) {
    const method = buf.readUInt16LE(at + 8);
    const size = buf.readUInt32LE(at + 18);
    const nameLength = buf.readUInt16LE(at + 26);
    const extra = buf.readUInt16LE(at + 28);
    if (buf.toString('utf8', at + 30, at + 30 + nameLength) !== name) continue;
    const body = buf.subarray(at + 30 + nameLength + extra, at + 30 + nameLength + extra + size);
    return (method === 8 ? inflateRawSync(body) : body).toString('utf8');
  }
  throw new Error(`zipEntry: no ${name} in the file`);
}

const docxRead = async (piece: PieceForFile) => {
  const data = await toDocx(piece);
  const html = (await mammoth.convertToHtml({ buffer: Buffer.from(data) }, DOCX_READ_OPTIONS)).value;
  return { html, back: fromDocxHtml(html, piece.kind, 'whatever.docx') };
};

describe('make·write files: .txt and .fountain', () => {
  it.each(all)('a $kind comes back the same from its .txt', (piece) => {
    expect(fromTxt(toTxt(piece), piece.kind, `${piece.title} (1).txt`)).toEqual({ title: piece.title, text: piece.text });
  });

  it('a script comes back the same from its .fountain, which is Fountain with a title page', () => {
    const fountain = toTxt(script);
    expect(fountain.startsWith('Title: The Dog Who Talked\n\nINT. KITCHEN - DAY')).toBe(true);
    expect(fromTxt(fountain, 'scripts', 'x.fountain')).toEqual({ title: script.title, text: script.text });
  });

  it('keeps blank lines at the start and end of the text, and reads Windows line ends', () => {
    const piece = { ...story, text: '\nStarts after a blank line.\n\n' };
    expect(fromTxt(toTxt(piece), 'stories', 'a.txt')).toEqual({ title: piece.title, text: piece.text });
    expect(fromTxt('﻿One\r\n\r\nTwo', 'stories', 'Notes.txt')).toEqual({ title: 'Notes', text: 'One\n\nTwo' });
  });

  it('a text file without a title takes its name; a Fountain title page with more keys gives its title', () => {
    expect(fromTxt('Just a story.', 'stories', 'My Story.txt')).toEqual({ title: 'My Story', text: 'Just a story.' });
    expect(fromTxt('Title:\n    BIG\n    NIGHT\nAuthor: Me\n\nEXT. PARK - NIGHT', 'scripts', 'a.fountain')).toEqual({ title: 'BIG NIGHT', text: 'EXT. PARK - NIGHT' });
    expect(fromTxt('EXT. PARK - NIGHT', 'scripts', 'park.fountain')).toEqual({ title: 'park', text: 'EXT. PARK - NIGHT' });
  });
});

describe('make·write files: names and limits', () => {
  it('titles from file names, and file names from titles', () => {
    expect(titleFromFileName('The Cave.docx')).toBe('The Cave');
    expect(titleFromFileName('  notes.v2.txt')).toBe('notes.v2');
    expect(fileNameFor('Why? / Because: "yes"', 'pdf')).toBe('Why Because yes.pdf');
    expect(fileNameFor('Rain', 'fountain')).toBe('Rain.fountain');
    expect(() => fileNameFor('???', 'txt')).toThrow(/nothing to name/);
  });

  it('opens only the formats of the tab', () => {
    expect(formatOf('a.TXT', 'poems')).toBe('txt');
    expect(formatOf('a.fountain', 'scripts')).toBe('fountain');
    expect(() => formatOf('a.fountain', 'stories')).toThrow(FileProblem);
    expect(() => formatOf('a.doc', 'books')).toThrow(/old Word file/);
    expect(() => formatOf('a.png', 'books')).toThrow(/\.txt, \.docx and \.pdf/);
    expect(exportChoices('scripts').map((c) => c.format)).toEqual(['txt', 'docx', 'pdf', 'fountain']);
    expect(exportChoices('poems').map((c) => c.format)).toEqual(['txt', 'docx', 'pdf']);
  });

  it('says no to too much text, and to a file with none', () => {
    expect(() => fromTxt('a'.repeat(LIMITS.characters + 1), 'stories', 'big.txt')).toThrow(/200,000/);
    expect(() => fromTxt('a'.repeat(LIMITS.characters), 'stories', 'ok.txt')).not.toThrow();
    expect(() => fromTxt('  \n\n ', 'stories', 'empty.txt')).toThrow(/no text/);
    expect(() => fromPdfLines([[], []], 'stories', 'scan.pdf')).toThrow(/scan/);
  });
});

describe('make·write files: .docx', () => {
  it('a story: the title, then the same paragraphs (a line break inside one kept)', async () => {
    const { html, back } = await docxRead(story);
    expect(htmlBlocks(html)[0]).toEqual({ tag: 'h1', cls: 'title', text: 'The Lost Kite' });
    expect(back).toEqual({ title: story.title, text: story.text });
  });

  it('a book: chapter headings are headings, each on a new page, and come back as chapter headings', async () => {
    const data = await toDocx(book);
    const { html, back } = await docxRead(book);
    expect(htmlBlocks(html).filter((b) => b.tag === 'h1' && b.cls === '').map((b) => b.text)).toEqual(['Chapter 1: Into the Dark', 'Chapter 2']);
    expect(back).toEqual({ title: book.title, text: book.text });
    const xml = zipEntry(data, 'word/document.xml');
    expect(xml.match(/<w:pageBreakBefore\/>/gu)).toHaveLength(2);
  });

  it('a poem keeps its lines and stanzas', async () => {
    expect((await docxRead(poem)).back).toEqual({ title: poem.title, text: poem.text });
  });

  it('a script is laid out in screenplay styles and reads back as the same elements', async () => {
    const { html, back } = await docxRead(script);
    expect(html).toContain('<p class="character">DOG</p>');
    expect(html).toContain('<p class="parenthetical">(quietly)</p>');
    expect(back.title).toBe(script.title);
    const kinds = (text: string) => parseScript(text).map((e) => [e.kind, e.text]);
    expect(kinds(back.text)).toEqual(kinds(script.text));
  });

  it('reads headings, Word documents without a title, and chapter headings written another way', () => {
    const html = '<h2>Chapter 3 - Night</h2><p>It was dark &amp; cold.</p><ul><li>one</li></ul><p></p>';
    expect(fromDocxHtml(html, 'books', 'Night.docx')).toEqual({ title: 'Night', text: 'Chapter 3: Night\n\nIt was dark & cold.\n\none' });
    expect(fromDocxHtml('<h1>My Book</h1><p>Text.</p>', 'books', 'x.docx').title).toBe('My Book');
  });

  it('a poem from Word with its stanzas as paragraphs with line breaks', () => {
    expect(fromDocxHtml('<p>a<br />b</p><p>c<br />d</p>', 'poems', 'p.docx').text).toBe('a\nb\n\nc\nd');
  });

  it('a screenplay from Word without styles: names, brackets and speeches read like a screenplay', () => {
    const html = '<p>EXT. PARK - NIGHT</p><p>Wind.</p><p>ANNA</p><p>(shouting)</p><p>Over here!</p><p>She runs.</p>';
    expect(fromDocxHtml(html, 'scripts', 'park.docx').text).toBe('EXT. PARK - NIGHT\n\nWind.\n\nANNA\n(shouting)\nOver here!\n\nShe runs.');
  });
});

const readPdf = async (data: ArrayBuffer) => pdfLines(data, pdfjs);
const allText = (pages: PdfLine[][]) => pages.flat().map((l) => l.text);

describe('make·write files: .pdf', () => {
  it('a story: the title and the text, read back as the same paragraphs', async () => {
    const pages = await readPdf(await toPdf(story));
    expect(allText(pages)[0]).toBe('The Lost Kite');
    // A line break inside a paragraph cannot be told from the paragraph's wrapping in a PDF: it comes back as a space.
    const text = 'Mia had a red kite.\n\nOne windy day it flew away. "Come back!" she shouted.\n\nIt never did.';
    expect(fromPdfLines(pages, 'stories', 'x.pdf')).toEqual({ title: story.title, text });
  });

  it('a book: each chapter on a new page', async () => {
    const pages = await readPdf(await toPdf(book));
    expect(pages).toHaveLength(3);
    expect(pages[1][0].text).toBe('Chapter 1: Into the Dark');
    expect(pages[2][0].text).toBe('Chapter 2');
    expect(fromPdfLines(pages, 'books', 'x.pdf')).toEqual({ title: book.title, text: book.text });
  });

  it('a long story wraps and runs over pages, and comes back as its paragraphs', async () => {
    const para = 'The wind blew over the hills and far away, and nobody knew where it would stop. '.repeat(6).trim();
    const long = { ...story, text: Array.from({ length: 12 }, () => para).join('\n\n') };
    const pages = await readPdf(await toPdf(long));
    expect(pages.length).toBeGreaterThan(1);
    expect(fromPdfLines(pages, 'stories', 'x.pdf').text).toBe(long.text);
  });

  it('a poem keeps its lines and stanzas', async () => {
    expect(fromPdfLines(await readPdf(await toPdf(poem)), 'poems', 'x.pdf')).toEqual({ title: poem.title, text: poem.text });
  });

  it('a script: Courier, a title page, the screenplay columns, and its elements read back', async () => {
    const data = await toPdf(script);
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), verbosity: 0 }).promise;
    expect(pdf.numPages).toBe(2);
    const pages = await readPdf(data);
    expect(allText(pages)[0]).toBe('THE DOG WHO TALKED');
    const at = (t: string) => pages[1].find((l) => l.text === t)!.x;
    expect(at('INT. KITCHEN - DAY')).toBe(108);
    expect(at('DOG')).toBeCloseTo(108 + 2.2 * 72);
    expect(at('Any ham in there?')).toBeCloseTo(108 + 72);
    expect(at('(quietly)')).toBeCloseTo(108 + 1.6 * 72);
    const back = fromPdfLines(pages, 'scripts', 'x.pdf');
    expect(back.title).toBe('THE DOG WHO TALKED');
    expect(parseScript(back.text).map((e) => e.kind)).toEqual(['scene', 'action', 'character', 'parenthetical', 'dialogue', 'character', 'dialogue', 'transition', 'action']);
  });

  it('says which letters a PDF cannot show', async () => {
    await expect(toPdf({ ...story, text: 'Hello 😀 and ‘quotes’ — fine' })).rejects.toThrow(/cannot show 😀/u);
  });

  it('joins lines into paragraphs: by bigger gaps, first-line indents, broken words; page numbers left out', () => {
    const line = (text: string, y: number, x = 72, size = 12): PdfLine => ({ text, x, y, size });
    const pages = [
      [line('Big Title', 800, 200, 22), line('The first line of a', 760), line('paragraph goes on here.', 746), line('A new one after a gap', 716), line('that is broken some-', 702), line('where.', 688), line('An indented one.', 674, 96), line('And it goes on', 660)],
      [line('to the next page.', 800), line('2', 40, 300)],
    ];
    expect(fromPdfLines(pages, 'stories', 'f.pdf')).toEqual({
      title: 'Big Title',
      text: 'The first line of a paragraph goes on here.\n\nA new one after a gap that is broken some-where.\n\nAn indented one. And it goes on to the next page.',
    });
  });
});
