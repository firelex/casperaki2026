import { WRITE_BOOKS } from '../books/library';
import type { Book } from '../books/format';

/** make·write's Learn shelf, linked from the desks: a book by its id, a chapter by its book's title and number (as the
 *  brain's writing checker names them). A book or chapter that is not on the shelf is an error naming it. */
export function writeBook(id: string): Book {
  const book = WRITE_BOOKS.find((b) => b.id === id);
  if (!book) throw new Error(`make·write: no book "${id}" on the Learn shelf`);
  return book;
}

export const bookPath = (id: string) => `/make/write/learn/${writeBook(id).id}`;

export function chapterPath(bookTitle: string, chapter: number): string {
  const book = WRITE_BOOKS.find((b) => b.title === bookTitle);
  if (!book) throw new Error(`make·write: no book called "${bookTitle}" on the Learn shelf`);
  const c = book.chapters[chapter - 1];
  if (!c) throw new Error(`make·write: ${bookTitle} has no chapter ${chapter}`);
  return `/make/write/learn/${book.id}/${c.id}`;
}
