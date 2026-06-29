import { GlowBackground } from './GlowBackground';

/** Shared hero/intro band for the secondary pages (Radio / Pulse / Showcase).
 *  Reuses the masthead styling with a slightly tighter top. */
export function PageIntro({
  lead,
  accent,
  paragraph,
  cta,
  onCta,
}: {
  lead: string;
  accent: string;
  paragraph?: string;
  cta?: string;
  onCta?: () => void;
}) {
  return (
    <section className="masthead page-intro">
      <GlowBackground
        oneStyles={{ top: '60%', left: '20vw', opacity: 0.13 }}
        twoStyles={{ top: '60%', left: '-20vw', opacity: 0.07 }}
      />
      <div className="section-wrap sect-padding-lg">
        <h1>
          {lead}&nbsp;<span>{accent}</span>
        </h1>
        {paragraph && <p>{paragraph}</p>}
        {cta && onCta && (
          <div className="call-to-action">
            <button type="button" className="btn btn-solid" onClick={onCta}>
              {cta}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
