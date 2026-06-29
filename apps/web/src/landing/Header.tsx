import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { landingContent } from './content';

/** Fixed top header: Casperaki wordmark + top-nav (Radio / Pulse / Showcase /
 *  API) + a sign-in CTA. Internal links are react-router routes; the CTA
 *  triggers OIDC sign-in. */
export function Header() {
  const { signIn } = useAuth();
  return (
    <header className="site-header">
      <div className="inner">
        <Link to="/" aria-label="Casperaki home">
          <img className="logo" src="/landing/logo.svg" alt="Casperaki" />
        </Link>

        <nav>
          {landingContent.nav.map((item) =>
            'to' in item ? (
              <NavLink
                key={item.label}
                to={item.to}
                className={({ isActive }) => (isActive ? 'active' : undefined)}
              >
                {item.label}
              </NavLink>
            ) : (
              <a key={item.label} href={item.href} target="_blank" rel="noreferrer">
                {item.label}
              </a>
            ),
          )}
        </nav>

        <button type="button" className="btn btn-solid" onClick={signIn}>
          {landingContent.cta}
        </button>
      </div>
    </header>
  );
}
