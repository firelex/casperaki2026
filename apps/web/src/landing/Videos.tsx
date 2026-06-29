import { useState } from 'react';
import { GlowBackground } from './GlowBackground';
import { GraphicBackground } from './GraphicBackground';
import { landingContent } from './content';

/** "Casperaki TV" — thumbnail list + a YouTube player. Starts on a cover;
 *  clicking a thumb (or the cover) loads that video. React port of the Nuxt
 *  home/Videos.vue. */
export function Videos() {
  const { videos } = landingContent;
  const [current, setCurrent] = useState(-1); // -1 = cover state
  const activeIndex = current === -1 ? 0 : current;

  return (
    <section className="videos">
      <GlowBackground
        oneStyles={{ top: '75%', left: '20vw', opacity: 0.12 }}
        twoStyles={{ top: '75%', left: '-20vw', opacity: 0.06 }}
      />
      <GraphicBackground style={{ top: '30%' }} />

      <div className="section-wrap">
        <div className="content">
          <h2 className="gradient-heading">{videos.heading}</h2>
        </div>

        <div className="video-container">
          <div className="thumbs">
            {videos.items.map((v, i) => (
              <button
                type="button"
                key={v.youtubeId}
                className={`thumb${i === activeIndex ? ' active' : ''}`}
                onClick={() => setCurrent(i)}
              >
                <div className="thumb-image">
                  <img src={v.cover} alt={v.title} />
                </div>
                <p>{v.title}</p>
              </button>
            ))}
          </div>

          <div className="video-player">
            {current > -1 ? (
              <iframe
                src={`https://www.youtube.com/embed/${videos.items[current].youtubeId}?modestbranding=1&rel=0&autoplay=1`}
                title={videos.items[current].title}
                frameBorder="0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : (
              <button type="button" className="cover" onClick={() => setCurrent(0)}>
                <img src={videos.items[0].cover} alt={videos.items[0].title} />
                <span className="play-btn" aria-hidden="true">►</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
