import { Navigate } from 'react-router-dom';

/**
 * What a signed-out visitor gets at any address the public pages do not have (/studio among them): the start page,
 * which since 2026-12-21 (owner) is also Studio's page (its opening, then Studio's chapters, StudioChapters). Signed
 * in, /studio is the songs.
 */
export function LandingPage() {
  return <Navigate to="/" replace />;
}
