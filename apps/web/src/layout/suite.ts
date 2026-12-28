/** Where Casperaki 64 and its other programs live: the gateway, a host of its own (this app is casperaki.com). */
export const CASPERAKI64 = 'https://datigator.tail705b8f.ts.net';

/** Casperaki 64 and its programs (MAKE, BUILD, THINK, DISCOVER), as in the suite menu of the other programs (suite.js
 *  in firelex/casperaki64 packages/suite; change them together). In the menu each program is its verb (`label`, in its
 *  colour). Here Casperaki 64's home is its public page at /c64 (built in firelex/casperaki64 apps/site, served by the
 *  brain) and MAKE is this app's /make. Inside MAKE the menu shows MAKE's two programs (make·music and make·write) in
 *  MAKE's place (Casperaki64Bar). */
export const SUITE_APPS = [
  { id: 'home', name: 'casperaki 64', label: 'casperaki 64', what: 'The computer: all four programs', href: '/c64' },
  { id: 'music', name: 'casperaki music', label: 'make', what: 'Music: songs, piano, drums and mixing', href: '/make' },
  { id: 'code', name: 'casperaki code', label: 'build', what: 'Code: your own games', href: `${CASPERAKI64}/code/` },
  { id: 'chess', name: 'casperaki chess', label: 'think', what: 'Chess: puzzles, openings, games', href: `${CASPERAKI64}/chess/` },
  { id: 'discover', name: 'casperaki discover', label: 'discover', what: 'An encyclopedia to explore', href: `${CASPERAKI64}/64/discover.html` },
] as const;

/** Casperaki 64's parent page (PIN-protected), the menu's last item below a hairline, as in suite.js. */
export const SUITE_PARENT = { name: 'for parents', label: 'for parents', what: 'Time, apps and the helper', href: `${CASPERAKI64}/parent/` } as const;
