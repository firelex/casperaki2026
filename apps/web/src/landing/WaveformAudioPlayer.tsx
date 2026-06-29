import { useRef, useState } from 'react';
import { Waveform } from './Waveform';

export interface WaveformSrc {
  waveform: readonly number[];
  /** filename under /landing/audio/user/ */
  file: string;
  duration: string;
}

/** Compact waveform audio player used inside the chat bubbles. Play/pause +
 *  a progress-clipped bright waveform over a dim one. React port of the Nuxt
 *  WaveformAudioPlayer.vue. */
export function WaveformAudioPlayer({ src }: { src: WaveformSrc }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0); // 0..100

  function clickPlay() {
    let a = audioRef.current;
    if (!a) {
      a = new Audio(`/landing/audio/user/${src.file}`);
      audioRef.current = a;
      a.addEventListener('timeupdate', () => {
        setPosition(a!.duration ? (a!.currentTime / a!.duration) * 100 : 0);
      });
      a.addEventListener('ended', () => {
        setPlaying(false);
        setPosition(0);
      });
    }
    if (a.paused) void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    else {
      a.pause();
      setPlaying(false);
    }
  }

  return (
    <div className="wave-player">
      <button type="button" className="wave-play-btn" onClick={clickPlay} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '❚❚' : '►'}
      </button>

      <div className="wave-track">
        <Waveform className="wave-main" waveform={src.waveform} />
        <div className="wave-dynamic" style={{ width: `${position}%` }}>
          <Waveform waveform={src.waveform} />
        </div>
      </div>

      <span className="wave-time">{src.duration.replace('.', ':')}</span>
    </div>
  );
}
