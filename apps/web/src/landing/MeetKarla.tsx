import { useState } from 'react';
import { GlowBackground } from './GlowBackground';
import { AudioPlayer } from './AudioPlayer';
import { landingContent } from './content';

/** "Listen to our AI vocalists" — gradient headline + a faded cover backdrop
 *  that tracks the playing song, plus the audio player. React port of the
 *  Nuxt home/MeetKarla.vue. */
export function MeetKarla() {
  const { meetKarla } = landingContent;
  const [trackIndex, setTrackIndex] = useState(0);
  const cover = meetKarla.tracks[trackIndex]?.image;

  return (
    <section className="meet-karla">
      <GlowBackground
        oneStyles={{ top: '50%', left: 0, opacity: 0.15 }}
        twoStyles={{ top: '50%', left: 0, opacity: 0 }}
      />
      {cover && <img className="karla-backdrop" src={cover} alt="" aria-hidden="true" />}

      <div className="section-wrap">
        <h2>
          {meetKarla.headingLead} <span>{meetKarla.headingAccent}</span>
        </h2>
        <AudioPlayer tracks={meetKarla.tracks} onTrackChange={setTrackIndex} />
      </div>
    </section>
  );
}
