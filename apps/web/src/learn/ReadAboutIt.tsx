import { Link } from 'react-router-dom';

import { booksFor, readingFor, type SchoolId } from './links';

/** "Read about it" on a school lesson's page: the book chapters that explain what the lesson practises (links.ts).
 *  Nothing when no chapter does. */
export function ReadAboutIt({ school, volume, lesson, className = '' }: { school: SchoolId; volume: number; lesson: number; className?: string }) {
  const chapters = readingFor(school, volume, lesson);
  if (!chapters.length) return null;
  return (
    <p className={`text-[13px] leading-snug text-white/60 ${className}`} data-read-about-it>
      <span className="font-semibold text-white/80">Read about it: </span>
      {chapters.map((c, i) => (
        <span key={c.href}>
          {i > 0 ? ' · ' : null}
          <Link to={c.href} className="text-[#e3b8ff] underline decoration-[#c040ff]/60 underline-offset-2 hover:text-white">
            {c.title}
          </Link>
          <span className="text-white/45"> in {c.bookTitle}</span>
        </span>
      ))}
    </p>
  );
}

/** "Read about it" on a volume's page, in the schools' look: a card for each chapter that explains the volume's lessons. */
export function ReadAboutVolume({ school, volume }: { school: SchoolId; volume: number }) {
  const chapters = readingFor(school, volume);
  if (!chapters.length) return null;
  return (
    <section className="sc-read" aria-label="Read about it">
      <h2 className="sc-read-head">Read about it</h2>
      <div className="sc-read-links">
        {chapters.map((c) => (
          <Link key={c.href} to={c.href} className="sc-read-link">
            <small>
              {c.bookTitle} · Chapter {c.number}
            </small>
            <b>{c.title}</b>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** On a school's page: the books that explain what it practises. */
export function SchoolBooks({ school }: { school: SchoolId }) {
  const books = booksFor(school);
  if (!books.length) return null;
  return (
    <p className="sc-books">
      <span>Read about it in:</span>
      {books.map((b) => (
        <Link key={b.id} to={b.href} className="sc-book-link">
          {b.title}
        </Link>
      ))}
    </p>
  );
}
