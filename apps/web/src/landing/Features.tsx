import { GlowBackground } from './GlowBackground';
import { landingContent } from './content';

/** The three DAW feature pillars, alternating left/right. Driven by
 *  landingContent.daw.features. */
export function Features() {
  const { features } = landingContent.daw;
  return (
    <section className="features">
      <GlowBackground
        oneStyles={{ top: '40%', left: '10vw', opacity: 0.08 }}
        twoStyles={{ top: '70%', left: '-10vw', opacity: 0.06 }}
      />
      <div className="section-wrap">
        {features.map((f, i) => (
          <div className={`feature-row${i % 2 ? ' reverse' : ''}`} key={f.title}>
            <div className="feature-art">
              <img src={f.icon} alt="" aria-hidden="true" />
            </div>
            <div className="feature-copy">
              <span className="feature-kicker">{f.kicker}</span>
              <h2 className="gradient-heading">{f.title}</h2>
              <p>{f.body}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
