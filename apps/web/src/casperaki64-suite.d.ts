// @casperaki64/suite (firelex/casperaki64 packages/suite, plain JavaScript): what MAKE uses of it.
declare module '@casperaki64/suite/menu.js' {
  export const MENU_ITEMS: readonly { id: string; label: string; word: string; what: string; colour: string; at: 'home' | 'make'; path: string }[];
}
declare module '@casperaki64/suite/suite.js' {
  /** Counts MAKE's minutes and covers it while the parents switched it off or the day's time is up; returns stop. */
  export function suiteGuard(app: 'make', where: { api: string; home: string }): () => void;
}
declare module '@casperaki64/suite/suite.css';

declare namespace React {
  namespace JSX {
    interface IntrinsicElements {
      /** Casperaki 64's menu (@casperaki64/suite/menu.js): the logo with the program's word, and the programs. */
      'casperaki-menu': { key?: string; current: string; logo: string; home: string; make: string; 'no-word'?: '' };
    }
  }
}
