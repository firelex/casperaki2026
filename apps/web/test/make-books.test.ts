// MAKE's books (src/pages/make/books/content/<book>/): each folder makes a book (book.json and NN-<id>.md chapters in
// the format of src/pages/make/books/format.ts), every score is ABC that abcjs reads without a warning, and each book
// keeps to the shape its writers were given. MAKE_BOOK=<id> checks one book only (a writer checking their own).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import abcjs from 'abcjs';
import { describe, expect, it } from 'vitest';

import { makeBook, type Block } from '../src/pages/make/books/format';
import { booksFrom } from '../src/pages/make/books/library';

const CONTENT = new URL('../src/pages/make/books/content', import.meta.url).pathname;
const only = process.env.MAKE_BOOK;
const folders = readdirSync(CONTENT, { withFileTypes: true }).filter((d) => d.isDirectory() && (!only || d.name === only)).map((d) => d.name);

const words = (blocks: Block[]) =>
  blocks.map((b) => ('text' in b ? (Array.isArray(b.text) ? b.text.join(' ') : b.text) : 'items' in b ? b.items.join(' ') : '')).join(' ').split(/\s+/u).filter(Boolean).length;
const examples = (blocks: Block[]) => blocks.filter((b) => b.kind === 'abc' || b.kind === 'beat' || b.kind === 'listen');

describe('MAKE\u2019s books', () => {
  if (only) it(`has the book ${only}`, () => expect(folders).toEqual([only]));

  for (const id of folders) {
    describe(id, () => {
      const dir = join(CONTENT, id);
      const files = readdirSync(dir);
      const book = makeBook(id, readFileSync(join(dir, 'book.json'), 'utf8'), Object.fromEntries(files.filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(join(dir, f), 'utf8')])));

      it('has eight chapters, each 450 to 1100 words with two to five examples', () => {
        expect(files.filter((f) => f !== 'book.json' && !f.endsWith('.md')), 'only book.json and chapter files').toEqual([]);
        expect(book.chapters).toHaveLength(8);
        for (const c of book.chapters) {
          const n = words(c.blocks);
          expect(n, `${c.id}: ${n} words`).toBeGreaterThanOrEqual(450);
          expect(n, `${c.id}: ${n} words`).toBeLessThanOrEqual(1100);
          const ex = examples(c.blocks).length;
          expect(ex, `${c.id}: ${ex} examples`).toBeGreaterThanOrEqual(2);
          expect(ex, `${c.id}: ${ex} examples`).toBeLessThanOrEqual(5);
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

  if (!only) {
    it('make the shelf in their numbers\u2019 order, numbered from 1 with no two the same', () => {
      const json = Object.fromEntries(folders.map((f) => [`./content/${f}/book.json`, readFileSync(join(CONTENT, f, 'book.json'), 'utf8')]));
      const md = Object.fromEntries(folders.flatMap((f) => readdirSync(join(CONTENT, f)).filter((x) => x.endsWith('.md')).map((x) => [`./content/${f}/${x}`, readFileSync(join(CONTENT, f, x), 'utf8')])));
      const books = booksFrom(json, md);
      expect(books.map((b) => b.number)).toEqual(books.map((_, i) => i + 1));
    });
  }
});
