import { useEffect, useRef, useState } from 'react';
import type { Track } from './content';

function fmt(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Functional audio player with a seekable progress bar and a playlist.
 *  React port of the Nuxt AudioPlayer.vue (HTML5 <audio> instead of the
 *  original's custom panning logic). `onTrackChange` lets the parent swap
 *  its faded cover art. */
export function AudioPlayer({
  tracks,
  onTrackChange,
}: {
  tracks: readonly Track[];
  onTrackChange?: (index: number) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0); // 0..100
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);

  const track = tracks[current];

  useEffect(() => {
    onTrackChange?.(current);
  }, [current, onTrackChange]);

  function selectTrack(index: number) {
    setCurrent(index);
    setPosition(0);
    setElapsed(0);
    // Autoplay the newly-selected track once it can play.
    requestAnimationFrame(() => {
      const a = audioRef.current;
      if (a) void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    });
  }

  function togglePlay() {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) void a.play().then(() => setPlaying(true)).catch(() => {});
    else {
      a.pause();
      setPlaying(false);
    }
  }

  function seek(e: React.MouseEvent<HTMLDivElement>) {
    const a = audioRef.current;
    if (!a || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    a.currentTime = ratio * duration;
  }

  return (
    <div className="audio-player">
      <audio
        ref={audioRef}
        src={track.src}
        onTimeUpdate={(e) => {
          const a = e.currentTarget;
          setElapsed(a.currentTime);
          setPosition(a.duration ? (a.currentTime / a.duration) * 100 : 0);
        }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onEnded={() => {
          if (current < tracks.length - 1) selectTrack(current + 1);
          else setPlaying(false);
        }}
        preload="metadata"
      />

      <div className="player">
        <div className="image">
          <img src={track.image} alt={track.trackName} />
        </div>

        <div className="track-info">
          <div className="track-details">
            <h5>{track.trackName}</h5>
            <p>{track.artist}</p>
          </div>

          <div className="playbar">
            <div className="track-bar" onClick={seek} role="presentation">
              <div className="progress" style={{ width: `${position}%` }}>
                <i className="playhead" />
              </div>
            </div>
            <span>{fmt(elapsed)}</span>
            <span>{fmt(duration)}</span>
          </div>

          <button type="button" className="play-btn" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? '❚❚' : '►'}
          </button>
        </div>
      </div>

      <div className="playlist">
        {tracks.map((t, i) => (
          <button
            type="button"
            key={t.src}
            className={`playlist-track${i === current ? ' active' : ''}`}
            onClick={() => selectTrack(i)}
          >
            <img src={t.image} alt={t.trackName} />
            <div className="playlist-track-info">
              <h5>{t.trackName}</h5>
              <p>{t.artist}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
