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
        <Mixing />
        <Provenance />
        <Difference />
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
          <a href="#mix">Mixing</a>
          <a href="#sounds">Sounds</a>
          <a href="#faq">Questions</a>
        </nav>
        <button type="button" onClick={onStart} className="studio-bar-start">Start a song</button>
      </div>
    </SiteHeader>
  );
}

/** The opening (the owner's, kept from the first Studio page): the studio at night behind the headline. */
function Hero({ onStart }: { onStart(): void }) {
  return (
    <section id="top">
      <div className="relative isolate overflow-hidden">
        <picture>
          <source
            media="(max-width: 767px)"
            srcSet="/landing/studio-portrait-750.webp 750w, /landing/studio-portrait.webp 1122w"
            sizes="100vw"
          />
          <img
            src="/landing/studio-wide.webp"
            srcSet="/landing/studio-wide-1100.webp 1100w, /landing/studio-wide.webp 1774w"
            sizes="100vw"
            alt="A recording studio at night: mixing desk, monitors, keyboard and a gold record on the wall"
            fetchPriority="high"
            className="absolute inset-0 -z-10 h-full w-full object-cover object-[center_bottom] md:object-[left_center]"
          />
        </picture>
        <div className="landing-hero-shade absolute inset-0 -z-10" aria-hidden="true" />
        <Wrap className="flex min-h-[min(86vh,760px)] md:min-h-[min(82vh,52vw)] flex-col justify-start md:justify-center pt-20 pb-16 md:py-24">
          <p className="studio-eyebrow">Casperaki Studio</p>
          <h1 className="landing-display mt-2 text-[clamp(42px,6vw,92px)] max-w-[12ch]">Pop deserves better.</h1>
          <p className="landing-tagline mt-3 text-[clamp(22px,2.4vw,36px)]">Let&rsquo;s make it so.</p>
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <PrimaryButton onClick={onStart}>Start a song</PrimaryButton>
            <a href="#highlights" className="landing-btn landing-btn-quiet landing-btn-glass">See the highlights</a>
          </div>
        </Wrap>
      </div>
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

/** A chapter's opening, centred: a small red word, a large headline, a dimmer tagline. */
function ChapterHead({ eyebrow, title, tagline }: { eyebrow: string; title: string; tagline?: string }) {
  return (
    <Reveal className="studio-chapter-head">
      <p className="studio-eyebrow">{eyebrow}</p>
      <h2 className="studio-chapter-title">{title}</h2>
      {tagline ? <p className="studio-chapter-tagline">{tagline}</p> : null}
    </Reveal>
  );
}

/** A feature tile: a short title, one sentence, and its picture under them. `wide`: spans more of the grid. */
function Tile({ title, body, wide = false, children }: { title: string; body: string; wide?: boolean; children: ReactNode }) {
  return (
    <Reveal className={`studio-tile${wide ? ' studio-tile-wide' : ''}`}>
      <div className="studio-tile-text">
        <h3>{title}</h3>
        <p>{body}</p>
      </div>
      <div className="studio-tile-picture">{children}</div>
    </Reveal>
  );
}

const STEPS: ReadonlyArray<{ title: string; body: string; slot: string; note: string }> = [
  { title: 'Pick a genre.', body: 'Ballad, bright pop, dance, Latin, rock, Schlager, urban and more. Choose a tempo.', slot: 'step-genre', note: 'The "Create a project" dialog with genre and tempo chosen' },
  { title: 'Get a draft.', body: 'Sections, instruments and their parts, laid out in a second.', slot: 'step-draft', note: 'A freshly generated song on the timeline' },
  { title: 'Make it yours.', body: 'Reorder, resize, swap sounds. Nothing changes unless you change it.', slot: 'step-edit', note: 'The structure view mid-edit, a section being dragged' },
  { title: 'Render. Download.', body: 'Mixed in under a minute. WAV for quality, MP3 for sharing.', slot: 'step-render', note: 'The player with a finished waveform and the download buttons' },
];

/** How it works: the chapter's big picture is a song being laid out (ArrangementHero), then the four steps as
 *  tiles, wide and narrow in turn. */
export function HowItWorks() {
  return (
    <section id="how" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="How it works" title="A song in a second." tagline="Then make it yours." />
        <Reveal className="studio-stage">
          <ArrangementHero />
          <p className="studio-stage-note">A song in Casperaki: nine sections, five instruments. Each lane is a named sound; each block can be moved, stretched, copied or replaced.</p>
        </Reveal>
        <div className="studio-tiles">
          {STEPS.map((step, i) => (
            <Tile key={step.slot} title={step.title} body={step.body} wide={i === 0 || i === 3}>
              <Screenshot slot={step.slot} note={step.note} ratio="16 / 10" />
            </Tile>
          ))}
        </div>
      </Wrap>
    </section>
  );
}

const CONTROLS: ReadonlyArray<{ title: string; body: string; slot: string; note: string }> = [
  { title: 'The structure.', body: 'Every section is a block: drag it, copy it, lengthen it a bar at a time.', slot: 'control-structure', note: 'Structure view: the row of coloured section blocks' },
  { title: 'The sounds.', body: 'More than 12,000 recorded instruments. Swap one, and only that lane changes.', slot: 'control-sounds', note: 'Sound design view: instrument cards with their sound names' },
  { title: 'The result.', body: 'The same song always renders the same. Save a version, keep going, compare.', slot: 'control-render', note: 'Timeline with the rendered waveform under the sections' },
];

/** What you control: one large picture of the song in Studio, then the three controls side by side. */
export function Control() {
  return (
    <section id="control" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="What you control" title="You hold the controls." tagline="All of them." />
        {/* The chapter's large picture (to be replaced by the owner's picture for this chapter). */}
        <Reveal className="studio-stage studio-stage-picture">
          <img src="/start/inside/songs.webp" srcSet={srcSet('/start/inside/songs.webp')} sizes="(max-width: 1240px) 100vw, 1176px" alt="Your songs in Casperaki Studio" loading="lazy" />
        </Reveal>
        <div className="studio-tiles studio-tiles-three">
          {CONTROLS.map((c) => (
            <Tile key={c.slot} title={c.title} body={c.body}>
              <Screenshot slot={c.slot} note={c.note} ratio="4 / 3" />
            </Tile>
          ))}
        </div>
      </Wrap>
    </section>
  );
}

/** Mixing: the console across the width, then learning a part. */
function Mixing() {
  return (
    <section id="mix" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="Mixing" title="Turn your mix all the way up." tagline="On a real console." />
        {/* The chapter's large picture (to be replaced by the owner's picture for this chapter). */}
        <Reveal className="studio-stage studio-stage-picture">
          <img src="/start/inside/console.webp" srcSet={srcSet('/start/inside/console.webp')} sizes="(max-width: 1240px) 100vw, 1176px" alt="The mixing console: a channel for every instrument and the vocals" loading="lazy" />
        </Reveal>
        <div className="studio-tiles">
          <Tile title="Every part its own space." body="Faders, panning and effects for the vocals, the drums and each instrument." wide>
            <img src="/start/inside/studio.webp" srcSet={srcSet('/start/inside/studio.webp')} sizes="(max-width: 900px) 100vw, 60vw" alt="A song open in Studio" loading="lazy" />
          </Tile>
          <Tile title="Learn any part." body="Follow the score and see each key light up as the note plays.">
            <img src="/start/inside/learn.webp" srcSet={srcSet('/start/inside/learn.webp')} sizes="(max-width: 900px) 100vw, 40vw" alt="A part as a score, with a keyboard lighting up" loading="lazy" />
          </Tile>
        </div>
      </Wrap>
    </section>
  );
}

/** Where the sound comes from: the figures, large, and the reason in three sentences. */
function Provenance() {
  return (
    <section id="sounds" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="Sounds" title="Made from sounds we can account for." />
        <Reveal>
          <dl className="studio-figures">
            <Fact term="Recorded sounds" value="12,199" />
            <Fact term="Instrument families" value="22" />
            <Fact term="Genres" value="8" />
            <Fact term="Audio generated by a model" value="None" />
          </dl>
        </Reveal>
        <Reveal className="studio-prose">
          <p>
            Copyright trouble with AI music usually starts with training: a model learns from recordings it had no
            permission to use, and traces of them surface in what it makes. Casperaki stays out of that.
          </p>
          <p>
            Your song is played on recorded instruments from our own library, with the arrangement and mixing techniques
            producers have always used. The AI helps choose and suggest. It does not generate audio, and it does not
            imitate any artist. Every sound in a song is a named entry in the library, so we can tell you exactly what
            went into it.
          </p>
        </Reveal>
      </Wrap>
    </section>
  );
}

function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div>
      <dd className="studio-figure">{value}</dd>
      <dt className="studio-figure-term">{term}</dt>
    </div>
  );
}

/** The difference from prompt-to-audio generators, as four statements: Casperaki's way large, the other way small. */
const DIFFERENCES: ReadonlyArray<{ title: string; casperaki: string; others: string }> = [
  { title: 'Real instruments.', casperaki: 'Recorded instruments from our library, played note by note and mixed like a studio session.', others: 'Generators: a model makes the waveform, learned from existing recordings.' },
  { title: 'AI that suggests.', casperaki: 'It helps choose sounds that suit a genre. The audio is never generated by a model.', others: 'Generators: the model decides melody, sound, structure and mix at once.' },
  { title: 'Change one part.', casperaki: 'Edit that part. The rest of the song stays exactly as it was.', others: 'Generators: rewrite the prompt and hope the parts you liked survive.' },
  { title: 'Know what is in it.', casperaki: 'Every sound is a named instrument from the library, listed in the song.', others: 'Generators: hard to say what the model drew on.' },
];

function Difference() {
  return (
    <section className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="The difference" title="Not a prompt box." tagline="A production you can open up." />
        <div className="studio-statements">
          {DIFFERENCES.map((d) => (
            <Reveal key={d.title} className="studio-statement-tile">
              <h3>{d.title}</h3>
              <p>{d.casperaki}</p>
              <p className="studio-others">{d.others}</p>
            </Reveal>
          ))}
        </div>
      </Wrap>
    </section>
  );
}

const FAQ: ReadonlyArray<{ q: string; a: string }> = [
  { q: 'Do I need to know music production?', a: 'No. The first draft is a complete song. Every change after that is a click or a drag, and you can always render to hear it.' },
  { q: 'Can I use the songs commercially?', a: '[Licence terms to be confirmed. This answer will set out what you may do with rendered songs.]' },
  { q: 'What does the AI actually do?', a: 'It helps with choices: which sounds suit a genre, how sections can follow each other, what a part could play. The audio itself always comes from recorded instruments.' },
  { q: 'Which formats can I download?', a: 'WAV for full quality and MP3 for sharing. Both come from the same render.' },
  { q: 'How do I get an account?', a: 'Casperaki is invite-only for now. Accounts are set up by our team.' },
];

function Faq() {
  return (
    <section id="faq" className="studio-chapter">
      <Wrap className="max-w-[880px]">
        <ChapterHead eyebrow="Questions" title="Questions? Answers." />
        <div className="mt-12 flex flex-col">
          {FAQ.map((item) => (
            <details key={item.q} className="landing-faq group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[19px] font-semibold text-white">
                {item.q}
                <span className="landing-faq-mark" aria-hidden="true" />
              </summary>
              <p className="pb-6 max-w-[62ch] text-[17px] leading-[1.6] text-white/65">{item.a}</p>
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
        <h2 className="studio-chapter-title max-w-[16ch]">Your next song is a draft away.</h2>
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
