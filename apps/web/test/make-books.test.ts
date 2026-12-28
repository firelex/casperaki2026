// MAKE's books (src/pages/make/books/content/<book>/): each folder makes a book (book.json and NN-<id>.md chapters in
// the format of src/pages/make/books/format.ts), and each keeps to the shape its writers were given: a music book's
// examples are scores, drum grids and before-and-afters (every score read by abcjs without a warning), a writing book's
// are samples and rewrites.
//   MAKE_BOOK=<id>          checks one book only (a writer checking their own)
//   MAKE_BOOKS_DIR=drafts   checks the books being written in src/pages/make/books/drafts/ instead

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import abcjs from 'abcjs';
import { describe, expect, it } from 'vitest';

import { booksFrom, makeBook, type Block, type Shelf } from '../src/pages/make/books/format';

const BOOKS = new URL('../src/pages/make/books', import.meta.url).pathname;
const dirName = process.env.MAKE_BOOKS_DIR ?? 'content';
if (!['content', 'drafts'].includes(dirName)) throw new Error(`MAKE_BOOKS_DIR must be content or drafts, not "${dirName}"`);
const DIR = join(BOOKS, dirName);
const only = process.env.MAKE_BOOK;
const folders = existsSync(DIR) ? readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && (!only || d.name === only)).map((d) => d.name) : [];

const words = (blocks: Block[]) =>
  blocks.map((b) => ('text' in b ? (Array.isArray(b.text) ? b.text.join(' ') : b.text) : 'items' in b ? b.items.join(' ') : '')).join(' ').split(/\s+/u).filter(Boolean).length;
const EXAMPLES: Record<Shelf, { kinds: Block['kind'][]; min: number; max: number }> = {
  music: { kinds: ['abc', 'beat', 'listen'], min: 2, max: 5 },
  write: { kinds: ['sample', 'rewrite'], min: 2, max: 6 },
};

describe('MAKE\u2019s books', () => {
  if (only) it(`has the book ${only} in ${dirName}/`, () => expect(folders).toEqual([only]));

  for (const id of folders) {
    describe(id, () => {
      const dir = join(DIR, id);
      const files = readdirSync(dir);
      const book = makeBook(id, readFileSync(join(dir, 'book.json'), 'utf8'), Object.fromEntries(files.filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(join(dir, f), 'utf8')])));
      const rule = EXAMPLES[book.shelf];

      it(`has eight chapters, each 450 to 1100 words with ${rule.min} to ${rule.max} examples of its shelf's kinds`, () => {
        expect(files.filter((f) => f !== 'book.json' && !f.endsWith('.md')), 'only book.json and chapter files').toEqual([]);
        expect(book.chapters).toHaveLength(8);
        for (const c of book.chapters) {
          const n = words(c.blocks);
          expect(n, `${c.id}: ${n} words`).toBeGreaterThanOrEqual(450);
          expect(n, `${c.id}: ${n} words`).toBeLessThanOrEqual(1100);
          const ex = c.blocks.filter((b) => ['abc', 'beat', 'listen', 'sample', 'rewrite'].includes(b.kind));
          const wrong = ex.filter((b) => !rule.kinds.includes(b.kind)).map((b) => b.kind);
          expect(wrong, `${c.id}: a ${book.shelf} book's examples are ${rule.kinds.join(', ')}`).toEqual([]);
          expect(ex.length, `${c.id}: ${ex.length} examples`).toBeGreaterThanOrEqual(rule.min);
          expect(ex.length, `${c.id}: ${ex.length} examples`).toBeLessThanOrEqual(rule.max);
          expect(c.summary.length, `${c.id}: summary under 90 characters`).toBeLessThan(90);
        }
      });

      it('has scores abcjs reads without a warning, each with notes in it', () => {
        for (const c of book.chapters) {
          for (const b of c.blocks) {
            const abc = b.kind === 'abc' ? b.abc : b.kind === 'listen' && 'abc' in b.source ? b.source.abc : null;
            if (abc === null) continue;
            expect(abc, `${c.id}: a score starts with X:1`).toMatch(/^X:\s*1/u);
            expect(abc, `${c.id}: a score has a K: line`).toMatch(/^K:/mu);
            const [tune] = abcjs.parseOnly(abc);
            expect(tune, `${c.id}: abcjs read no tune from\n${abc}`).toBeDefined();
            expect(tune!.warnings ?? [], `${c.id}: abcjs warnings for\n${abc}`).toEqual([]);
            const notes = tune!.lines.flatMap((l) => l.staff ?? []).flatMap((s) => s.voices ?? []).flat().filter((e) => (e as { el_type?: string }).el_type === 'note' && (e as { pitches?: unknown[] }).pitches?.length);
            expect(notes.length, `${c.id}: a score with no notes:\n${abc}`).toBeGreaterThan(0);
          }
        }
      });
    });
  }

  if (!only && dirName === 'content') {
    it('stand on their shelves in their numbers\u2019 order, each shelf numbered from 1 with no two the same', () => {
      const json = Object.fromEntries(folders.map((f) => [`./content/${f}/book.json`, readFileSync(join(DIR, f, 'book.json'), 'utf8')]));
      const md = Object.fromEntries(folders.flatMap((f) => readdirSync(join(DIR, f)).filter((x) => x.endsWith('.md')).map((x) => [`./content/${f}/${x}`, readFileSync(join(DIR, f, x), 'utf8')])));
      const books = booksFrom(json, md);
      for (const shelf of ['music', 'write'] as const) {
        const on = books.filter((b) => b.shelf === shelf);
        expect(on.map((b) => b.number), `the ${shelf} shelf`).toEqual(on.map((_, i) => i + 1));
      }
    });
  }
});
