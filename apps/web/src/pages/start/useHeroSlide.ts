import { useEffect, useState } from 'react';

/** Which slide of the start page's opening is showing, in step with the CSS cross-fade of its pictures (index.css,
 *  `.start-hero-picture`): picture `i` fades in from `i·seconds − 1.5 s` to `i·seconds`, holds, and hands over to the
 *  next one in the last 1.5 s of its turn. The text changes a third of the way into each hand-over, 1 s before the
 *  next picture's turn (its new words arrive as the picture settles). Both clocks start when the page mounts; the
 *  index is worked out from the time elapsed (not counted up), so a late timer never drifts. With reduced motion the first slide stays. On the server (tests): the first. */
export function useHeroSlide(count: number, seconds: number): number {
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    const period = seconds * 1000;
    const lead = 1000;
    let timer = 0;
    const tick = () => {
      const turn = Math.floor((performance.now() - start + lead) / period);
      setCurrent(turn % count);
      timer = window.setTimeout(tick, (turn + 1) * period - lead - (performance.now() - start));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [count, seconds]);

  return current;
}
