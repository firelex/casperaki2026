import '@fontsource-variable/archivo/wdth.css';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';

import { SCHOOL_ENTRIES } from '../../schools/entries';
import { useReveal } from './useReveal';

interface CasperakiApp {
  readonly name: string;
  readonly body: string;
  readonly image: string;
  /** The part of the picture kept in view when the card crops it (CSS object-position). */
  readonly focus: string;
  /** Where the app opens; null: not open yet, shown as "Coming soon". */
  readonly to: string | null;
  readonly action: string;
}

const APPS: readonly CasperakiApp[] = [
  { name: 'Casperaki Studio', body: 'Write, arrange and mix your song.', image: '/landing/studio-wide.webp', focus: '78% 50%', to: '/studio', action: 'Open Studio' },
  { name: 'Showcase', body: 'Watch the music videos.', image: '/start/tv.webp', focus: '50% 40%', to: '/showcase', action: 'Watch videos' },
  { name: '1 in 360 Talent', body: 'Casting the new stars of pop.', image: '/start/talent.webp', focus: '51% 50%', to: null, action: 'Coming soon' },
];

/** The opening's pictures, shown one after another (each named under the headline while it shows). */
const SLIDES = [
  { name: 'Studio', image: '/landing/studio-wide.webp', focus: '70% 50%' },
  { name: 'Showcase', image: '/start/tv.webp', focus: '50% 35%' },
  { name: '1 in 360 Talent', image: '/start/talent.webp', focus: '50% 40%' },
  ...SCHOOL_ENTRIES.map((s) => ({ name: s.name, image: s.image, focus: s.focus })),
] as const;

/** Seconds each picture of the opening holds (the CSS cycle is SLIDES.length times this). */
const SLIDE_SECONDS = 6;

/** The start page, for everyone (signed in or not): the opening (the apps' pictures under "Pop deserves better."), the
 *  three Casperaki apps, the schools and a footer. Once per browser session the reveal plays first (useReveal).
 *  `talent`: 1 in 360 opens (admins, while the casting is admins-only). */
export function StartPage({ talent = false }: { talent?: boolean }) {
  const { revealing, skip } = useReveal();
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
            <h1 id="start-title" className="start-headline">Pop deserves better.</h1>
            <p className="mt-5 max-w-[44ch] text-[clamp(18px,1.6vw,22px)] leading-[1.45] text-white/85">
              Write your song, see it on stage, and learn to play it.
            </p>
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
      <img src={app.image} alt="" loading="lazy" className="start-app-image" style={{ objectPosition: app.focus }} />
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
