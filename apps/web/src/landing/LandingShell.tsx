import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Header } from './Header';
import { Footer } from './Footer';
import './landing.css';

/**
 * Layout shell for the signed-out marketing site: the scoped dark `.cask-landing`
 * theme, the fixed Header, the routed page (<Outlet/>), and the Footer. The
 * landing scrolls inside this fixed container, so we reset its scroll on each
 * route change.
 */
export function LandingShell() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="cask-landing" id="top" ref={scrollRef}>
      <Header />
      <main>
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
