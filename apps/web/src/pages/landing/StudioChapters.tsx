import { useEffect, useRef, type ReactNode } from 'react';

import { srcSet } from '../start/images';
import { Screenshot } from './Screenshot';
import './studio.css';

/**
 * Casperaki Studio's chapters, under the start page's opening (owner 2026-12-21: the start page's opening, then these):
 * How it works, What you control, Mixing, Sounds, The difference, Questions and a last call. Laid out like Apple's
 * product pages: a centred opening per chapter, tiles wide and narrow in turn, each rising into view as it scrolls in
 * (Reveal). Every picture is a real screenshot of the app, none used twice (test/landing-screens.test.tsx).
 * `action`: the last call's button (Start a song).
 */
export function StudioChapters({ action }: { action: ReactNode }) {
  return (
    <>
      <HowItWorks />
      <Control />
      <Mixing />
      <Provenance />
      <Difference />
      <Faq />
      <FinalCall action={action} />
    </>
  );
}

export function Wrap({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1240px] px-4 sm:px-8 ${className}`}>{children}</div>;
}

/**
 * Rises into view the first time it scrolls in. The hidden state is only set once this has run in the browser
 * (data-reveal on the element), so the page reads fully without it, and not at all under reduced motion (CSS).
 */
export function Reveal({ children, className = '', as: Tag = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' }) {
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

/** A chapter's opening, centred: a small red word, a large headline, a dimmer tagline. */
export function ChapterHead({ eyebrow, title, tagline }: { eyebrow: string; title: string; tagline?: string }) {
  return (
    <Reveal className="studio-chapter-head">
      <p className="studio-eyebrow">{eyebrow}</p>
      <h2 className="studio-chapter-title">{title}</h2>
      {tagline ? <p className="studio-chapter-tagline">{tagline}</p> : null}
    </Reveal>
  );
}

/** A feature tile: a short title, one sentence, and its picture under them. `wide`: spans more of the grid; `full`:
 *  all of it; `natural`: the picture whole, at its own shape (not cropped to 16:10). */
export function Tile({ title, body, wide = false, full = false, natural = false, children }: { title: string; body: string; wide?: boolean; full?: boolean; natural?: boolean; children: ReactNode }) {
  return (
    <Reveal className={`studio-tile${wide ? ' studio-tile-wide' : ''}${full ? ' studio-tile-full' : ''}${natural ? ' studio-tile-natural' : ''}`}>
      <div className="studio-tile-text">
        <h3>{title}</h3>
        <p>{body}</p>
      </div>
      <div className="studio-tile-picture">{children}</div>
    </Reveal>
  );
}

/** A real screenshot of the app from public/landing/screens (`slot`), with what it shows as its alt text. `ratio`:
 *  the picture's own shape (width / height) for one cropped to its subject, shown whole; otherwise 16:10. */
const Shot = ({ slot, note, ratio = '16 / 10' }: { slot: string; note: string; ratio?: string }) => <Screenshot slot={slot} note={note} ratio={ratio} />;

/** How it works: the sequencer once, large (Studio with a song open); then where a song starts and ends. */
export function HowItWorks() {
  return (
    <section id="how" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="How it works" title="A song in a second." tagline="Then make it yours." />
        <Reveal className="studio-stage studio-stage-picture">
          <img src="/start/inside/studio.webp" srcSet={srcSet('/start/inside/studio.webp')} sizes="(max-width: 1240px) 100vw, 1176px" alt="Casperaki Studio with a song open: its sections on top, one row of blocks per instrument" loading="lazy" />
        </Reveal>
        <div className="studio-tiles">
          <Tile title="Pick a genre." body="Ballad, bright pop, dance, Latin, rock, Schlager, urban and more. A first draft in a second." wide>
            <Shot slot="step-genre" note="The New song dialog with genre and tempo chosen" />
          </Tile>
          <Tile title="Start from a melody." body="738 melodies to begin with, each with its chords, by section and style." natural>
            <Shot slot="melody-library" note="The melody library: a melody as a score with its chords" ratio="1126 / 620" />
          </Tile>
          <Tile title="Write the words." body="The sung melody as a score with its lyrics. Click a word to change it." natural>
            <Shot slot="vocal-score" note="A vocal part as a score with its lyrics and chords" ratio="1136 / 520" />
          </Tile>
          <Tile title="Render. Download." body="Mixed in under a minute: MP3, WAV, stems, MIDI, or a project for REAPER or Logic." wide>
            <Shot slot="step-render" note="The Export window: MP3, WAV, stems, MIDI, REAPER and Logic Pro" />
          </Tile>
        </div>
      </Wrap>
    </section>
  );
}

/** What you control: the sounds (the library, swapping one) and your songs. */
export function Control() {
  return (
    <section id="control" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="What you control" title="You hold the controls." tagline="All of them." />
        <div className="studio-tiles">
          <Tile title="Twelve thousand sounds." body="Keys, synths, guitars, strings, drums and loops, each with its settings. Press play to hear one." wide natural>
            <Shot slot="sound-library" note="The sound library: keys, with one sound's settings on the right" ratio="1456 / 734" />
          </Tile>
          <Tile title="Swap one sound." body="Try another bass or drum kit. Only that lane changes.">
            <Shot slot="control-sounds" note="Choosing a new sound for a lane" />
          </Tile>
          <Tile title="Every song, kept." body="Pick up where you left off: all your songs in one place, newest first." full>
            <img src="/start/inside/songs.webp" srcSet={srcSet('/start/inside/songs.webp')} sizes="(max-width: 1240px) 100vw, 1176px" alt="Your songs in Casperaki Studio" loading="lazy" />
          </Tile>
        </div>
      </Wrap>
    </section>
  );
}

/** Mixing: the console (a tall screenshot, shown whole), two effect windows, and learning a part. */
export function Mixing() {
  return (
    <section id="mix" className="studio-chapter">
      <Wrap>
        <ChapterHead eyebrow="Mixing" title="Turn your mix all the way up." tagline="On a real console." />
        <div className="studio-tiles">
          <Tile title="Every part its own space." body="Faders, panning and sends for the vocals, the drums and every instrument." natural>
            <img src="/start/inside/console.webp" srcSet={srcSet('/start/inside/console.webp')} sizes="(max-width: 900px) 100vw, 40vw" alt="The mixing console: a channel for every instrument and the vocals" loading="lazy" />
          </Tile>
          <Tile title="Real reverb." body="Plate, room and hall, with their decay drawn as you change them." wide natural>
            <Shot slot="fx-reverb" note="A plate reverb's window: its decay as a spectrogram, and its controls" ratio="734 / 353" />
          </Tile>
          <Tile title="Shape the tone." body="EQ, compression and saturation on every channel and bus." wide natural>
            <Shot slot="fx-eq" note="An EQ's window with its controls" ratio="734 / 353" />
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

function FinalCall({ action }: { action: ReactNode }) {
  return (
    <section className="studio-final">
      <Wrap className="flex flex-col items-center gap-8 text-center">
        <h2 className="studio-chapter-title max-w-[16ch]">Your next song is a draft away.</h2>
        <div className="flex flex-col items-center gap-5">
          {action}
          <span className="text-[15px] text-white/50">Invite-only for now: sign in with the account our team set up for you.</span>
        </div>
      </Wrap>
    </section>
  );
}
