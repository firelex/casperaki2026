import '@fontsource-variable/archivo/wdth.css';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import './tv.css';
import { SOURCE_FILES } from './sources';
import { ARTISTS, VIDEOS, type MusicVideo } from './videos';
import { youtubeEmbed } from './youtube';

/** Set while Showcase reloads itself to leave cross-origin isolation (once per arrival, so a server that still isolates
 *  the page shows an error instead of reloading for ever). */
const RELOADED = 'showcase-left-isolation';

/** Leaves cross-origin isolation when Showcase (or a singer's page) arrives isolated: reloads once; the message to
 *  show when even the reloaded page is isolated (the server isolates it). */
export function useLeaveIsolation(): string | undefined {
  const [isolationError, setIsolationError] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!window.crossOriginIsolated) {
      sessionStorage.removeItem(RELOADED);
      return;
    }
    if (sessionStorage.getItem(RELOADED) !== null) {
      sessionStorage.removeItem(RELOADED);
      setIsolationError('The videos cannot play here: this page was served cross-origin isolated, which blocks YouTube players.');
      return;
    }
    sessionStorage.setItem(RELOADED, '1');
    window.location.replace(window.location.href);
  }, []);
  return isolationError;
}

/** Showcase (at /showcase; /tv redirects there), for everyone (signed in or not): the music videos, each played in
 *  place by a YouTube player, with its song to download. YouTube frames cannot play on a cross-origin
 *  isolated page, so the brain serves Showcase without isolation (apps/brain/src/web/isolation.ts); reached by a link
 *  from an isolated page of the app, it loads itself afresh once, and its own links out load their page afresh. */
export function TvPage() {
  const isolationError = useLeaveIsolation();
  const [search] = useSearchParams();
  const chosen = search.get('artist');
  const shown = chosen === null ? VIDEOS : VIDEOS.filter((v) => v.artistId === chosen);
  const [playing, setPlaying] = useState<string | undefined>(undefined);
  return (
    <div className="landing tv-page min-h-full">
      <header className="flex items-center justify-between gap-6 px-5 py-5 sm:px-8">
        <Link to="/" reloadDocument aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
        <h1 className="text-[16px] text-white/75">Showcase</h1>
      </header>
      <main>
        {isolationError ? (
          <p className="px-5 pb-4 text-[15px] text-err sm:px-8" role="alert">
            {isolationError}
          </p>
        ) : null}
        <nav aria-label="Pop stars" className="flex flex-wrap gap-2 px-5 pb-5 sm:px-8">
          <Link to="/showcase" className={chosen === null ? 'tv-chip is-on' : 'tv-chip'}>
            All
          </Link>
          {ARTISTS.map((a) => (
            <Link key={a.id} to={`/showcase?artist=${a.id}`} className={chosen === a.id ? 'tv-chip is-on' : 'tv-chip'}>
              {a.name}
            </Link>
          ))}
        </nav>
        {shown.length === 0 ? <p className="px-5 pb-8 text-white/70 sm:px-8">No pop star called "{chosen}" on Showcase.</p> : null}
        {shown.map((video) => (
          <VideoSection
            key={video.mp3}
            video={video}
            playing={playing === video.youtube}
            onWatch={() => setPlaying(video.youtube)}
          />
        ))}
        <p className="px-5 py-10 text-[15px] text-white/70 sm:px-8">
          The songs and videos in full, with the vocal takes, video scripts, stills and model cards that made them:{' '}
          <a href={SOURCE_FILES.url} target="_blank" rel="noreferrer" className="underline decoration-white/30 underline-offset-4 hover:decoration-white">
            on Hugging Face
          </a>
          , free to remix for non-commercial use (
          <a href={SOURCE_FILES.licenceUrl} target="_blank" rel="noreferrer" className="underline decoration-white/30 underline-offset-4 hover:decoration-white">
            {SOURCE_FILES.licence}
          </a>
          ).
        </p>
      </main>
    </div>
  );
}

/** One video: its picture until Play, then the YouTube player in its place (one video plays at a time). */
export function VideoSection({ video, playing, onWatch }: { video: MusicVideo; playing: boolean; onWatch(): void }) {
  return (
    <section className={playing ? 'tv-video is-playing' : 'tv-video'} aria-label={`${video.song} by ${video.artist}`}>
      {playing ? (
        <iframe
          src={youtubeEmbed(video.youtube)}
          title={`${video.song} by ${video.artist}: music video`}
          className="tv-video-player"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      ) : (
        <img src={video.image} alt={video.imageAlt} className="tv-video-image" />
      )}
      <div className="tv-video-text">
        <h2 className="landing-display text-[clamp(40px,5.4vw,84px)]">{video.song}</h2>
        <p className="mt-3 text-[clamp(20px,1.8vw,26px)] text-white/85">
          <Link to={`/showcase/${video.artistId}`} className="underline decoration-white/30 underline-offset-4 hover:decoration-white">
            {video.artist}
          </Link>
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {playing ? (
            <a href={video.youtube} target="_blank" rel="noreferrer" className="landing-btn landing-btn-quiet landing-btn-glass !h-12">
              Open on YouTube
            </a>
          ) : (
            <button type="button" onClick={onWatch} className="landing-btn landing-btn-primary">
              ▶ Play the video
            </button>
          )}
          <a href={video.mp3} download={`${video.artist} - ${video.song}.mp3`} className="landing-btn landing-btn-quiet landing-btn-glass !h-12">
            Download MP3
          </a>
        </div>
      </div>
    </section>
  );
}
