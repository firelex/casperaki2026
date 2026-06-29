import { GlowBackground } from './GlowBackground';
import { GraphicBackground } from './GraphicBackground';
import { WaveformAudioPlayer } from './WaveformAudioPlayer';
import { landingContent } from './content';
import { sanMarinoTracks } from './sanMarino';

/** "The San Marino sessions" — paired producer/artist audio clips per song,
 *  each with a waveform player; the cover images link out to the YouTube
 *  videos. React port of the Nuxt home/UserAudio.vue. */
export function UserAudio() {
  return (
    <section className="user-audio">
      <GlowBackground
        oneStyles={{ top: '75%', left: '20vw', opacity: 0.12 }}
        twoStyles={{ top: '75%', left: '-20vw', opacity: 0.06 }}
      />
      <GraphicBackground style={{ top: '30%' }} />

      <div className="section-wrap">
        <h2 className="gradient-heading">The San Marino sessions (January 2024)</h2>
        <p className="intro">
          In January 2024, we held a songwriting camp in London to polish ten draft songs written and
          produced entirely by the{' '}
          <a href={landingContent.pulseAppLink} target="_blank" rel="noreferrer">Casperaki chatbots</a>{' '}
          (except for the lyrics). Listen to the producer drafts and the finished artist versions below.
        </p>

        <div className="clips">
          {sanMarinoTracks.map((track) => (
            <div className="sm-card" key={track.title}>
              <div className="sm-side">
                <h3>{track.title}</h3>
                <a
                  className="sm-image"
                  href={track.producer.url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ backgroundImage: `url('${track.producer.img}')` }}
                >
                  <span className="sm-name">{track.producer.name}</span>
                </a>
                <WaveformAudioPlayer src={track.producer.audio} />
              </div>

              <div className="sm-separator" aria-hidden="true" />

              <div className="sm-side">
                <a
                  className="sm-image sm-artist"
                  href={track.artist.url}
                  target="_blank"
                  rel="noreferrer"
                  style={{ backgroundImage: `url('${track.artist.img}')` }}
                >
                  <span className="sm-play" aria-hidden="true">►</span>
                </a>
                <WaveformAudioPlayer src={track.artist.audio} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
