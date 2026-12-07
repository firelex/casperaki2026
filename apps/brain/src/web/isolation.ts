// Cross-origin isolation (COOP same-origin + COEP require-corp) for the web pages: the in-browser WASM engine needs
// SharedArrayBuffer, which only an isolated page has. Showcase is the exception: it embeds YouTube players, and an
// isolated page cannot hold a YouTube frame (YouTube sends no COEP). Showcase needs no engine; its page reloads itself
// when reached from an isolated page (apps/web/src/pages/tv/TvPage.tsx), and its links out load the next page afresh.

/** The pages served without cross-origin isolation (Showcase, its singers' pages (keep in step with the web app's
 *  ARTISTS) and its old address that redirects there). */
export const NOT_ISOLATED_PATHS: readonly string[] = ['/showcase', '/tv', '/showcase/cassie', '/showcase/marbox', '/showcase/deejay-one'];

/** Whether a web page at `path` is served cross-origin isolated. */
export function isolatedPage(path: string): boolean {
  const p = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return !NOT_ISOLATED_PATHS.includes(p);
}
