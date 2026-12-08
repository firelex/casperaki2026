import '@fontsource-variable/archivo/wdth.css';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { SiteHeader } from '../../layout/SiteHeader';

import { youtubeEmbed } from '../tv/youtube';

import { EXAMPLE_CASTINGS, type ExampleCasting } from './castings';

/** 1 in 360 Talent for visitors who are not signed in (/talent): what it is, how a casting works, and three example
 *  castings made in the app with Showcase's artists (docs/superpowers/specs/2026-12-07-app-details-pages-design.md). */
const STEPS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: 'Design your singer',
    body: 'In the dressing room you choose their hair, their clothes and their look, give them a name and a backstory, and pick the voice they sing and speak with.',
  },
  {
    title: 'Pick your song',
    body: 'Choose one of the songs your singer has sung in Casperaki Studio. The performance is the song’s opening: the intro, a verse and the first chorus.',
  },
  {
    title: 'The casting',
    body: 'It plays live in your browser. Your singer waits backstage, walks out on stage and meets the four judges, who chat with them, watch the performance and give their verdict.',
  },
  {
    title: 'Export',
    body: 'Save the whole casting as an MP4 video, made on your own computer, ready to share.',
  },
];

/** One example casting: its poster until Play, then the YouTube player in its place. */
export function ExampleCastingVideo({ casting, playing, onPlay }: { casting: ExampleCasting; playing: boolean; onPlay(): void }) {
  const label = `${casting.artist} · ${casting.song}: casting`;
  return playing ? (
    <iframe
      src={youtubeEmbed(casting.youtube)}
      title={label}
      className="aspect-video w-full rounded-xl bg-black"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
    />
  ) : (
    <button type="button" onClick={onPlay} className="group relative block aspect-video w-full overflow-hidden rounded-xl bg-black" aria-label={`Play the casting: ${casting.artist}, ${casting.song}`}>
      <img src={casting.poster} alt="" className="h-full w-full object-cover transition group-hover:opacity-80" />
      <span className="landing-btn landing-btn-primary pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" aria-hidden="true">
        ▶ Play
      </span>
    </button>
  );
}

export function TalentInfoPage() {
  const [playing, setPlaying] = useState<string | null>(null);
  return (
    <div className="landing start-page">
      <SiteHeader />
      <main className="mx-auto max-w-[1240px] px-5 pb-24 pt-16 sm:px-8">
        <p className="text-[15px] text-white/60">1 in 360 Talent</p>
        <h1 className="landing-display mt-3 max-w-[18ch] text-[clamp(36px,4.4vw,64px)]">Your singer. Four judges. One audition.</h1>
        <p className="mt-5 max-w-[56ch] text-[18px] leading-[1.55] text-white/80">
          Create your own pop star, give them your song and send them to a talent-show casting. The judges talk, your
          singer performs, and the verdict is theirs.
        </p>

        <section aria-labelledby="how-title" className="mt-20 border-t border-white/[0.06] pt-16">
          <h2 id="how-title" className="landing-heading">How it works</h2>
          <ol className="mt-12 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex flex-col">
                <span className="landing-step-number" aria-hidden="true">
                  {i + 1}
                </span>
                <h3 className="mt-4 text-[20px] font-semibold leading-snug text-white">{step.title}</h3>
                <p className="mt-3 text-[16px] leading-[1.6] text-white/65">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="examples-title" className="mt-20 border-t border-white/[0.06] pt-16">
          <h2 id="examples-title" className="landing-heading">Three castings</h2>
          <p className="mt-4 max-w-[60ch] text-[17px] leading-[1.6] text-white/70">
            Made in 1 in 360 Talent with the artists from{' '}
            <Link to="/showcase" reloadDocument className="underline decoration-white/30 underline-offset-4 hover:decoration-white">
              Showcase
            </Link>
            , exactly as the app exports them, then put on YouTube.
          </p>
          <ul className="mt-10 grid gap-10 lg:grid-cols-3">
            {EXAMPLE_CASTINGS.map((c) => (
              <li key={c.youtube}>
                <ExampleCastingVideo casting={c} playing={playing === c.youtube} onPlay={() => setPlaying(c.youtube)} />
                <p className="mt-3 text-[17px] text-white">
                  {c.artist} <span className="text-white/60">· {c.song}</span>
                </p>
              </li>
            ))}
          </ul>
        </section>

        <div className="mt-20 flex flex-wrap gap-3">
          <Link to="/sign-in?return_to=%2Ftalent" className="landing-btn landing-btn-primary">
            Sign in to start a casting
          </Link>
          <Link to="/" className="landing-btn landing-btn-quiet">
            Back to the start page
          </Link>
        </div>
      </main>
    </div>
  );
}
