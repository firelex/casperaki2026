// @casperaki64/suite (firelex/casperaki64 packages/suite, plain JavaScript): what MAKE uses of it.
declare module '@casperaki64/suite/menu.js' {
  export const MENU_ITEMS: readonly { id: string; label: string; word: string; what: string; colour: string; at: 'home' | 'make'; path: string }[];
}
declare module '@casperaki64/suite/suite.js' {
  /** Counts MAKE's minutes and covers it while the parents switched it off or the day's time is up; returns stop. */
  export function suiteGuard(app: 'make', where: { api: string; home: string }): () => void;
}
declare module '@casperaki64/suite/suite.css';
declare module '@casperaki64/suite/book.css';
declare module '@casperaki64/suite/helper.css';
declare module '@casperaki64/suite/helper.js' {
  /** Casperaki 64's helper panel ("Ask for help"): the conversation and the question box; questions go to `ask`. */
  export class HelperPanel {
    constructor(root: HTMLElement, opts: { hello: string; ask(question: string): void; askable?: boolean; placeholder?: string; thinking?: string; title?: string });
    question(text: string): void;
    setBusy(busy: boolean): void;
    partial(text: string): void;
    answer(text: string): void;
    problem(text: string): void;
    add(node: HTMLElement): void;
    focus(): void;
  }
  /** Asks a helper that answers as casperaki music's assistant routes do (server-sent chunk/done/error events). */
  export function askStream(url: string, body: unknown, onText: (sofar: string) => void, signal?: AbortSignal): Promise<string>;
  export function renderAnswer(text: string): string;
}
declare module '@casperaki64/suite/book.js' {
  /** A title as big as fits its box (from `largest` pixels down), no word broken. */
  export function fitWords(box: HTMLElement, largest: number): void;
  /** Casperaki 64's book reader: the pages, their turning, the contents, the remembered place; the chapters' insides are
   *  the program's (chapterBody), and so are its buttons on the pages (clickable, click). */
  export class BookPages {
    constructor(
      book: { id: string; title: string; subtitle: string; blurb: string; board: string; picture?: string; before?: string[]; endNote: string; chapters: readonly { id: string; title: string; summary: string }[] },
      opts: {
        storageKey: string;
        barTitle: string;
        series: string;
        back: { label: string; go(): void };
        actions?: { label: string; cls: string; go(): void }[];
        inline(text: string): Node[];
        chapterBody(chapter: { id: string; title: string; summary: string }, index: number): Node[];
        clickable?: string;
        click?(button: HTMLElement): void;
        beforeMeasure?(strip: HTMLElement): void;
        leaving?(): void;
        shown?(): void;
      },
    );
    readonly root: HTMLElement;
    openChapter(id: string): void;
    key(e: KeyboardEvent): boolean;
    close(): void;
  }
}

declare namespace React {
  namespace JSX {
    interface IntrinsicElements {
      /** Casperaki 64's menu (@casperaki64/suite/menu.js): the logo with the program's word, and the programs. */
      'casperaki-menu': { key?: string; current: string; logo: string; home: string; make: string; 'no-word'?: '' };
    }
  }
}
