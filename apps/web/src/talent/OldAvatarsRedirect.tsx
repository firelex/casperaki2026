// The singer designer moved from Studio's /avatars to 1 in 360's /talent/singers (2026-12-05-talent-submit-design.md):
// the old addresses go to the new ones, keeping the avatar's id and the rest of the address.
import { Navigate, useLocation } from 'react-router-dom';

/** The new address of an old /avatars… one (with its query), e.g. /avatars/realistic/a1 → /talent/singers/realistic/a1. */
export function movedAvatarPath(pathname: string, search: string): string {
  if (pathname !== '/avatars' && !pathname.startsWith('/avatars/')) throw new Error(`movedAvatarPath: ${pathname} is not an /avatars address`);
  return `/talent/singers${pathname.slice('/avatars'.length)}${search}`;
}

export function OldAvatarsRedirect() {
  const { pathname, search } = useLocation();
  return <Navigate to={movedAvatarPath(pathname, search)} replace />;
}
