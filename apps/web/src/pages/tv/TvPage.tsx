import '@fontsource-variable/archivo/wdth.css';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import './tv.css';
import { VIDEOS, type MusicVideo } from './videos';
import { youtubeEmbed } from './youtube';

/** Set while Showcase reloads itself to leave cross-origin isolation (once per arrival, so a server that still isolates
 *  the page shows an error instead of reloading for ever). */
const RELOADED = 'showcase-left-isolation';

/** Showcase (at /showcase; /tv redirects there), for everyone (signed in or not): the music videos, each played in
 *  place by a YouTube player, with its song to hear and download. YouTube frames cannot play on a cross-origin
 *  isolated page, so the brain serves Showcase without isolation (apps/brain/src/web/isolation.ts); reached by a link
 *  from an isolated page of the app, it loads itself afresh once, and its own links out load their page afresh. */
export function TvPage() {
  const main = useRef<HTMLElement>(null);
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
  const [playing, setPlaying] = useState<string | undefined>(undefined);
  /** One song at a time: starting one pauses the others. */
  const pauseOthers = (playing: HTMLAudioElement) => {
    for (const audio of main.current!.querySelectorAll('audio')) if (audio !== playing) audio.pause();
  };
  return (
    <div className="landing tv-page min-h-full">
      <header className="flex items-center justify-between gap-6 px-5 py-5 sm:px-8">
        <Link to="/" reloadDocument aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
        <h1 className="text-[16px] text-white/75">Showcase</h1>
      </header>
      <main ref={main}>
        {isolationError ? (
          <p className="px-5 pb-4 text-[15px] text-err sm:px-8" role="alert">
            {isolationError}
          </p>
        ) : null}
        {VIDEOS.map((video) => (
          <VideoSection
            key={video.mp3}
            video={video}
            playing={playing === video.youtube}
            onWatch={() => {
              for (const audio of main.current!.querySelectorAll('audio')) audio.pause();
              setPlaying(video.youtube);
            }}
            onPlay={pauseOthers}
          />
        ))}
      </main>
    </div>
  );
}

/** One video: its picture until Play, then the YouTube player in its place (one video plays at a time). */
export function VideoSection({ video, playing, onWatch, onPlay }: { video: MusicVideo; playing: boolean; onWatch(): void; onPlay(audio: HTMLAudioElement): void }) {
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
        <p className="mt-3 text-[clamp(20px,1.8vw,26px)] text-white/85">{video.artist}</p>
        <audio
          controls
          preload="metadata"
          src={video.mp3}
          aria-label={`${video.song} by ${video.artist}`}
          onPlay={(e) => onPlay(e.currentTarget)}
          className="mt-7 w-full max-w-[440px]"
        />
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
