import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

/** Marks, for this browser session, that the start page's reveal has played. */
const SEEN_KEY = 'casperaki:start-reveal-seen';
/** How long the reveal lasts (ms): its CSS (index.css, `.start-reveal`) ends by then. */
export const REVEAL_MS = 3400;

/** Whether the start page's reveal plays now: once per browser session, never with reduced motion. Decided before the
 *  first paint (a layout effect), so the page does not flash before the black screen. A key press ends it (a click or
 *  tap too, through `skip`). On the server (tests) it never plays. */
export function useReveal(): { revealing: boolean; skip(): void } {
  const [revealing, setRevealing] = useState(false);
  const skip = useCallback(() => setRevealing(false), []);

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (window.sessionStorage.getItem(SEEN_KEY) !== null) return;
    window.sessionStorage.setItem(SEEN_KEY, '1');
    setRevealing(true);
  }, []);

  useEffect(() => {
    if (!revealing) return;
    const done = window.setTimeout(skip, REVEAL_MS);
    window.addEventListener('keydown', skip);
    return () => {
      window.clearTimeout(done);
      window.removeEventListener('keydown', skip);
    };
  }, [revealing, skip]);

  return { revealing, skip };
}
