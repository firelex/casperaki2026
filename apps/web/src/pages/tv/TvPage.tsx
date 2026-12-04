import '@fontsource-variable/archivo/wdth.css';
import { useRef } from 'react';
import { Link } from 'react-router-dom';

import { VIDEOS, type MusicVideo } from './videos';

/** Casperaki TV, for everyone (signed in or not): the music videos, each with its song to hear and download. The videos
 *  are links to YouTube, not embedded players: the site's cross-origin isolation blocks YouTube frames. */
export function TvPage() {
  const main = useRef<HTMLElement>(null);
  /** One song at a time: starting one pauses the others. */
  const pauseOthers = (playing: HTMLAudioElement) => {
    for (const audio of main.current!.querySelectorAll('audio')) if (audio !== playing) audio.pause();
  };
  return (
    <div className="landing tv-page min-h-full">
      <header className="flex items-center justify-between gap-6 px-5 py-5 sm:px-8">
        <Link to="/" aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
        <h1 className="text-[16px] text-white/75">Casperaki TV</h1>
      </header>
      <main ref={main}>
        {VIDEOS.map((video) => (
          <VideoSection key={video.mp3} video={video} onPlay={pauseOthers} />
        ))}
      </main>
    </div>
  );
}

function VideoSection({ video, onPlay }: { video: MusicVideo; onPlay(audio: HTMLAudioElement): void }) {
  return (
    <section className="tv-video" aria-label={`${video.song} by ${video.artist}`}>
      <img src={video.image} alt={video.imageAlt} className="tv-video-image" />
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
          {video.youtube ? (
            <a href={video.youtube} target="_blank" rel="noreferrer" className="landing-btn landing-btn-primary">
              Watch on YouTube
            </a>
          ) : null}
          <a href={video.mp3} download={`${video.artist} - ${video.song}.mp3`} className="landing-btn landing-btn-quiet landing-btn-glass">
            Download MP3
          </a>
        </div>
      </div>
    </section>
  );
}
