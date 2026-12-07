/** Whether `pathname` is `prefix` or an address under it. */
export const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Showcase is served without cross-origin isolation (its YouTube players need that; the rest of the site has it):
 *  a link from one side to the other must load the page afresh instead of switching inside the page. */
export function reloadsBetween(from: string, to: string): boolean {
  const path = to.split(/[?#]/u)[0] || '/';
  return under(from, '/showcase') !== under(path, '/showcase');
}
