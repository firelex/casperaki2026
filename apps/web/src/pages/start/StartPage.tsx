import '@fontsource-variable/archivo/wdth.css';
import { Link } from 'react-router-dom';

interface CasperakiApp {
  readonly name: string;
  readonly body: string;
  readonly image: string;
  /** The part of the picture kept in view when the panel crops it (CSS object-position). */
  readonly focus: string;
  /** Where the app opens; null: not built yet, shown as "Coming soon". */
  readonly to: string | null;
  readonly action: string;
}

const APPS: readonly CasperakiApp[] = [
  { name: 'Casperaki Studio', body: 'Write, arrange and mix your song.', image: '/landing/studio-wide.webp', focus: '78% 50%', to: '/studio', action: 'Open Studio' },
  { name: 'Casperaki Films', body: 'Make the music video for it.', image: '/start/films.webp', focus: '30% 50%', to: null, action: 'Coming soon' },
  { name: 'Casperaki TV', body: 'Watch the music videos.', image: '/start/tv.webp', focus: '50% 50%', to: '/tv', action: 'Watch videos' },
  { name: '1 in 360 Talent', body: 'Casting the new stars of pop.', image: '/start/talent.webp', focus: '51% 50%', to: null, action: 'Coming soon' },
];

/** The start page, for everyone (signed in or not): the four Casperaki apps side by side, stacked on a phone. */
export function StartPage() {
  return (
    <div className="landing start-page">
      <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 px-5 py-5 sm:px-8">
        <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        <h1 className="text-[16px] text-white/75">Pop deserves better.</h1>
      </header>
      <main className="start-apps">
        {APPS.map((app) =>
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
      </main>
    </div>
  );
}

function AppPanel({ app }: { app: CasperakiApp }) {
  return (
    <>
      <img src={app.image} alt="" className="start-app-image" style={{ objectPosition: app.focus }} />
      <div className="start-app-text">
        <h2 className="landing-display text-[30px] min-[1101px]:text-[2.1vw]">{app.name}</h2>
        <p className="mt-3 text-[17px] leading-[1.5] text-white/85">{app.body}</p>
        <span className={`mt-6 ${app.to ? 'landing-btn landing-btn-primary' : 'inline-flex h-12 items-center text-[16px] text-white/70'}`}>{app.action}</span>
      </div>
    </>
  );
}
