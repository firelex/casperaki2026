/** Where Casperaki 64 and its other programs live, for this build: VITE_CASPERAKI64_URL (.env.development: the local
 *  Casperaki 64 on this computer; .env.production: datigator's gateway), so the links stay on the platform the app runs
 *  on. */
export const CASPERAKI64: string = (() => {
  const url = import.meta.env.VITE_CASPERAKI64_URL as string | undefined;
  if (!url) throw new Error('VITE_CASPERAKI64_URL is not set: where Casperaki 64 runs (apps/web/.env.development, .env.production)');
  return url.replace(/\/$/u, '');
})();

/** Casperaki 64 and its programs (MAKE, BUILD, THINK, DISCOVER), as in the suite menu of the other programs (suite.js
 *  in firelex/casperaki64 packages/suite; change them together). In the menu each program is its verb (`label`, in its
 *  colour). Casperaki 64's home is its desktop (/64/) and MAKE is this app's /make. Inside MAKE the menu shows MAKE's two programs (make·music and make·write) in
 *  MAKE's place (Casperaki64Bar). */
export const SUITE_APPS = [
  { id: 'home', name: 'casperaki 64', label: 'casperaki 64', what: 'The computer: all four programs', href: `${CASPERAKI64}/64/` },
  { id: 'music', name: 'casperaki music', label: 'make', what: 'Music: songs, piano, drums and mixing', href: '/make' },
  { id: 'code', name: 'casperaki code', label: 'build', what: 'Code: your own games', href: `${CASPERAKI64}/code/` },
  { id: 'chess', name: 'casperaki chess', label: 'think', what: 'Chess: puzzles, openings, games', href: `${CASPERAKI64}/chess/` },
  { id: 'discover', name: 'casperaki discover', label: 'discover', what: 'An encyclopedia to explore', href: `${CASPERAKI64}/64/discover.html` },
] as const;

/** Casperaki 64's parent page (PIN-protected), the menu's last item below a hairline, as in suite.js. */
export const SUITE_PARENT = { name: 'for parents', label: 'for parents', what: 'Time, apps and the helper', href: `${CASPERAKI64}/parent/` } as const;
