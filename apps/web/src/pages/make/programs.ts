import { CASPERAKI64 } from '../../layout/suite';

/**
 * Casperaki 64's MAKE is two programs (owner, 2026-12-28), laid out like BUILD (casperaki code) and THINK (casperaki
 * chess): a bar with the program's name, a LEARN tab for its bookshelf, and a tab for each thing to do.
 *   make·music (/make/music): Studio, the piano, drum and production schools.
 *   make·write (/make/write): helpers for stories, books, poems and scripts. Not built yet: each tab says what it will be.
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

/** A book on a LEARN shelf. Its text lives elsewhere: READ opens it in its own reader (`href`). */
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
  href: string;
}

/** A make·write tab that is not built yet: what it will be, on its page. */
export interface ComingTab extends MakeTab {
  id: string;
  /** What it will be, one sentence for the page's heading. */
  lead: string;
  /** What the helper will do, a few points. */
  points: readonly string[];
}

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
  href: `${CASPERAKI64}/code/#learn/music-from-code`,
};

export const WRITE_TABS: readonly ComingTab[] = [
  {
    id: 'stories',
    name: 'Stories',
    to: '/make/write/stories',
    match: ['/make/write/stories'],
    lead: 'A helper for short stories: find an idea, plan it, and write it in your own words.',
    points: ['Find an idea when the page is empty', 'Plan a beginning, a middle and an end', 'Ask about a sentence that does not sound right'],
  },
  {
    id: 'books',
    name: 'Books',
    to: '/make/write/books',
    match: ['/make/write/books'],
    lead: 'A helper for longer books, written chapter by chapter.',
    points: ['Keep notes on your characters and places', 'Plan the chapters before you write them', 'Pick up where you stopped last time'],
  },
  {
    id: 'poems',
    name: 'Poems',
    to: '/make/write/poems',
    match: ['/make/write/poems'],
    lead: 'A helper for poems: rhyme, rhythm and shape.',
    points: ['Find words that rhyme, or try a poem that does not', 'Count the beats in a line', 'Try out forms like the haiku and the limerick'],
  },
  {
    id: 'scripts',
    name: 'Scripts',
    to: '/make/write/scripts',
    match: ['/make/write/scripts'],
    lead: 'A helper for plays and films: scenes, characters and what they say.',
    points: ['Set out a scene the way actors read it', 'Give each character a voice of their own', 'Read it aloud to hear how it sounds'],
  },
];

export const MAKE_PROGRAMS: Record<MakeProgramId, MakeProgram> = {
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
    books: [MUSIC_FROM_CODE],
  },
  write: {
    id: 'write',
    word: 'write',
    what: 'Stories, books, poems and scripts (coming)',
    home: '/make/write',
    learn: { name: 'Learn', to: '/make/write/learn', match: ['/make/write/learn'] },
    tabs: WRITE_TABS,
    shelfLead: 'Books about writing: how stories, poems and scripts are made.',
    books: [],
  },
};

/** Whether the tab is lit at `pathname`. The tab that opens a program (Studio) is lit at its home only, not under it. */
export function tabIsHere(tab: MakeTab, program: MakeProgram, pathname: string): boolean {
  const under = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  if (tab.to === program.home && pathname === program.home) return true;
  return tab.match.some(under);
}
