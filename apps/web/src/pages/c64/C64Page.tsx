import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { CASPERAKI64 } from '../../layout/Casperaki64Bar';
import { pixelPath } from './pixelIcons';
import '../../layout/casperaki64.css';

/** A pixel icon in the current colour. */
function PixelIcon({ name, className }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true" className={className}>
      <path d={pixelPath(name)} />
    </svg>
  );
}

/** The three programs: MAKE here (casperaki.com/make), BUILD and THINK on the gateway (they ask for a login). */
export const PROGRAMS = [
  { id: 'make', verb: 'Make', what: 'music', label: 'Music', icon: 'note', href: '/make', local: true },
  { id: 'build', verb: 'Build', what: 'code', label: 'Code', icon: 'code', href: `${CASPERAKI64}/code/`, local: false },
  { id: 'think', verb: 'Think', what: 'chess', label: 'Chess', icon: 'knight', href: `${CASPERAKI64}/chess/`, local: false },
] as const;

function Clock() {
  const now = () => new Date().toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const [time, setTime] = useState(now);
  useEffect(() => {
    const id = setInterval(() => setTime(now()), 10_000);
    return () => clearInterval(id);
  }, []);
  return <span>{time}</span>;
}

/**
 * Casperaki 64's home on casperaki.com (/c64, owner 2026-12-21; later its own domain, casperaki64.com): the desktop of
 * the gateway's /64/ (firelex/casperaki64): the campfire scene, the three programs in the sky, a sidebar, a status
 * bar. Public.
 */
export function C64Page() {
  return (
    <div className="c64d">
      <aside className="c64d-side" aria-label="Casperaki 64">
        <img src="/64/casperaki-64-logo.svg" alt="Casperaki 64" className="c64d-logo" />
        <nav className="c64d-nav">
          <Link to="/c64" className="here">
            <PixelIcon name="home" />
            Home
          </Link>
          {PROGRAMS.map((p) =>
            p.local ? (
              <Link key={p.id} to={p.href}>
                <PixelIcon name={p.icon} className={`c64d-${p.id}`} />
                {p.label}
              </Link>
            ) : (
              <a key={p.id} href={p.href}>
                <PixelIcon name={p.icon} className={`c64d-${p.id}`} />
                {p.label}
              </a>
            ),
          )}
        </nav>
      </aside>
      <main className="c64d-home">
        <div className="c64d-status">
          <svg viewBox="0 0 24 24" role="img" aria-label="Wi-Fi connected">
            <path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="12" cy="19.5" r="1.8" fill="currentColor" />
          </svg>
          <svg viewBox="0 0 24 24" role="img" aria-label="Sound on">
            <path d="M3 9.5h4l5-4.5v14l-5-4.5H3z" fill="currentColor" />
            <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
          <Clock />
        </div>
        <h1 className="sr-only">Casperaki 64: Make. Build. Think.</h1>
        <div className="c64d-tiles">
          {PROGRAMS.map((p) => {
            const inner = (
              <>
                <span className="c64d-frame">
                  <PixelIcon name={p.icon} />
                </span>
                <b>{p.verb}</b>
                <small>{p.what}</small>
              </>
            );
            return p.local ? (
              <Link key={p.id} to={p.href} className={`c64d-tile c64d-${p.id}`}>
                {inner}
              </Link>
            ) : (
              <a key={p.id} className={`c64d-tile c64d-${p.id}`} href={p.href}>
                {inner}
              </a>
            );
          })}
        </div>
      </main>
    </div>
  );
}
