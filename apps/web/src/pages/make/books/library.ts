import { makeBook, type Book } from './format';

/** Every MAKE book's files (content/<book>/book.json and NN-<id>.md), bundled with the page. */
const JSON_FILES = import.meta.glob('./content/*/book.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const CHAPTER_FILES = import.meta.glob('./content/*/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Builds the books from files keyed "./content/<book>/<file>"; a book's number orders the shelf. */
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
  books.sort((a, b) => a.number - b.number);
  for (let i = 1; i < books.length; i++) if (books[i]!.number === books[i - 1]!.number) throw new Error(`MAKE's books: two books are number ${books[i]!.number}`);
  return books;
}

export const MUSIC_BOOKS: Book[] = booksFrom(JSON_FILES, CHAPTER_FILES);

export function findBook(id: string): Book | undefined {
  return MUSIC_BOOKS.find((b) => b.id === id);
}
