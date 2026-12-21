import { Link } from 'react-router-dom';

import { Casperaki64Bar } from '../../layout/Casperaki64Bar';
import { SCHOOL_ENTRIES } from '../../schools/entries';
import { srcSet } from '../start/images';

/** The schools' pictures on MAKE: lit like the Studio picture, magenta and violet (owner, 2026-12-21). */
const PICTURES: Record<string, string> = {
  '/schools/piano': '/make/piano.webp',
  '/schools/drums': '/make/drums.webp',
  '/schools/production': '/make/production.webp',
};

function pictureOf(to: string): string {
  const picture = PICTURES[to];
  if (!picture) throw new Error(`MAKE has no picture for ${to}: add it to PICTURES (pages/make/MakePage.tsx)`);
  return picture;
}

/** Studio's card on MAKE: the first thing, across the whole width. */
const STUDIO = { to: '/studio', name: 'Studio', body: 'Make a song: start with a beat, a melody or a lyric, add instruments and vocals, then mix it.', action: 'Make a song', image: '/landing/studio-wide.webp' } as const;

/**
 * Casperaki 64's MAKE (since 2026-12-21, owner): the music side of Casperaki 64, next to BUILD (casperaki code) and
 * THINK (casperaki chess). Studio and the three schools, in Casperaki 64's look (the night sky, glowing purple frames,
 * the pixel font), under Casperaki 64's bar. Public, like the start page: Studio and the schools ask to sign in.
 */
export function MakePage() {
  return (
    <div className="make-page">
      <Casperaki64Bar />
      <main className="make-main">
        <div className="make-head">
          <h1 className="make-title">Make</h1>
          <p className="make-lead">Write your own songs, learn piano and drums, and mix a track like a producer.</p>
        </div>
        <div className="make-grid">
          <Link to={STUDIO.to} className="make-card make-card-studio">
            <img src={STUDIO.image} srcSet={srcSet(STUDIO.image)} sizes="(max-width: 900px) 100vw, 60vw" alt="" className="make-card-picture" />
            <div className="make-card-text">
              <h2 className="make-card-name">{STUDIO.name}</h2>
              <p className="make-card-body">{STUDIO.body}</p>
              <span className="make-card-go">{STUDIO.action}</span>
            </div>
          </Link>
          {SCHOOL_ENTRIES.map((s) => (
            <Link key={s.to} to={s.to} className="make-card">
              <img src={pictureOf(s.to)} srcSet={srcSet(pictureOf(s.to))} sizes="(max-width: 900px) 100vw, 33vw" alt="" loading="lazy" className="make-card-picture" />
              <div className="make-card-text">
                <h2 className="make-card-name">{s.name}</h2>
                <p className="make-card-body">{s.body}</p>
                <span className="make-card-go">{s.action}</span>
              </div>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
