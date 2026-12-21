import '@fontsource-variable/archivo/wdth.css';
import { useEffect, useRef, type ReactNode } from 'react';

import { useAuth } from '../../auth/AuthContext';
import { SiteHeader } from '../../layout/SiteHeader';
import { srcSet } from '../start/images';
import { ArrangementHero } from './ArrangementHero';
import { Screenshot } from './Screenshot';
import './studio.css';

/**
 * Casperaki Studio's page, shown to every signed-out visitor at /studio (and every address the public pages do not
 * have). Laid out like Apple's product pages (owner 2026-12-21, after apple.com/logic-pro): a product bar that stays
 * at the top, a centred opening with the app's screen in a laptop, a row of highlights to scroll through, then
 * chapters with large headlines, each rising into view as it scrolls in (Reveal).
 *
 * The point it makes: Casperaki writes songs the way producers do, recorded instruments, arrangement rules, a mix,
 * with AI limited to suggestions, so the user controls every part and no other artist's recording ends up in the
 * song. Its pictures are screenshots of the app (see Screenshot).
 */
export function LandingPage() {
  const { signIn } = useAuth();
  return (
    <div className="landing studio-page min-h-full">
      <Nav onStart={signIn} />
      <main>
        <Hero onStart={signIn} />
        <Intro />
        <Highlights />
        <HowItWorks />
        <Control />
        <Difference />
        <Provenance />
        <Faq />
        <FinalCall onStart={signIn} />
      </main>
      <Footer />
    </div>
  );
}

function Wrap({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1240px] px-4 sm:px-8 ${className}`}>{children}</div>;
}

function PrimaryButton({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="landing-btn landing-btn-primary">
      {children}
    </button>
  );
}

/**
 * Rises into view the first time it scrolls in. The hidden state is only set once this has run in the browser
 * (data-reveal on the element), so the page reads fully without it, and not at all under reduced motion (CSS).
 */
function Reveal({ children, className = '', as: Tag = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.9) return; // already in view: shown as it is
    el.dataset.reveal = 'waiting';
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          el.dataset.reveal = 'in';
          seen.disconnect();
        }
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <Tag ref={ref as never} className={`studio-reveal ${className}`}>
      {children}
    </Tag>
  );
}

/** The site's header, and under it Studio's product bar: its name, the page's chapters and Start a song. It stays
 *  at the top with the header. */
function Nav({ onStart }: { onStart(): void }) {
  return (
    <SiteHeader>
      <div className="studio-bar">
        <a href="#top" className="studio-bar-name">Casperaki Studio</a>
        <nav aria-label="Page sections" className="studio-bar-links">
          <a href="#highlights">Highlights</a>
          <a href="#how">How it works</a>
          <a href="#control">What you control</a>
          <a href="#sounds">Where the sound comes from</a>
          <a href="#faq">Questions</a>
        </nav>
        <button type="button" onClick={onStart} className="studio-bar-start">Start a song</button>
      </div>
    </SiteHeader>
  );
}

function Hero({ onStart }: { onStart(): void }) {
  return (
    <section id="top" className="studio-hero">
      <p className="studio-eyebrow">Casperaki Studio</p>
      <h1 className="studio-hero-title">Pop deserves better.</h1>
      <p className="studio-hero-tagline">Let&rsquo;s make it so.</p>
      <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
        <PrimaryButton onClick={onStart}>Start a song</PrimaryButton>
        <a href="#highlights" className="landing-btn landing-btn-quiet landing-btn-glass">See the highlights</a>
      </div>
      <figure className="studio-laptop">
        <div className="studio-laptop-screen">
          <img src="/start/inside/studio.webp" srcSet={srcSet('/start/inside/studio.webp')} sizes="(max-width: 1100px) 92vw, 1000px" alt="Casperaki Studio with a song open: its sections on top, one row of blocks per instrument" fetchPriority="high" />
        </div>
        <div className="studio-laptop-base" aria-hidden="true" />
      </figure>
    </section>
  );
}

function Intro() {
  return (
    <section className="studio-intro">
      <Wrap>
        <Reveal>
          <p className="studio-statement">
            Casperaki isn&rsquo;t just another AI music generator. It&rsquo;s an AI-driven sequencer built around the sounds,
            rhythms, arrangements and production techniques that defined pop music before it fell off a cliff in the
            mid-2010s. <span>Inspired by the producers behind that era&rsquo;s biggest hits, Casperaki puts their creative
            building blocks in your hands, giving you the freedom to make something entirely new.</span>
          </p>
        </Reveal>
        <Reveal className="mt-16 sm:mt-24">
          <ArrangementHero />
          <p className="mt-5 text-[14px] text-white/45 max-w-[70ch]">
            A song in Casperaki: nine sections, five instruments. Each lane is a named sound from the library,
            and each block is something you can move, stretch, copy or replace.
          </p>
        </Reveal>
      </Wrap>
    </section>
  );
}

/** The highlights: one tile each, to scroll through sideways (arrows, or swipe). `slot`: a screenshot of the app. */
const HIGHLIGHTS: ReadonlyArray<{ title: string; body: string; image: string; alt: string }> = [
  { title: 'Pick a genre. Get a song.', body: 'A complete first draft in a second: sections, instruments and their parts.', image: '/landing/screens/step-genre.webp', alt: 'The Create a project dialog with genre and tempo chosen' },
  { title: 'Arrange like a producer.', body: 'Every section is a block: drag, copy, stretch, delete.', image: '/landing/screens/control-structure.webp', alt: 'The row of coloured section blocks' },
  { title: 'Twelve thousand real sounds.', body: 'Swap the bass or the drum kit, and only that lane changes.', image: '/landing/screens/control-sounds.webp', alt: 'Instrument cards with their sound names' },
  { title: 'Mix on a real console.', body: 'Give the vocals, drums and instruments their own space.', image: '/start/inside/console.webp', alt: 'The mixing console' },
  { title: 'Learn any part.', body: 'Follow the score and see each key light up as it plays.', image: '/start/inside/learn.webp', alt: 'A part as a score, with a keyboard lighting up' },
  { title: 'Render. Download.', body: 'Mixed in under a minute. WAV for quality, MP3 for sharing.', image: '/landing/screens/step-render.webp', alt: 'The player with a finished waveform and the download buttons' },
];

function Highlights() {
  const row = useRef<HTMLOListElement>(null);
  const scroll = (direction: 1 | -1) => row.current?.scrollBy({ left: direction * row.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <section id="highlights" className="studio-highlights">
      <Wrap>
        <Reveal>
          <h2 className="studio-chapter-title">Get the highlights.</h2>
        </Reveal>
      </Wrap>
      <ol ref={row} className="studio-highlight-row" aria-label="Highlights">
        {HIGHLIGHTS.map((h) => (
          <li key={h.title} className="studio-highlight">
            <div className="studio-highlight-text">
              <h3>{h.title}</h3>
              <p>{h.body}</p>
            </div>
            <img src={h.image} alt={h.alt} loading="lazy" />
          </li>
        ))}
      </ol>
      <Wrap className="flex justify-end gap-3">
        <button type="button" className="studio-arrow" aria-label="Earlier highlights" onClick={() => scroll(-1)}>‹</button>
        <button type="button" className="studio-arrow" aria-label="Later highlights" onClick={() => scroll(1)}>›</button>
      </Wrap>
    </section>
  );
}

const COMPARISON: ReadonlyArray<{ topic: string; prompt: string; casperaki: string }> = [
  {
    topic: 'Where the audio comes from',
    prompt: 'A model generates the waveform, learned from large collections of existing recordings.',
    casperaki: 'Recorded instruments from our sound library, played note by note and mixed like a studio session.',
  },
  {
    topic: 'What AI decides',
    prompt: 'Everything: melody, sound, structure and mix arrive as one finished file.',
    casperaki: 'Suggestions only, such as which sounds suit a genre. The audio is never generated by a model.',
  },
  {
    topic: 'Changing one part',
    prompt: 'Rewrite the prompt and generate again. The parts you liked may not survive.',
    casperaki: 'Edit that part. The rest of the song stays exactly as it was.',
  },
  {
    topic: 'Knowing what is in your song',
    prompt: 'Hard to say what the model drew on.',
    casperaki: 'Every sound is a named instrument from the library, listed in the song.',
  },
];

function Difference() {
  return (
    <section className="studio-chapter">
      <Wrap>
        <Reveal>
        <p className="studio-eyebrow">The difference</p>
        <h2 className="studio-chapter-title max-w-[18ch]">Not a prompt box. A production you can open up.</h2>
        <p className="mt-6 max-w-[62ch] text-[17px] leading-[1.65] text-white/70">
          Most AI music tools turn a sentence into a finished audio file. That is fast, but you can&rsquo;t reach
          inside it, and nobody can tell you what it was learned from. Casperaki works the other way round.
        </p>
        <div className="mt-12 overflow-x-auto">
          <table className="landing-table w-full min-w-[680px] text-left">
            <thead>
              <tr>
                <th scope="col" className="w-[22%]"><span className="sr-only">Topic</span></th>
                <th scope="col" className="w-[39%] text-white/50">Prompt-to-audio generators</th>
                <th scope="col" className="w-[39%] text-white">Casperaki</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON.map((row) => (
                <tr key={row.topic}>
                  <th scope="row" className="text-white/85">{row.topic}</th>
                  <td className="text-white/50">{row.prompt}</td>
                  <td className="text-white/90">{row.casperaki}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </Reveal>
      </Wrap>
    </section>
  );
}

const STEPS: ReadonlyArray<{ title: string; body: string; slot: string; note: string }> = [
  {
    title: 'Pick a genre and a tempo',
    body: 'Ballad, bright pop, Casperaki pop, dance, Latin, organic, rock, Schlager or urban. Give it a title if you like.',
    slot: 'step-genre',
    note: 'The "Create a project" dialog with genre and tempo chosen',
  },
  {
    title: 'Get a first draft',
    body: 'Casperaki lays out sections, picks instruments that suit the genre and writes their parts. It takes a second.',
    slot: 'step-draft',
    note: 'A freshly generated song on the timeline',
  },
  {
    title: 'Make it yours',
    body: 'Reorder and resize sections, swap sounds, add or drop bars. Nothing changes unless you change it.',
    slot: 'step-edit',
    note: 'The structure view mid-edit, a section being dragged',
  },
  {
    title: 'Render and download',
    body: 'The song is mixed on our servers in under a minute. Listen in the browser, then download WAV or MP3.',
    slot: 'step-render',
    note: 'The player with a finished waveform and the download buttons',
  },
];

export function HowItWorks() {
  return (
    <section id="how" className="studio-chapter">
      <Wrap>
        <Reveal>
          <p className="studio-eyebrow">How it works</p>
          <h2 className="studio-chapter-title">From idea to finished track.</h2>
          <p className="studio-chapter-tagline">In four steps.</p>
        </Reveal>
        <ol className="mt-16 grid gap-x-8 gap-y-14 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, i) => (
            <li key={step.slot} className="studio-step flex flex-col">
              <span className="landing-step-number" aria-hidden="true">{i + 1}</span>
              <h3 className="mt-4 text-[20px] font-semibold leading-snug text-white">{step.title}</h3>
              <p className="mt-3 text-[16px] leading-[1.6] text-white/65">{step.body}</p>
              <Screenshot slot={step.slot} note={step.note} ratio="4 / 3" className="mt-6" />
            </li>
          ))}
        </ol>
      </Wrap>
    </section>
  );
}

const CONTROLS: ReadonlyArray<{ title: string; body: string; slot: string; note: string }> = [
  {
    title: 'The structure',
    body:
      'Intro, verse, chorus, bridge, outro: every section is a block you can drag into a new order, duplicate, delete or lengthen by a bar at a time. A three-minute song can become a ninety-second edit in a few clicks.',
    slot: 'control-structure',
    note: 'Structure view: the row of coloured section blocks',
  },
  {
    title: 'The sounds',
    body:
      'Each instrument is one of more than 12,000 recorded sounds, filed by family and style. Swap the bass, try a different drum kit, and only that lane changes.',
    slot: 'control-sounds',
    note: 'Sound design view: instrument cards with their sound names',
  },
  {
    title: 'The result',
    body:
      'Renders are mixed with the same effects chain every time, so the same song always sounds the same. Save a version, keep editing, render again and compare.',
    slot: 'control-render',
    note: 'Timeline with the rendered waveform under the sections',
  },
];

export function Control() {
  return (
    <section id="control" className="studio-chapter">
      <Wrap>
        <Reveal>
          <p className="studio-eyebrow">What you control</p>
          <h2 className="studio-chapter-title max-w-[16ch]">You hold the controls.</h2>
          <p className="studio-chapter-tagline">All of them.</p>
        </Reveal>
        <div className="mt-16 flex flex-col gap-20 sm:gap-28">
          {CONTROLS.map((c, i) => (
            <div
              key={c.slot}
              className={`grid items-center gap-8 md:gap-14 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] ${
                i % 2 === 1 ? 'md:[&>*:first-child]:order-2' : ''
              }`}
            >
              <div>
                <h3 className="studio-feature-title">{c.title}.</h3>
                <p className="mt-4 max-w-[48ch] text-[17px] leading-[1.65] text-white/70">{c.body}</p>
              </div>
              <Screenshot slot={c.slot} note={c.note} ratio="16 / 10" />
            </div>
          ))}
        </div>
      </Wrap>
    </section>
  );
}

function Provenance() {
  return (
    <section id="sounds" className="landing-provenance studio-chapter">
      <Wrap className="grid gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:items-start">
        <div>
          <p className="studio-eyebrow">Where the sound comes from</p>
          <h2 className="studio-chapter-title max-w-[16ch]">Made from sounds we can account for.</h2>
          <div className="mt-8 flex flex-col gap-5 max-w-[60ch] text-[17px] leading-[1.7] text-white/75">
            <p>
              Copyright trouble with AI music usually starts with training: a model learns from recordings it had
              no permission to use, and traces of them can surface in what it makes. Casperaki stays out of that.
            </p>
            <p>
              Your song is played on recorded instruments from our own library, using the arrangement and mixing
              techniques producers have always used. The AI in Casperaki helps choose and suggest. It does not
              generate audio, and it does not imitate any artist.
            </p>
            <p>
              Because every sound in a song is a named entry in the library, we can tell you exactly what went into
              it.
            </p>
          </div>
        </div>
        <dl className="landing-facts grid grid-cols-2 gap-px rounded-[6px] overflow-hidden">
          <Fact term="Recorded sounds" value="12,199" />
          <Fact term="Instrument families" value="22" />
          <Fact term="Genres" value="8" />
          <Fact term="Audio generated by a model" value="None" />
        </dl>
      </Wrap>
    </section>
  );
}

function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div className="bg-panel px-6 py-7">
      <dt className="text-[14px] text-white/55">{term}</dt>
      <dd className="landing-display mt-2 text-[36px]">{value}</dd>
    </div>
  );
}

const FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: 'Do I need to know music production?',
    a: 'No. The first draft is a complete song. Every change after that is a click or a drag, and you can always render to hear it.',
  },
  {
    q: 'Can I use the songs commercially?',
    a: '[Licence terms to be confirmed. This answer will set out what you may do with rendered songs.]',
  },
  {
    q: 'What does the AI actually do?',
    a: 'It helps with choices: which sounds suit a genre, how sections can follow each other, what a part could play. The audio itself always comes from recorded instruments.',
  },
  {
    q: 'Which formats can I download?',
    a: 'WAV for full quality and MP3 for sharing. Both come from the same render.',
  },
  {
    q: 'How do I get an account?',
    a: 'Casperaki is invite-only for now. Accounts are set up by our team.',
  },
];

function Faq() {
  return (
    <section id="faq" className="studio-chapter">
      <Wrap className="grid gap-10 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
        <h2 className="studio-chapter-title">Questions? Answers.</h2>
        <div className="flex flex-col">
          {FAQ.map((item) => (
            <details key={item.q} className="landing-faq group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[18px] text-white">
                {item.q}
                <span className="landing-faq-mark" aria-hidden="true" />
              </summary>
              <p className="pb-6 max-w-[62ch] text-[16px] leading-[1.65] text-white/65">{item.a}</p>
            </details>
          ))}
        </div>
      </Wrap>
    </section>
  );
}

function FinalCall({ onStart }: { onStart(): void }) {
  return (
    <section className="studio-final">
      <Wrap className="flex flex-col items-center gap-8 text-center">
        <h2 className="studio-chapter-title max-w-[16ch]">
          Your next song is a draft away.
        </h2>
        <div className="flex flex-col items-center gap-5">
          <PrimaryButton onClick={onStart}>Start a song</PrimaryButton>
          <span className="text-[15px] text-white/50">Invite-only for now: sign in with the account our team set up for you.</span>
        </div>
      </Wrap>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-white/[0.06] py-10">
      <Wrap className="flex flex-wrap items-center justify-between gap-4 text-[14px] text-white/45">
        <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={136} height={16} className="block h-[16px] w-auto opacity-80" />
        <span>© {new Date().getFullYear()} Casperaki</span>
      </Wrap>
    </footer>
  );
}
