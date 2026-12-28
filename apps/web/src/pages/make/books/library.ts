import { booksFrom, type Book, type Shelf } from './format';

/** Every MAKE book's files (content/<book>/book.json and NN-<id>.md), bundled with the page. Books being written wait
 *  in drafts/, which is not loaded. */
const JSON_FILES = import.meta.glob('./content/*/book.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const CHAPTER_FILES = import.meta.glob('./content/*/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const ALL: Book[] = booksFrom(JSON_FILES, CHAPTER_FILES);
export const MUSIC_BOOKS: Book[] = ALL.filter((b) => b.shelf === 'music');
export const WRITE_BOOKS: Book[] = ALL.filter((b) => b.shelf === 'write');

export function findBook(shelf: Shelf, id: string): Book | undefined {
  return ALL.find((b) => b.shelf === shelf && b.id === id);
}
