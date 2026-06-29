import { GlowBackground } from './GlowBackground';
import { GraphicBackground } from './GraphicBackground';
import { landingContent } from './content';

/** Hero section: gradient "Pulse" headline, Pulse logo, lede, CTA. Ported
 *  from the Nuxt home/Masthead.vue. The CTA triggers OIDC sign-in. */
export function Masthead({ onSignIn }: { onSignIn: () => void }) {
  const { hero } = landingContent;
  return (
    <section className="masthead">
      <GlowBackground
        oneStyles={{ top: '75%', left: '20vw', opacity: 0.15 }}
        twoStyles={{ top: '75%', left: '-20vw', opacity: 0.08 }}
      />
      <GraphicBackground />

      <div className="section-wrap sect-padding-lg">
        <h1>
          {hero.titleLead}&nbsp;<span>{hero.titleAccent}</span>
        </h1>

        <img className="pulse-logo" src="/landing/pulse-logo.svg" alt="Pulse" />

        <p>{hero.paragraph}</p>

        <div className="call-to-action">
          <button type="button" className="btn btn-solid" onClick={onSignIn}>
            {hero.cta}
          </button>
          <i className="arrow" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
