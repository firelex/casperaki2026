import { useEffect, useRef } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Casperaki64Bar } from '../../../layout/Casperaki64Bar';
import { findBook } from './library';
import { Reader } from './reader';

/**
 * A MAKE book, read like casperaki code's books (reader.ts): under make·music's bar, the open book with its pages,
 * its contents and the arrows that turn them, and "← Make's books" back to the shelf. /make/music/learn/<book>/<chapter>
 * opens it at that chapter; without one, where the reader left it.
 */
export function BookReader() {
  const params = useParams<{ book: string; chapter?: string }>();
  if (params.book === undefined) throw new Error('BookReader: the route has no :book');
  const navigate = useNavigate();
  const book = findBook(params.book);
  const chapterKnown = !book || params.chapter === undefined || book.chapters.some((c) => c.id === params.chapter);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!book || !chapterKnown) return;
    const into = box.current;
    if (!into) throw new Error('BookReader: the book’s box is not mounted');
    const reader = new Reader(book, { label: '← Make’s books', go: () => navigate('/make/music/learn') });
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
  }, [book, chapterKnown, params.chapter, navigate]);

  return (
    <div className="suite-page-bg make-desk-page">
      <Casperaki64Bar program="music" />
      <main className="mb-reader-page">
        {book && chapterKnown ? (
          <div ref={box} className="mb-reader-box" />
        ) : (
          <p className="make-empty" role="alert">
            Make has no {book ? `chapter "${params.chapter}" in ${book.title}` : `book "${params.book}"`}. <Link to="/make/music/learn">Back to the books</Link>
          </p>
        )}
      </main>
    </div>
  );
}
