import '@fontsource-variable/archivo/wdth.css';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import './tv.css';
import { useLeaveIsolation, VideoSection } from './TvPage';
import { SOURCE_FILES } from './sources';
import { ARTISTS, shownImage, VIDEOS, type Artist } from './videos';

/** A pop star's page on Showcase (/showcase/<id>), for fans and press: the backstory, the music video (a YouTube player,
 *  so the brain serves the page without cross-origin isolation, like Showcase), the model card, and a press kit (who
 *  the artist is, plainly, and the downloads: model card, stills, song, music video). */
export function ArtistPage() {
  const { artist: id } = useParams();
  const isolationError = useLeaveIsolation();
  const [playing, setPlaying] = useState<string | undefined>(undefined);
  const artist = ARTISTS.find((a) => a.id === id);
  const top = useRef<HTMLDivElement>(null);
  // a singer's page opens at its top, whatever was scrolled before (scrollIntoView moves whichever element scrolls).
  // A block body: the effect must return nothing, since newer browsers' scrollIntoView returns a promise and React
  // would call it as the cleanup on leaving the page ("… is not a function").
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' });
  }, [id]);
  return (
    <div ref={top} className="landing tv-page min-h-full">
      <header className="flex items-center justify-between gap-6 px-5 py-5 sm:px-8">
        <Link to="/" reloadDocument aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
        <Link to="/showcase" className="text-[16px] text-white/75 hover:text-white">
          ← Showcase
        </Link>
      </header>
      <main>
        {isolationError ? (
          <p className="px-5 pb-4 text-[15px] text-err sm:px-8" role="alert">
            {isolationError}
          </p>
        ) : null}
        {artist ? <ArtistBody artist={artist} playing={playing} onWatch={setPlaying} /> : <p className="px-5 py-10 text-white/70 sm:px-8">No pop star called "{id}" on Showcase.</p>}
      </main>
    </div>
  );
}

function ArtistBody({ artist, playing, onWatch }: { artist: Artist; playing: string | undefined; onWatch(url: string): void }) {
  const videos = VIDEOS.filter((v) => v.artistId === artist.id);
  const file = (url: string) => url.split('/').pop()!;
  return (
    <>
      <section className="grid gap-8 px-5 pb-12 sm:px-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:items-center">
        <img src={shownImage(artist.portrait)} alt={artist.portraitAlt} className="aspect-[4/5] w-full rounded-2xl object-cover" />
        <div>
          <h1 className="landing-display text-[clamp(56px,8vw,120px)] leading-none">{artist.name}</h1>
          <p className="mt-4 text-[clamp(20px,2vw,28px)] text-white/85">{artist.tagline}</p>
          <div className="mt-8 flex flex-col gap-4 text-[18px] leading-[1.6] text-white/80">
            {artist.backstory.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </div>
      </section>

      {videos.map((video) => (
        <VideoSection key={video.mp3} video={video} playing={playing === video.youtube} onWatch={() => onWatch(video.youtube)} />
      ))}

      <section className="px-5 py-12 sm:px-8" aria-labelledby="model-card">
        <h2 id="model-card" className="landing-display text-[clamp(32px,4vw,56px)]">
          Model card
        </h2>
        <a href={artist.modelCard} download={`${artist.name} - model card.jpg`} className="mt-6 block">
          <img src={shownImage(artist.modelCard)} alt={`${artist.name}'s model card: portrait, details, and front, side and back views`} className="w-full rounded-2xl" />
        </a>
      </section>

      <section className="px-5 pb-16 sm:px-8" aria-labelledby="press">
        <h2 id="press" className="landing-display text-[clamp(32px,4vw,56px)]">
          Press kit
        </h2>
        <p className="mt-4 max-w-[60ch] text-[17px] leading-[1.6] text-white/80">{artist.about}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={artist.modelCard} download={`${artist.name} - model card.jpg`} className="landing-btn landing-btn-quiet landing-btn-glass !h-12">
            Model card (JPG)
          </a>
          {videos.map((v) => (
            <a key={v.mp3} href={v.mp3} download={`${v.artist} - ${v.song}.mp3`} className="landing-btn landing-btn-quiet landing-btn-glass !h-12">
              {v.song} (MP3)
            </a>
          ))}
          <a href={artist.musicVideo} download={file(artist.musicVideo)} className="landing-btn landing-btn-quiet landing-btn-glass !h-12">
            Music video (MP4)
          </a>
          <a href={SOURCE_FILES.url} target="_blank" rel="noreferrer" className="landing-btn landing-btn-quiet landing-btn-glass !h-12">
            Source files ({SOURCE_FILES.licence})
          </a>
        </div>
        <h3 className="mt-10 text-[20px] text-white/90">Stills</h3>
        <ul className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
          {artist.stills.map((s, i) => (
            <li key={s}>
              <a href={s} download={`${artist.name} - still ${i + 1}.jpg`} className="group block overflow-hidden rounded-xl">
                <img src={shownImage(s)} alt={`${artist.name}, still ${i + 1} from the music video`} className="aspect-video w-full object-cover transition-transform group-hover:scale-[1.03]" loading="lazy" />
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
