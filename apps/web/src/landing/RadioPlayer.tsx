import { useAuth } from '../auth/AuthContext';
import { Waveform } from './Waveform';
import { landingContent } from './content';

const BARS = [0.3, 0.5, 0.7, 0.9, 0.6, 0.8, 1, 0.7, 0.5, 0.8, 0.9, 1, 0.6, 0.4, 0.7, 0.9, 0.8, 1, 0.7, 0.5, 0.6, 0.9, 0.7, 0.4];

/** Stub of the Casperaki Radio "now playing" player. The real player streams
 *  over websockets once signed in; this previews the UI and gates playback
 *  behind sign-in. */
export function RadioPlayer() {
  const { signIn } = useAuth();
  const { nowPlaying } = landingContent.radio;
  return (
    <div className="radio-player">
      <div className="radio-live">
        <span className="radio-dot" /> LIVE
      </div>

      <div className="radio-art" aria-hidden="true">
        <Waveform waveform={BARS} className="radio-wave" />
      </div>

      <div className="radio-meta">
        <span className="radio-host">Hosted by {nowPlaying.host}</span>
        <h3>{nowPlaying.track}</h3>
        <p>{nowPlaying.artist}</p>
      </div>

      <button type="button" className="btn btn-gradient radio-tune" onClick={signIn}>
        ► Tune in
      </button>
    </div>
  );
}
