import '@fontsource-variable/archivo/wdth.css';
import { useEffect, type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import { SiteHeader } from '../../layout/SiteHeader';
import { StudioChapters } from '../landing/StudioChapters';

import { srcSet } from './images';
import { useHeroSlide } from './useHeroSlide';
import { useReveal } from './useReveal';
import { useScrolled } from './useScrolled';

/** Showcase is served without cross-origin isolation (its YouTube players need that; pages/tv/TvPage.tsx): links to it
 *  load the page afresh instead of switching inside this (isolated) page. */
export const reloads = (to: string) => to === '/showcase';

/** The opening: its pictures one after another behind a headline that stays (useHeroSlide times them), and the
 *  journey under it lighting up (JOURNEY): write your song, watch the videos. Since 2026-12-21 (owner) the music
 *  platform is Studio and Showcase only: the schools moved to Casperaki 64's MAKE (/make), and 1 in 360 Talent is not
 *  linked for now (its pages still work at /talent). */
// The cross-fade (index.css, @keyframes start-slide) is timed for two pictures: retime it when this changes.
const SLIDES = [
  { image: '/landing/studio-wide.webp', focus: '70% 50%' },
  { image: '/start/tv.webp', focus: '50% 35%' },
] as const;

/** The journey under the opening's headline, lighting up with the pictures. `slides`: the SLIDES it lights up for. */
const JOURNEY = [
  { label: 'Write your song', slides: [0] },
  { label: 'Watch the videos', slides: [1] },
] as const;

/** Seconds each picture of the opening holds (the CSS cycle is SLIDES.length times this). */
const SLIDE_SECONDS = 6;

/** The start page, for everyone (signed in or not), and since 2026-12-21 also Studio's page: the opening (the apps'
 *  pictures behind the owner's headline, the journey under it), then Studio's chapters (StudioChapters) and a footer, under a bar that
 *  stays at the top. Once per browser session the reveal plays first (useReveal). Copy: docs/superpowers/specs/
 *  2026-12-05-homepage-copy.md. The bar is the site's header (SiteHeader), see-through over the opening. */
export function StartPage() {
  const { revealing, skip } = useReveal();
  const { user, signIn } = useAuth();
  // Start a song: into Studio when signed in; otherwise sign in first.
  const start = (label: string, className = 'landing-btn landing-btn-primary') =>
    user ? (
      <Link to="/studio" className={className}>{label}</Link>
    ) : (
      <button type="button" onClick={signIn} className={className}>{label}</button>
    );
  const current = useHeroSlide(SLIDES.length, SLIDE_SECONDS);
  const scrolled = useScrolled(24);
  // A link to a section of this page (/#section, from any page): scroll to it, also when it is followed again.
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash, key]);
  const step = JOURNEY.findIndex((j) => (j.slides as readonly number[]).includes(current));
  const cycle = { '--slides': SLIDES.length, '--slide': `${SLIDE_SECONDS}s` } as CSSProperties;
  return (
    <div className="landing start-page">
      {revealing ? <Reveal onSkip={skip} /> : null}
      <div className={revealing ? 'start-rise' : undefined}>
        <SiteHeader overlay solid={scrolled} />
        <section className="start-hero" style={cycle} aria-labelledby="start-title">
          <div className="start-hero-pictures" aria-hidden="true">
            {SLIDES.map((s, i) => (
              <img
                key={s.image}
                src={s.image}
                srcSet={srcSet(s.image)}
                sizes="100vw"
                alt=""
                className="start-hero-picture"
                style={{ objectPosition: s.focus, '--i': i } as CSSProperties}
                fetchPriority={i === 0 ? 'high' : 'low'}
              />
            ))}
          </div>
          <div className="start-hero-text">
            <p className="start-brand">Pop music used to be great. Let’s bring it back.</p>
            <h1 id="start-title" className="start-headline">Create an artist. Make a hit.</h1>
            <p className="start-hero-line">
              Write an original song in Casperaki Studio: start with a beat, a melody or a lyric, add instruments and vocals, then mix it. Then watch the music videos in Showcase.
            </p>
            <div className="start-hero-actions">
              {start('Start a song')}
              <Link to="/showcase" reloadDocument className="landing-btn start-hero-quiet">Watch the videos</Link>
            </div>
            <ol className="start-journey" aria-label="Your way through Casperaki">
              {JOURNEY.map((j, i) => (
                <li
                  key={j.label}
                  data-state={i === step ? 'current' : i < step ? 'done' : undefined}
                  aria-current={i === step ? 'step' : undefined}
                  style={{ '--step-seconds': `${j.slides.length * SLIDE_SECONDS}s` } as CSSProperties}
                >
                  {/* Keyed by the step: its bar fills once across all its pictures. */}
                  <span className="start-journey-bar" key={i === step ? `on-${i}` : `off-${i}`} />
                  <span className="start-journey-label">
                    <span className="start-journey-number">{i + 1}</span>
                    {j.label}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>
        <main>
          <StudioChapters action={start("Start a song")} />
        </main>
        <footer className="start-footer">
          <div className="flex flex-col gap-4">
            <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[16px] w-auto self-start opacity-80" />
            <p className="text-[15px] text-white/60">© 2026 Casperaki</p>
          </div>
          <nav aria-label="Casperaki apps" className="start-footer-links">
            <Link to="/studio">Studio</Link>
            <Link to="/showcase" reloadDocument>Showcase</Link>
            <Link to="/team">Team</Link>
          </nav>
          <nav aria-label="Legal" className="start-footer-links">
            <Link to="/imprint">Imprint</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}

/** The reveal: the logo comes out of black, a red light runs through it, and the page rises in behind (CSS in
 *  index.css, `.start-reveal`). Decoration only: hidden from screen readers; a click or tap ends it (a key press too,
 *  useReveal). */
function Reveal({ onSkip }: { onSkip(): void }) {
  return (
    <div className="start-reveal" aria-hidden="true" onPointerDown={onSkip}>
      <div className="start-reveal-mark">
        <img src="/brand/casperaki-logo.svg" alt="" className="start-reveal-logo" />
        <span className="start-reveal-light" />
      </div>
    </div>
  );
}
