/** Landing footer: wordmark, secondary nav, copyright. Ported from the Nuxt
 *  Footer.vue. Year is computed at render. */
export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="section-wrap">
        <a href="#top" aria-label="Casperaki home">
          <img className="logo" src="/landing/logo.svg" alt="Casperaki" />
        </a>

        <nav>
          <a href="#about">About</a>
          <a href="#licensing">Licensing</a>
          <a href="#pricing">Pricing</a>
        </nav>

        <p className="copyright">
          <span>© {year} Casperaki</span>
          <a href="#privacy">Privacy</a>
        </p>
      </div>
    </footer>
  );
}
