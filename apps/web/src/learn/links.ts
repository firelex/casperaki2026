// The schools and the books, linked both ways (owner, 2026-12-28): the book explains an idea, the school practises it
// on a real song or at the keyboard, and Studio is where the child uses it. A chapter of a music book (make·music's
// Learn shelf, src/pages/make/books/content/<book>/NN-<chapter>.md) names the lessons of a school volume that practise
// what it teaches. The reader shows them in a "Practise it" box at the chapter's end (reader.ts); each of those lessons
// (and its volume's page) shows "Read about it" with the chapter (src/learn/ReadAboutIt.tsx).
//
// To add a link, add one entry to PRACTISE: the book's folder, the chapter's id (its file name without "NN-" and ".md"),
// the school, the volume's number and the lessons' numbers in that volume. `studio: true` also offers "Make it in
// Studio" at the chapter's end. A chapter may have several entries (one per school volume). Leave a chapter out when
// no lesson really practises it; a volume that is still "Coming soon" has no lessons to link. An entry that names a
// book, chapter, volume or lesson that is not there stops the app with an error naming it (test/learn-links.test.ts).

import type { Book } from '../pages/make/books/format';
import { MUSIC_BOOKS } from '../pages/make/books/library';
import { DRUM_SCHOOL } from '../schools/drums/volumes';
import { PIANO_SCHOOL } from '../schools/piano/volumes';
import { PRODUCTION_SCHOOL } from '../schools/production/volumes';
import type { SchoolItem, SchoolVolume } from '../schools/school';

export type SchoolId = 'piano' | 'drums' | 'production';

export interface Practise {
  readonly book: string;
  readonly chapter: string;
  readonly school: SchoolId;
  readonly volume: number;
  readonly lessons: readonly number[];
  readonly studio?: true;
}

export const PRACTISE: readonly Practise[] = [
  // Reading Music: the piano school's volume 1 reads from the staff; rests and quavers are also in the drum school.
  { book: 'reading-music', chapter: 'music-on-paper', school: 'piano', volume: 1, lessons: [2, 13, 16] },
  { book: 'reading-music', chapter: 'the-treble-clef', school: 'piano', volume: 1, lessons: [6, 7, 8, 9] },
  { book: 'reading-music', chapter: 'middle-c', school: 'piano', volume: 1, lessons: [3, 13] },
  { book: 'reading-music', chapter: 'note-lengths', school: 'piano', volume: 1, lessons: [10, 11], studio: true },
  { book: 'reading-music', chapter: 'note-lengths', school: 'drums', volume: 1, lessons: [5] },
  { book: 'reading-music', chapter: 'rests', school: 'drums', volume: 1, lessons: [4], studio: true },
  { book: 'reading-music', chapter: 'bars-and-time', school: 'piano', volume: 1, lessons: [12, 15], studio: true },
  { book: 'reading-music', chapter: 'bass-clef-and-a-whole-tune', school: 'piano', volume: 1, lessons: [18, 19, 21] },

  // Rhythm and Beats: the drum school's volume 1 (the waltz is in the piano school; the drums play in fours).
  { book: 'rhythm-and-beats', chapter: 'the-pulse', school: 'drums', volume: 1, lessons: [1, 2], studio: true },
  { book: 'rhythm-and-beats', chapter: 'counting-bars', school: 'drums', volume: 1, lessons: [9] },
  { book: 'rhythm-and-beats', chapter: 'time-signatures', school: 'piano', volume: 1, lessons: [15] },
  { book: 'rhythm-and-beats', chapter: 'splitting-beats', school: 'drums', volume: 1, lessons: [5, 12], studio: true },
  { book: 'rhythm-and-beats', chapter: 'the-drum-kit', school: 'drums', volume: 1, lessons: [6, 8, 15, 16] },
  { book: 'rhythm-and-beats', chapter: 'the-backbeat', school: 'drums', volume: 1, lessons: [10, 11, 13, 14], studio: true },
  { book: 'rhythm-and-beats', chapter: 'off-the-beat-and-fills', school: 'drums', volume: 1, lessons: [4, 17, 19], studio: true },

  // Songwriting.
  { book: 'songwriting', chapter: 'ingredients', school: 'drums', volume: 1, lessons: [11] },
  { book: 'songwriting', chapter: 'shape', school: 'drums', volume: 1, lessons: [19], studio: true },
  { book: 'songwriting', chapter: 'shape', school: 'production', volume: 1, lessons: [9] },

  // Music Production: the production school's volume 1 (balance).
  { book: 'music-production', chapter: 'building-in-layers', school: 'production', volume: 1, lessons: [1, 2], studio: true },
  { book: 'music-production', chapter: 'the-mix', school: 'production', volume: 1, lessons: [3, 4, 7, 10], studio: true },
  { book: 'music-production', chapter: 'finishing', school: 'production', volume: 1, lessons: [8, 9], studio: true },
  // The production school's volumes 2 to 8, each beside the chapter it practises.
  { book: 'music-production', chapter: 'building-in-layers', school: 'production', volume: 5, lessons: [1, 6] },
  { book: 'music-production', chapter: 'the-mix', school: 'production', volume: 6, lessons: [1, 2, 7] },
  { book: 'music-production', chapter: 'the-mix', school: 'production', volume: 7, lessons: [4, 5] },
  { book: 'music-production', chapter: 'tone-controls', school: 'production', volume: 2, lessons: [1, 2, 3, 4, 5, 6, 7, 8], studio: true },
  { book: 'music-production', chapter: 'tone-controls', school: 'production', volume: 6, lessons: [3, 4] },
  { book: 'music-production', chapter: 'space', school: 'production', volume: 3, lessons: [1, 2, 3, 4, 5, 6, 7, 8], studio: true },
  { book: 'music-production', chapter: 'space', school: 'production', volume: 6, lessons: [6, 8] },
  { book: 'music-production', chapter: 'squash-and-crunch', school: 'production', volume: 4, lessons: [1, 2, 3, 4, 5, 6, 7], studio: true },
  { book: 'music-production', chapter: 'squash-and-crunch', school: 'production', volume: 6, lessons: [5] },
  { book: 'music-production', chapter: 'finishing', school: 'production', volume: 5, lessons: [2, 3, 4, 5] },
  { book: 'music-production', chapter: 'finishing', school: 'production', volume: 7, lessons: [1, 2, 3, 6] },
  { book: 'music-production', chapter: 'finishing', school: 'production', volume: 8, lessons: [6] },

  // Your Voice: after recording your voice, making it heard in the mix.
  { book: 'your-voice', chapter: 'your-own-songs', school: 'production', volume: 1, lessons: [4, 7], studio: true },
  { book: 'your-voice', chapter: 'your-own-songs', school: 'production', volume: 6, lessons: [4, 6, 9] },
  { book: 'your-voice', chapter: 'singing-together', school: 'production', volume: 6, lessons: [7] },

  // Instruments, and Music Through Time.
  { book: 'instruments', chapter: 'percussion', school: 'drums', volume: 1, lessons: [13, 16] },
  { book: 'music-through-time', chapter: 'rock-pop-and-beats', school: 'drums', volume: 1, lessons: [13] },
];

/** The schools' names as their pages give them (SchoolCatalogue.title). */
export const SCHOOL_NAME: Record<SchoolId, string> = { piano: 'Piano school', drums: 'Drum school', production: 'Music production school' };

const VOLUMES: Record<SchoolId, readonly SchoolVolume<SchoolItem>[]> = { piano: PIANO_SCHOOL, drums: DRUM_SCHOOL, production: PRODUCTION_SCHOOL };

/** A school lesson to practise a chapter on. */
export interface LessonLink {
  readonly school: SchoolId;
  readonly volume: number;
  readonly lesson: number;
  readonly title: string;
  readonly href: string;
}

/** A chapter to read about a lesson in. */
export interface ChapterLink {
  readonly book: string;
  readonly bookTitle: string;
  readonly chapter: string;
  readonly number: number;
  readonly title: string;
  readonly href: string;
}

/** What a chapter's "Practise it" box shows. */
export interface PractiseBox {
  readonly lessons: readonly LessonLink[];
  readonly studio: boolean;
}

export const STUDIO_HREF = '/studio';

/** Every entry checked and filled in: an entry naming something that is not there is an error naming it. */
export function resolve(entries: readonly Practise[], books: readonly Book[], volumes: Record<SchoolId, readonly SchoolVolume<SchoolItem>[]>) {
  const boxes = new Map<string, { lessons: LessonLink[]; studio: boolean }>();
  const reading: { link: ChapterLink; lesson: LessonLink; bookIndex: number }[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const where = `src/learn/links.ts: the entry for ${e.book}/${e.chapter} (${e.school} school, volume ${e.volume})`;
    const bookIndex = books.findIndex((b) => b.id === e.book);
    const book = books[bookIndex];
    if (!book) throw new Error(`${where}: there is no music book "${e.book}" (the books: ${books.map((b) => b.id).join(', ')})`);
    const chapter = book.chapters.find((c) => c.id === e.chapter);
    if (!chapter) throw new Error(`${where}: ${book.title} has no chapter "${e.chapter}" (its chapters: ${book.chapters.map((c) => c.id).join(', ')})`);
    const schoolVolumes = volumes[e.school] as readonly SchoolVolume<SchoolItem>[] | undefined;
    if (!schoolVolumes) throw new Error(`${where}: there is no school "${e.school}"`);
    const volume = schoolVolumes.find((v) => v.number === e.volume);
    if (!volume) throw new Error(`${where}: the ${e.school} school has no volume ${e.volume}`);
    if (!e.lessons.length) throw new Error(`${where}: names no lessons`);
    const key = `${e.book}/${e.chapter}`;
    const box = boxes.get(key) ?? { lessons: [], studio: false };
    boxes.set(key, box);
    if (e.studio) box.studio = true;
    for (const n of e.lessons) {
      const item = volume.exercises.find((x) => x.number === n);
      if (!item) throw new Error(`${where}: volume ${e.volume} of the ${e.school} school has no lesson ${n}${volume.exercises.length ? '' : ' (it is still "Coming soon")'}`);
      const id = `${key} ${e.school}/${e.volume}/${n}`;
      if (seen.has(id)) throw new Error(`${where}: lesson ${n} is linked to this chapter twice`);
      seen.add(id);
      const lesson: LessonLink = { school: e.school, volume: e.volume, lesson: n, title: item.title, href: `/schools/${e.school}/${e.volume}/${n}` };
      box.lessons.push(lesson);
      reading.push({ link: { book: book.id, bookTitle: book.title, chapter: chapter.id, number: chapter.number, title: chapter.title, href: `/make/music/learn/${book.id}/${chapter.id}` }, lesson, bookIndex });
    }
  }
  // Read about it: in the shelf's order of books, then the chapters' order.
  reading.sort((a, b) => a.bookIndex - b.bookIndex || a.link.number - b.link.number);
  return { boxes: boxes as Map<string, PractiseBox>, reading };
}

const RESOLVED = resolve(PRACTISE, MUSIC_BOOKS, VOLUMES);

/** A chapter's "Practise it" box, or null when no lesson practises it. */
export function practiseFor(book: string, chapter: string): PractiseBox | null {
  return RESOLVED.boxes.get(`${book}/${chapter}`) ?? null;
}

/** The chapters to read about a school's lesson in; without `lesson`, about any lesson of the volume. */
export function readingFor(school: SchoolId, volume: number, lesson?: number): ChapterLink[] {
  const out: ChapterLink[] = [];
  for (const r of RESOLVED.reading) {
    if (r.lesson.school !== school || r.lesson.volume !== volume || (lesson !== undefined && r.lesson.lesson !== lesson)) continue;
    if (!out.some((c) => c.href === r.link.href)) out.push(r.link);
  }
  return out;
}

/** The books that explain what a school practises, in the shelf's order. */
export function booksFor(school: SchoolId): { id: string; title: string; href: string }[] {
  const out: { id: string; title: string; href: string }[] = [];
  for (const r of RESOLVED.reading) {
    if (r.lesson.school !== school || out.some((b) => b.id === r.link.book)) continue;
    out.push({ id: r.link.book, title: r.link.bookTitle, href: `/make/music/learn/${r.link.book}` });
  }
  return out;
}
