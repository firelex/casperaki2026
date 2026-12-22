import { Link } from 'react-router-dom';

import { CASPERAKI64 } from '../../layout/Casperaki64Bar';
import { ChapterHead, Reveal, Tile, Wrap } from '../landing/StudioChapters';
import { srcSet } from '../start/images';
import '../../layout/casperaki64.css';

/** A real screenshot of Casperaki 64's programs (public/64/screens, cropped to the program; or a school's screen). */
function Pic({ src, alt, ratio, sized = false }: { src: string; alt: string; ratio: string; sized?: boolean }) {
  return <img src={src} srcSet={sized ? srcSet(src) : undefined} alt={alt} loading="lazy" style={{ aspectRatio: ratio }} />;
}

/** One program's chapter, in its colour (MAKE purple, BUILD cyan, THINK yellow): `--c` for its eyebrow and frames. */
function Program({ id, verb, title, tagline, children, action }: { id: 'make' | 'build' | 'think'; verb: string; title: string; tagline: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section id={id} className={`studio-chapter c64p-program c64p-${id}`}>
      <Wrap>
        <ChapterHead eyebrow={verb} title={title} tagline={tagline} />
        <div className="studio-tiles">{children}</div>
        {action ? <div className="mt-10 flex justify-center">{action}</div> : null}
      </Wrap>
    </section>
  );
}

/**
 * Casperaki 64's public page on casperaki.com (/c64; later its own domain, casperaki64.com), for parents and anyone
 * curious (owner 2026-12-22: the public page explains Casperaki 64; the child's own desktop is /64/ on the gateway).
 * The campfire scene with Make. Build. Think., then a chapter per program in its colour, then what parents decide.
 * Every picture is a real screenshot of the programs, none used twice. MAKE opens here; BUILD and THINK need a
 * Casperaki 64 account (the gateway).
 */
export function C64Page() {
  return (
    <div className="landing c64p">
      <header className="c64p-bar">
        <Link to="/c64" aria-label="Casperaki 64">
          <img src="/64/casperaki-64-logo.svg" alt="Casperaki 64" className="c64p-logo" />
        </Link>
        <nav aria-label="Casperaki 64" className="c64p-links">
          <a href="#make">Make</a>
          <a href="#build">Build</a>
          <a href="#think">Think</a>
          <a href="#parents">For parents</a>
        </nav>
        <Link to="/make" className="c64p-start">Start making</Link>
      </header>

      <section className="c64p-hero" aria-labelledby="c64-title">
        <div className="c64p-hero-text">
          <h1 id="c64-title" className="c64p-verbs">
            <span>Make.</span> <span>Build.</span> <span>Think.</span>
          </h1>
          <p className="c64p-lead">
            One computer for young makers: write songs, build your own games and play chess, with a helper that explains
            instead of doing it for you.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link to="/make" className="landing-btn landing-btn-primary">Start making</Link>
            <a href="#make" className="landing-btn landing-btn-quiet landing-btn-glass">See what is inside</a>
          </div>
        </div>
      </section>

      <main>
        <Program id="make" verb="Make" title="Make music." tagline="Songs, piano, drums and mixing." action={<Link to="/make" className="landing-btn c64p-go">Open MAKE</Link>}>
          <Tile title="Piano school." body="Follow the keys on screen and see which finger plays each note. One hand first, then both." wide natural>
            <Pic src="/start/inside/piano.webp" alt="The piano school: a score with the keys lighting up" ratio="1400 / 768" sized />
          </Tile>
          <Tile title="Drum school." body="Watch the sticks play the beat, then try it yourself." natural>
            <Pic src="/start/inside/drums.webp" alt="The drum school: the beat drawn as it plays" ratio="1200 / 842" sized />
          </Tile>
          <Tile title="Mix a real song." body="A tutor you can ask for help while you bring the vocals forward and balance the drums." full natural>
            <Pic src="/start/inside/production.webp" alt="The production school: mixing a song with a tutor" ratio="1300 / 953" sized />
          </Tile>
        </Program>

        <Program id="build" verb="Build" title="Build games." tagline="Real code, on a real console.">
          <Tile title="Your own console." body="Write a game in Lua, press Run and play it: a little 8-bit computer with a 128 by 128 screen." full natural>
            <Pic src="/64/screens/build-play.webp" alt="Sprout Dash running on the console, the sample games beside it" ratio="1456 / 784" />
          </Tile>
          <Tile title="A helper, not a cheat." body="Ask why something does not work. It points at the line and explains; parents choose hints or whole answers." wide natural>
            <Pic src="/64/screens/build-helper.webp" alt="The helper answering: change line 30, with the line lit in the code" ratio="1456 / 784" />
          </Tile>
          <Tile title="Nine lessons to start." body="From printing a word to drawing a map and making a sound. The goals tick themselves." natural>
            <Pic src="/64/screens/build-lessons.webp" alt="The lessons, the first one open with its goals" ratio="1456 / 784" />
          </Tile>
          <Tile title="Draw the sprites." body="Pixel by pixel, with the game running live beside them." natural>
            <Pic src="/64/screens/build-sprites.webp" alt="The sprite editor with the sprite sheet" ratio="1456 / 784" />
          </Tile>
          <Tile title="Build the levels." body="Place tiles on the map, screen by screen." wide natural>
            <Pic src="/64/screens/build-map.webp" alt="The map editor showing a game's levels" ratio="1456 / 784" />
          </Tile>
        </Program>

        <Program id="think" verb="Think" title="Think ahead." tagline="Puzzles, openings, and opponents who grow with you." action={<a href={`${CASPERAKI64}/chess/`} className="landing-btn c64p-go">Open THINK</a>}>
          <Tile title="A thousand checkmates." body="Mate in one and mate in two, from starter to hard, with a hint when you are stuck." wide natural>
            <Pic src="/64/screens/think-puzzle.webp" alt="A mate-in-one puzzle on the board" ratio="1140 / 765" />
          </Tile>
          <Tile title="Openings, explained." body="Watch each move with arrows and the reason for it, then practise it." natural>
            <Pic src="/64/screens/think-opening.webp" alt="The Italian Game with arrows and an explanation of the move" ratio="1140 / 765" />
          </Tile>
        </Program>

        <section id="parents" className="studio-chapter">
          <Wrap>
            <ChapterHead eyebrow="For parents" title="You decide how it helps." />
            <div className="studio-statements">
              <Reveal className="studio-statement-tile">
                <h3>Hints or answers.</h3>
                <p>The parent page sets the helper: on or off, hints only or whole explanations, and whether it may offer to change the code. A PIN keeps it yours.</p>
              </Reveal>
              <Reveal className="studio-statement-tile">
                <h3>No ads. No strangers.</h3>
                <p>Nothing to scroll and no chat with other people: just the three programs and your child&rsquo;s own work.</p>
              </Reveal>
              <Reveal className="studio-statement-tile">
                <h3>Real tools.</h3>
                <p>A real programming language, a real mixing console, real chess openings: what they learn here carries over.</p>
              </Reveal>
              <Reveal className="studio-statement-tile">
                <h3>Made for 10 to 12.</h3>
                <p>Short lessons, plain words, and a helper that asks a question back instead of handing over the answer.</p>
              </Reveal>
            </div>
          </Wrap>
        </section>

        <section className="studio-final">
          <Wrap className="flex flex-col items-center gap-8 text-center">
            <h2 className="c64p-verbs c64p-final">
              <span>Make.</span> <span>Build.</span> <span>Think.</span>
            </h2>
            <Link to="/make" className="landing-btn landing-btn-primary">Start making</Link>
            <span className="text-[15px] text-white/50">Build and Think open with a Casperaki 64 account.</span>
          </Wrap>
        </section>
      </main>
    </div>
  );
}
