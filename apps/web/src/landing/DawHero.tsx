import { useAuth } from '../auth/AuthContext';
import { GlowBackground } from './GlowBackground';
import { GraphicBackground } from './GraphicBackground';
import { landingContent } from './content';

/** DAW home hero — Casperaki's core pitch. Gradient headline + lede + CTA into
 *  sign-in. Mirrors the marketing hero layout but with DAW-first copy. */
export function DawHero() {
  const { signIn } = useAuth();
  const { hero } = landingContent.daw;
  return (
    <section className="masthead">
      <GlowBackground
        oneStyles={{ top: '70%', left: '20vw', opacity: 0.15 }}
        twoStyles={{ top: '70%', left: '-20vw', opacity: 0.08 }}
      />
      <GraphicBackground />

      <div className="section-wrap sect-padding-lg">
        <h1>
          {hero.titleLead}&nbsp;<span>{hero.titleAccent}</span>
        </h1>
        <p>{hero.paragraph}</p>
        <div className="call-to-action">
          <button type="button" className="btn btn-solid" onClick={signIn}>
            {hero.cta}
          </button>
          <i className="arrow" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
