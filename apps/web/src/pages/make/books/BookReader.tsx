import { useEffect, useRef } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import '@casperaki64/suite/book.css';

import { Casperaki64Bar } from '../../../layout/Casperaki64Bar';
import type { Shelf } from './format';
import { findBook } from './library';
import { Reader } from './reader';

/**
 * A MAKE book, in Casperaki 64's book reader as casperaki code's books are (reader.ts): under its program's bar (make·music or make·words), the
 * open book with its pages, its contents and the arrows that turn them, and "← Make's books" back to its shelf.
 * /make/<shelf>/learn/<book>/<chapter>
 * opens it at that chapter; without one, where the reader left it.
 */
export function BookReader({ shelf }: { shelf: Shelf }) {
  const params = useParams<{ book: string; chapter?: string }>();
  if (params.book === undefined) throw new Error('BookReader: the route has no :book');
  const navigate = useNavigate();
  const book = findBook(shelf, params.book);
  const shelfPath = `/make/${shelf}/learn`;
  const chapterKnown = !book || params.chapter === undefined || book.chapters.some((c) => c.id === params.chapter);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!book || !chapterKnown) return;
    const into = box.current;
    if (!into) throw new Error('BookReader: the book’s box is not mounted');
    const reader = new Reader(book, { label: '← Make’s books', go: () => navigate(shelfPath) }, (href) => navigate(href));
    into.replaceChildren(reader.root);
    if (params.chapter) reader.openChapter(params.chapter);
    const keys = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;
      if (reader.key(e)) e.preventDefault();
    };
    window.addEventListener('keydown', keys);
    return () => {
      window.removeEventListener('keydown', keys);
      reader.close();
      into.replaceChildren();
    };
  }, [book, chapterKnown, params.chapter, navigate, shelfPath]);

  return (
    <div className="suite-page make-desk-page">
      <Casperaki64Bar program={shelf} />
      <main className="mb-reader-page">
        {book && chapterKnown ? (
          <div ref={box} className="mb-reader-box" />
        ) : (
          <p className="make-empty" role="alert">
            Make has no {book ? `chapter "${params.chapter}" in ${book.title}` : `book "${params.book}"`}. <Link to={shelfPath}>Back to the books</Link>
          </p>
        )}
      </main>
    </div>
  );
}
