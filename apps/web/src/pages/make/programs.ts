import { CASPERAKI64 } from '../../layout/suite';
import type { Book } from './books/format';
import { MUSIC_BOOKS, WRITE_BOOKS } from './books/library';

/**
 * Casperaki 64's MAKE is two programs (owner, 2026-12-28), laid out like BUILD (casperaki code) and THINK (casperaki
 * chess): a bar with the program's name, a LEARN tab for its bookshelf, and a tab for each thing to do.
 *   make·music (/make/music): Studio, the piano, drum and production schools.
 *   make·words (/make/write): stories, books, poems and scripts, written on a page with a helper beside it.
 * Each program's tabs are laid out like code's and chess's: a panel on the left, the work in the middle, the helper on
 * the right (MakeDesk.tsx).
 * /make opens make·music.
 */

export type MakeProgramId = 'music' | 'write';

export interface MakeTab {
  /** The tab's name in the bar. */
  name: string;
  to: string;
  /** The addresses that light the tab. */
  match: readonly string[];
}

/** A book on a LEARN shelf. READ opens it in MAKE's reader (`to`, an address in this app) or in another program's
 *  reader (`href`, a whole address). */
export interface ShelfBook {
  id: string;
  /** Where it belongs on its own shelf: "Book 13". */
  number: string;
  title: string;
  subtitle: string;
  blurb: string;
  /** The cover's board and ink colours. */
  board: string;
  ink: string;
  /** Whose reader opens it, under the cover: "casperaki code". */
  series: string;
  link: { to: string } | { href: string };
}

/** A make·words tab: one kind of writing, with its list on the left, its page in the middle and the helper. */
export interface WriteTab extends MakeTab {
  id: WriteKind;
  /** One piece of it, in words: "story". */
  one: string;
  /** The page's empty text, a nudge to start. */
  placeholder: string;
  /** The helper's first words, before the child asks anything. */
  hello: string;
  /** One line under the tab's name on its start screen. */
  lead: string;
  /** The Learn shelf's books about this kind of writing (their ids), most useful first: linked from the desk. */
  books: readonly string[];
}

export type WriteKind = 'stories' | 'books' | 'poems' | 'scripts';

export interface MakeProgram {
  id: MakeProgramId;
  /** The word after "make" beside the logo: make·music. */
  word: string;
  /** The program in the Casperaki 64 menu. */
  what: string;
  /** Where the program opens. */
  home: string;
  learn: MakeTab;
  tabs: readonly MakeTab[];
  /** The LEARN shelf: its line under the heading, and its books. */
  shelfLead: string;
  books: readonly ShelfBook[];
}

/** "Music from Code" is book 13 of casperaki code's library (firelex/casperaki64 apps/code/src/books/music-from-code/
 *  book.json): its examples play on the console, so READ opens it there. Change its words here when the book's change. */
const MUSIC_FROM_CODE: ShelfBook = {
  id: 'music-from-code',
  number: 'Book 13',
  title: 'Music from Code',
  subtitle: 'Beats, bass lines and tunes, written as words',
  blurb:
    'Eleven chapters about making music by writing it down: a drum beat in one line, rests and splits and rolls, rhythms that come out of maths, notes by their names, chords and scales, sounds shaped to taste, changes you hear while the music keeps playing, fills and drops and whole tracks, dice that remember, pictures that dance in time, and the same music played on the real instruments of Casperaki’s studio. Every example plays as soon as you press Try it.',
  board: '#5b2a86',
  ink: '#ffd23f',
  series: 'casperaki code',
  link: { href: `${CASPERAKI64}/code/?from=make#learn/music-from-code` },
};

/** One of MAKE's own books on its shelf: it opens in MAKE's reader. */
function onShelf(b: Book): ShelfBook {
  return {
    id: b.id, number: `Book ${b.number}`, title: b.title, subtitle: b.subtitle, blurb: b.blurb,
    board: b.cover.board, ink: b.cover.ink, series: 'casperaki make', link: { to: `/make/${b.shelf}/learn/${b.id}` },
  };
}

export const WRITE_TABS: readonly WriteTab[] = [
  {
    id: 'stories', name: 'Stories', to: '/make/write/stories', match: ['/make/write/stories'], one: 'story',
    books: ['how-stories-work', 'characters-and-dialogue', 'words-and-sentences'],
    lead: 'A short story: a character, a problem, and what they do about it. Your helper asks questions and checks your spelling; the words are yours.',
    placeholder: 'Once upon a time\u2026 or start anywhere you like.',
    hello: 'Stuck for an idea, or not sure what happens next? Ask me. I\u2019ll ask you questions and help you plan, and you write the story.',
  },
  {
    id: 'books', name: 'Books', to: '/make/write/books', match: ['/make/write/books'], one: 'book',
    books: ['writing-a-book', 'how-stories-work', 'characters-and-dialogue', 'words-and-sentences'],
    lead: 'A long story, chapter by chapter. Plan it, write it, then check your spelling and your writing against what the books teach.',
    placeholder: 'Chapter 1\u2026',
    hello: 'A book is a big job. Ask me to help you plan the chapters, or keep your characters straight. The words are yours.',
  },
  {
    id: 'poems', name: 'Poems', to: '/make/write/poems', match: ['/make/write/poems'], one: 'poem',
    books: ['poems', 'words-and-sentences'],
    lead: 'Play with sounds, rhythm and pictures in words. Mark a word to find words that rhyme with it.',
    placeholder: 'A line, a feeling, a picture\u2026',
    hello: 'Ask me about rhyme, rhythm, or forms like the haiku and the limerick. I can help you find words, and you write the poem.',
  },
  {
    id: 'scripts', name: 'Scripts', to: '/make/write/scripts', match: ['/make/write/scripts'], one: 'script',
    books: ['writing-scripts', 'characters-and-dialogue', 'how-stories-work'],
    lead: 'A play or a film: scenes, characters and what they say. The page sets it out like a real script as you type.',
    placeholder: 'SCENE 1. A kitchen, early morning.\nMUM: ...',
    hello: 'Writing a play or a film? Ask me how to set out a scene, or how to give each character their own voice.',
  },
];

/** In the Casperaki 64 menu's order: make·words first (owner, 2026-12-28), as in casperaki64's <casperaki-menu>. */
export const MAKE_PROGRAMS: Record<MakeProgramId, MakeProgram> = {
  write: {
    id: 'write',
    word: 'words',
    what: 'Stories, books, poems and scripts',
    home: '/make/write',
    learn: { name: 'Learn', to: '/make/write/learn', match: ['/make/write/learn'] },
    tabs: WRITE_TABS,
    shelfLead: 'Books about writing: how stories, poems and scripts are made.',
    books: WRITE_BOOKS.map(onShelf),
  },
  music: {
    id: 'music',
    word: 'music',
    what: 'Songs, piano, drums and mixing',
    home: '/make/music',
    learn: { name: 'Learn', to: '/make/music/learn', match: ['/make/music/learn'] },
    tabs: [
      { name: 'Studio', to: '/make/music', match: [] },
      { name: 'Piano', to: '/schools/piano', match: ['/schools/piano'] },
      { name: 'Drums', to: '/schools/drums', match: ['/schools/drums'] },
      { name: 'Production', to: '/schools/production', match: ['/schools/production'] },
    ],
    shelfLead: 'Books about music to read next to the studio and the schools.',
    // MAKE's own books (books/content/), then Music from Code from casperaki code's library.
    books: [
      ...MUSIC_BOOKS.map(onShelf),
      MUSIC_FROM_CODE,
    ],
  },
};

/** Whether the tab is lit at `pathname`. The tab that opens a program (Studio) is lit at its home only, not under it. */
export function tabIsHere(tab: MakeTab, program: MakeProgram, pathname: string): boolean {
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  if (tab.to === program.home && pathname === program.home) return true;
  return tab.match.some(under);
}
