import '@fontsource-variable/archivo/wdth.css';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';

import { SCHOOL_ENTRIES } from '../../schools/entries';
import { srcSet } from './images';
import { useHeroSlide } from './useHeroSlide';
import { useReveal } from './useReveal';
import { useScrolled } from './useScrolled';

/** Showcase is served without cross-origin isolation (its YouTube players need that; pages/tv/TvPage.tsx): links to it
 *  load the page afresh instead of switching inside this (isolated) page. */
export const reloads = (to: string) => to === '/showcase';

interface CasperakiApp {
  readonly name: string;
  readonly body: string;
  readonly image: string;
  /** The part of the picture kept in view when the card crops it (CSS object-position). */
  readonly focus: string;
  /** The picture is a screen of the app: shown as a screen standing in the poster, not filling it. */
  readonly screen: boolean;
  readonly to: string;
  /** The card's button; null: the card has none. */
  readonly action: string | null;
}

const APPS: readonly CasperakiApp[] = [
  { name: 'Casperaki Studio', body: 'Start with a beat, a melody or a lyric. Add instruments and vocals, then mix it.', image: '/start/inside/studio.webp', focus: '0% 0%', screen: true, to: '/studio', action: 'Open Studio' },
  { name: '1 in 360 Talent', body: 'Play it for the judges for a chance to have us produce a music video for your song.', image: '/start/talent.webp', focus: '51% 50%', screen: false, to: '/talent', action: null },
  { name: 'Showcase', body: 'Browse the winners’ gallery.', image: '/start/inside/showcase.webp', focus: '0% 0%', screen: true, to: '/showcase', action: 'Watch the videos' },
];

/** The opening: its pictures one after another behind a headline that stays (useHeroSlide times them), and the
 *  journey under it lighting up (JOURNEY). The order tells the journey (owner 2026-12-05): write your song, enter the
 *  casting show, win a music video; then the schools. */
const SLIDES = [
  { image: '/landing/studio-wide.webp', focus: '70% 50%' },
  { image: '/start/talent.webp', focus: '50% 40%' },
  { image: '/start/tv.webp', focus: '50% 35%' },
  ...SCHOOL_ENTRIES.map((s) => ({ image: s.image, focus: s.focus })),
] as const;

/** Inside Casperaki: real screens of the app (captured from the running app, public/start/inside), each linking to
 *  where it is. `area`: its place in the grid (index.css, `.start-inside`). */
const INSIDE = [
  { area: 'console', name: 'The mixing console', body: 'Give the vocals, drums and instruments their own space in the mix.', image: '/start/inside/console.webp', to: '/studio' },
  { area: 'songs', name: 'Your songs', body: 'Pick up where you left off and see all your songs in one place.', image: '/start/inside/songs.webp', to: '/studio' },
  { area: 'learn', name: 'Learn any part', body: 'Follow the score and see each key light up as the note plays.', image: '/start/inside/learn.webp', to: '/studio' },
  { area: 'piano', name: 'Piano lessons', body: 'See which fingers to use as you play.', image: '/start/inside/piano.webp', to: '/schools/piano/1/12' },
  { area: 'drums', name: 'Drum lessons', body: 'Watch the sticks play the beat, then try it yourself.', image: '/start/inside/drums.webp', to: '/schools/drums/1/10' },
  { area: 'production', name: 'Production lessons', body: 'Mix a song with a tutor you can ask for help as you go.', image: '/start/inside/production.webp', to: '/schools/production/1/12' },
] as const;

/** The journey under the opening's headline, lighting up with the pictures: write your song, enter the show, win a
 *  video, then learn (the three schools' pictures together). `slides`: the SLIDES it lights up for. */
const JOURNEY = [
  { label: 'Write your song', slides: [0] },
  { label: 'Enter the show', slides: [1] },
  { label: 'Win a video', slides: [2] },
  { label: 'Learn', slides: [3, 4, 5] },
] as const;

/** Seconds each picture of the opening holds (the CSS cycle is SLIDES.length times this). */
const SLIDE_SECONDS = 6;

/** The start page, for everyone (signed in or not): the opening (the apps' pictures behind the owner's headline, the
 *  journey under it), the three Casperaki apps, Learn, Inside Casperaki (real screens) and a footer, under a bar that
 *  stays at the top. Once per browser session the reveal plays first (useReveal). Copy: docs/superpowers/specs/
 *  2026-12-05-homepage-copy.md. `signedIn`: the bar's button opens Studio (else: Sign in). */
export function StartPage({ signedIn = false }: { signedIn?: boolean }) {
  const { revealing, skip } = useReveal();
  const current = useHeroSlide(SLIDES.length, SLIDE_SECONDS);
  const scrolled = useScrolled(24);
  const step = JOURNEY.findIndex((j) => (j.slides as readonly number[]).includes(current));
  const cycle = { '--slides': SLIDES.length, '--slide': `${SLIDE_SECONDS}s` } as CSSProperties;
  return (
    <div className="landing start-page">
      {revealing ? <Reveal onSkip={skip} /> : null}
      <div className={revealing ? 'start-rise' : undefined}>
        <header className="start-bar" data-solid={scrolled ? 'true' : undefined}>
          <Link to="/" aria-label="Casperaki start page" className="shrink-0">
            <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[17px] w-auto sm:h-[20px]" />
          </Link>
          <nav aria-label="Casperaki" className="start-bar-links">
            <Link to="/studio">Studio</Link>
            <Link to="/talent">1 in 360 Talent</Link>
            <Link to="/showcase" reloadDocument>Showcase</Link>
            <a href="#learn-section">Learn</a>
            <Link to="/team">Team</Link>
          </nav>
          <Link to={signedIn ? '/studio' : '/sign-in'} className="start-bar-button">
            {signedIn ? 'Open Studio' : 'Sign in'}
          </Link>
        </header>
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
              Write an original song in Casperaki Studio and enter 1 in 360 Talent. Our AI judges pick the winner. Your prize: we produce a music video for your song.
            </p>
            <div className="start-hero-actions">
              <Link to="/studio" className="landing-btn landing-btn-primary">Start a song</Link>
              <Link to="/showcase" reloadDocument className="landing-btn start-hero-quiet">Watch the videos</Link>
              <Link to="/talent" className="start-submit">Submit now!</Link>
            </div>
            <ol className="start-journey" aria-label="Your way through Casperaki">
              {JOURNEY.map((j, i) => (
                <li
                  key={j.label}
                  data-state={i === step ? 'current' : i < step ? 'done' : undefined}
                  aria-current={i === step ? 'step' : undefined}
                  style={{ '--step-seconds': `${j.slides.length * SLIDE_SECONDS}s` } as CSSProperties}
                >
                  {/* Keyed by the step: its bar fills once across all its pictures (Learn's three). */}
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
          <section aria-labelledby="apps-title">
            <div className="px-5 pb-6 pt-14 sm:px-8">
              <h2 id="apps-title" className="landing-display text-[clamp(30px,3vw,44px)]">From your first beat to the big screen</h2>
            </div>
            <div className="start-apps">
              {APPS.map((app) => (
                <Link key={app.name} to={app.to} reloadDocument={reloads(app.to)} className="start-app start-app-open">
                  <AppPanel app={app} />
                </Link>
              ))}
            </div>
          </section>
          <section id="learn-section" aria-labelledby="learn" className="start-schools-section">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-5 pb-6 pt-14 sm:px-8">
              <h2 id="learn" className="landing-display text-[clamp(30px,3vw,44px)]">Play your first song. Make your first beat.</h2>
              <p className="text-[17px] text-white/75">Pick up piano or drums, and learn how to put a song together in Casperaki Studio.</p>
            </div>
            <div className="start-schools">
              {SCHOOL_ENTRIES.map((s) => (
                <Link key={s.to} to={s.to} className="start-app start-app-open">
                  <img src={s.image} srcSet={srcSet(s.image)} sizes="(max-width: 800px) 100vw, 33vw" alt="" loading="lazy" className="start-app-image" style={{ objectPosition: s.focus }} />
                  <div className="start-app-text">
                    <h3 className="landing-display text-[30px] min-[1101px]:text-[2.1vw]">{s.name}</h3>
                    <p className="mt-3 text-[17px] leading-[1.5] text-white/85">{s.body}</p>
                    <span className="landing-btn start-app-btn mt-6">{s.action}</span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
          <section aria-labelledby="inside" className="start-inside-section">
            <div className="px-5 pb-6 pt-14 sm:px-8">
              <h2 id="inside" className="landing-display text-[clamp(30px,3vw,44px)]">Inside Casperaki</h2>
            </div>
            <div className="start-inside">
              {INSIDE.map((t) => (
                <Link key={t.area} to={t.to} className={`start-inside-tile start-inside-${t.area}`}>
                  <div className="start-inside-frame">
                    <img src={t.image} srcSet={srcSet(t.image)} sizes={t.area === 'console' || t.area === 'production' ? '(max-width: 640px) 100vw, (max-width: 1100px) 50vw, 66vw' : '(max-width: 640px) 100vw, 50vw'} alt="" loading="lazy" className="start-inside-image" />
                  </div>
                  <div className="start-inside-text">
                    <h3 className="start-inside-name landing-display">{t.name}</h3>
                    <p className="mt-2 text-[16px] leading-[1.45] text-white/70">{t.body}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        </main>
        <footer className="start-footer">
          <div className="flex flex-col gap-4">
            <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[16px] w-auto self-start opacity-80" />
            <p className="text-[15px] text-white/60">© 2026 Casperaki</p>
          </div>
          <nav aria-label="Casperaki apps and learning" className="start-footer-links">
            <Link to="/studio">Studio</Link>
            <Link to="/talent">1 in 360 Talent</Link>
            <Link to="/showcase" reloadDocument>Showcase</Link>
            <a href="#learn-section">Learn</a>
            <Link to="/teachers">For teachers</Link>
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

function AppPanel({ app }: { app: CasperakiApp }) {
  return (
    <>
      {app.screen ? (
        <>
          <img src={app.image} srcSet={srcSet(app.image)} sizes="(max-width: 1100px) 50vw, 20vw" alt="" loading="lazy" className="start-app-image start-app-backdrop" />
          <div className="start-app-screen">
            <img src={app.image} srcSet={srcSet(app.image)} sizes="(max-width: 1100px) 125vw, 50vw" alt="" loading="lazy" style={{ objectPosition: app.focus }} />
          </div>
        </>
      ) : (
        <img src={app.image} srcSet={srcSet(app.image)} sizes="(max-width: 1100px) 100vw, 33vw" alt="" loading="lazy" className="start-app-image" style={{ objectPosition: app.focus }} />
      )}
      <div className="start-app-text">
        <h2 className="landing-display text-[clamp(32px,2.6vw,44px)]">{app.name}</h2>
        <p className="mt-3 max-w-[30ch] text-[17px] leading-[1.5] text-white/85">{app.body}</p>
        {app.action ? <span className="landing-btn start-app-btn mt-6">{app.action}</span> : null}
      </div>
    </>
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
