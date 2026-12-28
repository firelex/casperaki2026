import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { Casperaki64Bar } from '../../layout/Casperaki64Bar';
import { BookReader } from './books/BookReader';
import { fitWords } from './books/fit';
import { MusicDesk, WriteDesk } from './MakeDesk';
import { MAKE_PROGRAMS, WRITE_TABS, type MakeProgramId, type ShelfBook } from './programs';

/**
 * Everything under /make: Casperaki 64's MAKE, two programs laid out like casperaki code and chess (programs.ts).
 *   /make                → make·music
 *   /make/music          → make·music's Studio tab: your songs, the song you picked, the helper (the schools are
 *                          their own tabs, /schools/…)
 *   /make/music/learn    → make·music's bookshelf
 *   /make/write          → make·write's first tab, Stories
 *   /make/write/<tab>    → a make·write tab: your stories (poems...), the page, the helper
 *   /make/write/learn    → make·write's bookshelf; /make/<music|write>/learn/<book>(/<chapter>) a book
 * Public, like the start page: Studio and the schools ask to sign in. Any other address under /make says that MAKE has
 * no such page, naming it.
 */
export function MakeRoutes() {
  return (
    <Routes>
      <Route index element={<Navigate to={MAKE_PROGRAMS.music.home} replace />} />
      <Route path="music" element={<MusicDesk />} />
      <Route path="music/learn" element={<LearnTab program="music" />} />
      <Route path="music/learn/:book" element={<BookReader shelf="music" />} />
      <Route path="music/learn/:book/:chapter" element={<BookReader shelf="music" />} />
      <Route path="write" element={<Navigate to={WRITE_TABS[0].to} replace />} />
      <Route path="write/learn" element={<LearnTab program="write" />} />
      <Route path="write/learn/:book" element={<BookReader shelf="write" />} />
      <Route path="write/learn/:book/:chapter" element={<BookReader shelf="write" />} />
      {WRITE_TABS.map((t) => (
        <Route key={t.id} path={`write/${t.id}`} element={<WriteDesk key={t.id} tab={t} />} />
      ))}
      <Route path="*" element={<UnknownPlace />} />
    </Routes>
  );
}

/** A MAKE page: the program's bar over the night sky. */
function MakeFrame({ program, children }: { program: MakeProgramId; children: ReactNode }) {
  return (
    <div className="make-page">
      <Casperaki64Bar program={program} />
      <main className="make-main">{children}</main>
    </div>
  );
}

/** A program's LEARN tab: its books, like casperaki code's library (a cover, the title, what it is about, READ). */
export function LearnTab({ program }: { program: MakeProgramId }) {
  const p = MAKE_PROGRAMS[program];
  return (
    <MakeFrame program={program}>
      <section className="make-shelf" aria-label={`make·${p.word}: the books`}>
        <div className="make-head">
          <h1 className="make-title">Learn</h1>
          <p className="make-lead">{p.shelfLead}</p>
        </div>
        {p.books.length ? (
          <div className="make-books">
            {p.books.map((b) => (
              <BookOnShelf key={b.id} book={b} />
            ))}
          </div>
        ) : (
          <p className="make-empty">The first books are being written.</p>
        )}
      </section>
    </MakeFrame>
  );
}

/** A title kept as big as fits its box (fitWords), sized again when the pixel font is in and when the box resizes. */
function useFitWords<T extends HTMLElement>(largest: number, text: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) throw new Error(`useFitWords: the title "${text}" is not mounted`);
    let live = true;
    let width = -1;
    const fit = () => {
      if (!live || el.clientWidth === width) return;
      width = el.clientWidth;
      fitWords(el, largest);
    };
    fit();
    void document.fonts.ready.then(() => {
      width = -1;
      fit();
    });
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => {
      live = false;
      watch.disconnect();
    };
  }, [largest, text]);
  return ref;
}

function BookOnShelf({ book }: { book: ShelfBook }) {
  const cover = useFitWords<HTMLSpanElement>(30, book.title);
  const heading = useFitWords<HTMLHeadingElement>(32, book.title);
  return (
    <article className="make-book">
      <BookLink link={book.link} className="make-cover" style={{ background: book.board, color: book.ink }} aria-label={`Read ${book.title}`}>
        <span className="make-cover-number">{book.number}</span>
        <span ref={cover} className="make-cover-title">
          {book.title}
        </span>
        <span className="make-cover-sub">{book.subtitle}</span>
        <span className="make-cover-series">{book.series}</span>
      </BookLink>
      <div className="make-book-text">
        <h2 ref={heading} className="make-book-title">{book.title}</h2>
        <p className="make-book-sub">{book.subtitle}</p>
        <p className="make-book-blurb">{book.blurb}</p>
        <BookLink link={book.link} className="make-card-go">
          Read
        </BookLink>
      </div>
    </article>
  );
}

/** A link to a book: in this app (MAKE's reader) or in another program's reader. */
function BookLink({ link, children, ...rest }: { link: ShelfBook['link']; children: ReactNode; className: string; style?: CSSProperties; 'aria-label'?: string }) {
  return 'to' in link ? (
    <Link to={link.to} {...rest}>
      {children}
    </Link>
  ) : (
    <a href={link.href} {...rest}>
      {children}
    </a>
  );
}

function UnknownPlace() {
  const { pathname } = useLocation();
  return (
    <MakeFrame program={pathname.startsWith('/make/write') ? 'write' : 'music'}>
      <p className="make-empty" role="alert">
        MAKE has no page at {pathname}.
      </p>
    </MakeFrame>
  );
}
