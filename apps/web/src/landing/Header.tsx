import { landingContent } from './content';

/** Fixed top header: Casperaki wordmark + nav + primary CTA. The CTA is
 *  wired to OIDC sign-in (this is the signed-out gate), not the external
 *  Pulse link. Ported from the Nuxt Header.vue. */
export function Header({ onSignIn }: { onSignIn: () => void }) {
  return (
    <header className="site-header">
      <div className="inner">
        <a href="#top" aria-label="Casperaki home">
          <img className="logo" src="/landing/logo.svg" alt="Casperaki" />
        </a>

        <nav>
          {landingContent.nav.map((item) =>
            'external' in item && item.external ? (
              <a key={item.label} href={item.href} target="_blank" rel="noreferrer">
                {item.label}
              </a>
            ) : (
              <a key={item.label} href={item.href}>
                {item.label}
              </a>
            ),
          )}
        </nav>

        <button type="button" className="btn btn-solid" onClick={onSignIn}>
          {landingContent.hero.cta}
        </button>
      </div>
    </header>
  );
}
