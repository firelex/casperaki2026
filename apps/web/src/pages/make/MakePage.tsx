import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { Casperaki64Bar } from '../../layout/Casperaki64Bar';
import { srcSet } from '../start/images';
import { MAKE_PROGRAMS, WRITE_TABS, type ComingTab, type MakeProgramId, type ShelfBook } from './programs';

/**
 * Everything under /make: Casperaki 64's MAKE, two programs laid out like casperaki code and chess (programs.ts).
 *   /make                → make·music
 *   /make/music          → make·music's Studio tab: the way into Studio (the schools are their own tabs, /schools/…)
 *   /make/music/learn    → make·music's bookshelf
 *   /make/write          → make·write's first tab, Stories
 *   /make/write/<tab>    → a make·write tab: what it will be (not built yet)
 *   /make/write/learn    → make·write's bookshelf
 * Public, like the start page: Studio and the schools ask to sign in. Any other address under /make says that MAKE has
 * no such page, naming it.
 */
export function MakeRoutes() {
  return (
    <Routes>
      <Route index element={<Navigate to={MAKE_PROGRAMS.music.home} replace />} />
      <Route path="music" element={<StudioTab />} />
      <Route path="music/learn" element={<LearnTab program="music" />} />
      <Route path="write" element={<Navigate to={WRITE_TABS[0].to} replace />} />
      <Route path="write/learn" element={<LearnTab program="write" />} />
      {WRITE_TABS.map((t) => (
        <Route key={t.id} path={`write/${t.id}`} element={<ComingPage tab={t} />} />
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

/** Studio's tab in make·music: Studio is a whole app of its own (/studio), so the tab is its door. */
const STUDIO = { to: '/studio', name: 'Studio', body: 'Make a song: start with a beat, a melody or a lyric, add instruments and vocals, then mix it.', action: 'Make a song', image: '/landing/studio-wide.webp' } as const;

export function StudioTab() {
  return (
    <MakeFrame program="music">
      <Link to={STUDIO.to} className="make-card make-card-studio">
        <img src={STUDIO.image} srcSet={srcSet(STUDIO.image)} sizes="(max-width: 900px) 100vw, 60vw" alt="" className="make-card-picture" />
        <div className="make-card-text">
          <h1 className="make-card-name">{STUDIO.name}</h1>
          <p className="make-card-body">{STUDIO.body}</p>
          <span className="make-card-go">{STUDIO.action}</span>
        </div>
      </Link>
    </MakeFrame>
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

function BookOnShelf({ book }: { book: ShelfBook }) {
  return (
    <article className="make-book">
      <a href={book.href} className="make-cover" style={{ background: book.board, color: book.ink }} aria-label={`Read ${book.title}`}>
        <span className="make-cover-number">{book.number}</span>
        <span className="make-cover-title">{book.title}</span>
        <span className="make-cover-sub">{book.subtitle}</span>
        <span className="make-cover-series">{book.series}</span>
      </a>
      <div className="make-book-text">
        <h2 className="make-book-title">{book.title}</h2>
        <p className="make-book-sub">{book.subtitle}</p>
        <p className="make-book-blurb">{book.blurb}</p>
        <a href={book.href} className="make-card-go">
          Read
        </a>
      </div>
    </article>
  );
}

/** A make·write tab that is not built yet: what its helper will do, marked as coming. */
export function ComingPage({ tab }: { tab: ComingTab }) {
  return (
    <MakeFrame program="write">
      <section className="make-coming">
        <div className="make-head">
          <h1 className="make-title">{tab.name}</h1>
          <span className="make-soon">Coming soon</span>
        </div>
        <p className="make-lead">{tab.lead}</p>
        <ul className="make-points">
          {tab.points.map((pt) => (
            <li key={pt}>{pt}</li>
          ))}
        </ul>
        <p className="make-note">Like every helper on Casperaki 64, it will ask and explain, and leave the writing to you.</p>
      </section>
    </MakeFrame>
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
