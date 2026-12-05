import '@fontsource-variable/archivo/wdth.css';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';

import { SCHOOL_ENTRIES } from '../../schools/entries';
import { useHeroSlide } from './useHeroSlide';
import { useReveal } from './useReveal';

interface CasperakiApp {
  readonly name: string;
  readonly body: string;
  readonly image: string;
  /** The part of the picture kept in view when the card crops it (CSS object-position). */
  readonly focus: string;
  /** The picture is a screen of the app: shown as a screen standing in the poster, not filling it. */
  readonly screen: boolean;
  /** Where the app opens; null: not open yet, shown as "Coming soon". */
  readonly to: string | null;
  readonly action: string;
}

const APPS: readonly CasperakiApp[] = [
  { name: 'Casperaki Studio', body: 'Write, arrange and mix your song.', image: '/start/inside/studio.webp', focus: '0% 0%', screen: true, to: '/studio', action: 'Open Studio' },
  { name: 'Showcase', body: 'Watch the music videos.', image: '/start/inside/showcase.webp', focus: '0% 0%', screen: true, to: '/showcase', action: 'Watch videos' },
  { name: '1 in 360 Talent', body: 'Casting the new stars of pop.', image: '/start/talent.webp', focus: '51% 50%', screen: false, to: null, action: 'Coming soon' },
];

/** What the opening says while each school's picture shows. */
const SCHOOL_SLIDES: Record<(typeof SCHOOL_ENTRIES)[number]['to'], { readonly headline: string; readonly line: string }> = {
  '/schools/piano': { headline: 'Learn to play it.', line: 'Your first songs on the piano, with the keys lighting up under your hand.' },
  '/schools/drums': { headline: 'Keep the beat.', line: 'Your first grooves, from one snare drum, on a kit that plays along.' },
  '/schools/production': { headline: 'Mix it like a pro.', line: 'Learn what each part does, then balance a real song with a tutor beside you.' },
};

/** The opening: its pictures one after another, each named under the headline while it shows, and the headline and
 *  line changing with them (useHeroSlide). The order tells the journey (owner 2026-12-05): write your song, enter the
 *  casting show, win a music video; then the schools. */
const SLIDES = [
  { name: 'Studio', image: '/landing/studio-wide.webp', focus: '70% 50%', headline: 'Write your own song.', line: 'Write it, arrange it and mix it in Casperaki Studio.' },
  { name: '1 in 360 Talent', image: '/start/talent.webp', focus: '50% 40%', headline: 'Enter the casting show.', line: 'Send in your song, and the judges pick the winners. Opening soon.' },
  { name: 'Showcase', image: '/start/tv.webp', focus: '50% 35%', headline: 'Win your music video.', line: 'The winners get a music video made with AI, theirs to share.' },
  ...SCHOOL_ENTRIES.map((s) => ({ name: s.name, image: s.image, focus: s.focus, ...SCHOOL_SLIDES[s.to] })),
] as const;

/** Inside Casperaki: real screens of the app (captured from the running app, public/start/inside), each linking to
 *  where it is. `area`: its place in the grid (index.css, `.start-inside`). */
const INSIDE = [
  { area: 'console', name: 'The mixing console', body: 'Every part on its own channel: faders, sends and plug-ins, with meters that move as the song plays.', image: '/start/inside/console.webp', to: '/studio' },
  { area: 'songs', name: 'All your songs', body: 'Every song you start, each with its own cover.', image: '/start/inside/songs.webp', to: '/studio' },
  { area: 'learn', name: 'Learn any part', body: 'The score over a keyboard that lights up as each note plays.', image: '/start/inside/learn.webp', to: '/studio' },
  { area: 'piano', name: 'Piano School', body: 'A hand shows you where to play.', image: '/start/inside/piano.webp', to: '/schools/piano/1/12' },
  { area: 'drums', name: 'Drum School', body: 'Beats on a kit whose sticks play along.', image: '/start/inside/drums.webp', to: '/schools/drums/1/10' },
  { area: 'production', name: 'Music Production', body: 'Balance a real song, with a tutor to ask.', image: '/start/inside/production.webp', to: '/schools/production/1/12' },
] as const;

/** Seconds each picture of the opening holds (the CSS cycle is SLIDES.length times this). */
const SLIDE_SECONDS = 6;

/** The start page, for everyone (signed in or not): the opening (the apps' pictures under "Pop deserves better.", the
 *  headline changing with each), Inside Casperaki (real screens), the three Casperaki apps, the schools and a footer. Once per browser session the reveal plays first (useReveal).
 *  `talent`: 1 in 360 opens (admins, while the casting is admins-only). */
export function StartPage({ talent = false }: { talent?: boolean }) {
  const { revealing, skip } = useReveal();
  const current = useHeroSlide(SLIDES.length, SLIDE_SECONDS);
  const apps = talent ? APPS.map((a) => (a.name === '1 in 360 Talent' ? { ...a, to: '/talent', action: 'Open 1 in 360' } : a)) : APPS;
  const cycle = { '--slides': SLIDES.length, '--slide': `${SLIDE_SECONDS}s` } as CSSProperties;
  return (
    <div className="landing start-page">
      {revealing ? <Reveal onSkip={skip} /> : null}
      <div className={revealing ? 'start-rise' : undefined}>
        <section className="start-hero" style={cycle} aria-labelledby="start-title">
          <div className="start-hero-pictures" aria-hidden="true">
            {SLIDES.map((s, i) => (
              <img
                key={s.image}
                src={s.image}
                alt=""
                className="start-hero-picture"
                style={{ objectPosition: s.focus, '--i': i } as CSSProperties}
                fetchPriority={i === 0 ? 'high' : 'low'}
              />
            ))}
          </div>
          <header className="start-hero-bar">
            <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto sm:h-[22px]" />
          </header>
          <div className="start-hero-text">
            <h1 id="start-title" className="start-brand">Pop deserves better.</h1>
            <div className="start-hero-slides">
              {SLIDES.map((s, i) => (
                <div
                  key={s.image}
                  className="start-hero-slide"
                  data-state={i === current ? 'current' : i === (current + SLIDES.length - 1) % SLIDES.length ? 'leaving' : undefined}
                  aria-hidden={i === current ? undefined : true}
                >
                  <p className="start-headline">{s.headline}</p>
                  <p className="mt-5 max-w-[44ch] text-[clamp(18px,1.6vw,22px)] leading-[1.45] text-white/85">{s.line}</p>
                </div>
              ))}
            </div>
            <ol className="start-hero-reel" aria-hidden="true">
              {SLIDES.map((s, i) => (
                <li key={s.image} style={{ '--i': i } as CSSProperties}>
                  <span className="start-hero-reel-bar" />
                  <span className="start-hero-reel-name">{s.name}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>
        <main>
          <section aria-labelledby="inside" className="start-inside-section">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-5 pb-6 pt-14 sm:px-8">
              <h2 id="inside" className="landing-display text-[clamp(30px,3vw,44px)]">Inside Casperaki</h2>
              <p className="text-[17px] text-white/75">Real screens from the app, as it is today.</p>
            </div>
            <div className="start-inside">
              {INSIDE.map((t) => (
                <Link key={t.area} to={t.to} className={`start-inside-tile start-inside-${t.area}`}>
                  <div className="start-inside-frame">
                    <img src={t.image} alt="" loading="lazy" className="start-inside-image" />
                  </div>
                  <div className="start-inside-text">
                    <h3 className="start-inside-name landing-display">{t.name}</h3>
                    <p className="mt-2 text-[16px] leading-[1.45] text-white/70">{t.body}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
          <section className="start-apps" aria-label="Casperaki apps">
            {apps.map((app) =>
              app.to ? (
                <Link key={app.name} to={app.to} className="start-app start-app-open">
                  <AppPanel app={app} />
                </Link>
              ) : (
                <div key={app.name} className="start-app">
                  <AppPanel app={app} />
                </div>
              ),
            )}
          </section>
          <section aria-labelledby="schools" className="start-schools-section">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-5 pb-6 pt-14 sm:px-8">
              <h2 id="schools" className="landing-display text-[clamp(30px,3vw,44px)]">Schools</h2>
              <p className="text-[17px] text-white/75">Learn to play, and learn to mix.</p>
            </div>
            <div className="start-schools">
              {SCHOOL_ENTRIES.map((s) => (
                <Link key={s.to} to={s.to} className="start-app start-app-open">
                  <img src={s.image} alt="" loading="lazy" className="start-app-image" style={{ objectPosition: s.focus }} />
                  <div className="start-app-text">
                    <h3 className="landing-display text-[30px] min-[1101px]:text-[2.1vw]">{s.name}</h3>
                    <p className="mt-3 text-[17px] leading-[1.5] text-white/85">{s.body}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        </main>
        <footer className="start-footer">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[16px] w-auto opacity-80" />
          <p className="text-[15px] text-white/60">© 2026 Casperaki</p>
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
          <img src={app.image} alt="" loading="lazy" className="start-app-image start-app-backdrop" />
          <div className="start-app-screen">
            <img src={app.image} alt="" loading="lazy" style={{ objectPosition: app.focus }} />
          </div>
        </>
      ) : (
        <img src={app.image} alt="" loading="lazy" className="start-app-image" style={{ objectPosition: app.focus }} />
      )}
      <div className="start-app-text">
        <h2 className="landing-display text-[clamp(32px,2.6vw,44px)]">{app.name}</h2>
        <p className="mt-3 max-w-[30ch] text-[17px] leading-[1.5] text-white/85">{app.body}</p>
        <span className={`mt-6 ${app.to ? 'landing-btn start-app-btn' : 'inline-flex h-12 items-center text-[16px] text-white/70'}`}>{app.action}</span>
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
