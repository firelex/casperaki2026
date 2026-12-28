// The schools and the books linked both ways (src/learn/links.ts): every entry names a book, chapter, school, volume
// and lesson that exist (a wrong one is an error naming it), the reader's "Practise it" box gets the lessons, and the
// school pages show "Read about it" with the chapters.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));
vi.mock('../src/audio/useLivePlayer', () => ({
  useLiveState: () => ({ status: 'idle', key: undefined, durationSec: 0, step: '', error: undefined, laneNames: [], muted: [], solo: [], looping: false, loopRange: undefined }),
  useLivePosition: () => 0,
}));

const { PRACTISE, SCHOOL_NAME, practiseFor, readingFor, booksFor, resolve } = await import('../src/learn/links');
const { MUSIC_BOOKS } = await import('../src/pages/make/books/library');
const { PIANO_SCHOOL } = await import('../src/schools/piano/volumes');
const { DRUM_SCHOOL } = await import('../src/schools/drums/volumes');
const { PRODUCTION_SCHOOL } = await import('../src/schools/production/volumes');
const { PIANO } = await import('../src/schools/piano/school');
const { DRUMS } = await import('../src/schools/drums/school');
const { PRODUCTION } = await import('../src/schools/production/school');
const { SchoolRoutes } = await import('../src/pages/SchoolRoutes');

const VOLUMES = { piano: PIANO_SCHOOL, drums: DRUM_SCHOOL, production: PRODUCTION_SCHOOL };

const at = (path: string): string =>
  renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [path] }, createElement(Routes, null, createElement(Route, { path: '/schools/*', element: createElement(SchoolRoutes) }))),
  );

describe('the links between the books and the schools', () => {
  it.each(PRACTISE.map((e) => [`${e.book}/${e.chapter} → ${e.school} ${e.volume}: ${e.lessons.join(', ')}`, e] as const))('%s names things that exist', (_, e) => {
    const book = MUSIC_BOOKS.find((b) => b.id === e.book);
    expect(book, `book ${e.book}`).toBeDefined();
    expect(book!.chapters.map((c) => c.id)).toContain(e.chapter);
    const volume = VOLUMES[e.school].find((v) => v.number === e.volume);
    expect(volume, `${e.school} volume ${e.volume}`).toBeDefined();
    expect(e.lessons.length).toBeGreaterThan(0);
    for (const n of e.lessons) expect(volume!.exercises.map((x) => x.number)).toContain(n);
  });

  it('gives each chapter and school volume one entry', () => {
    const keys = PRACTISE.map((e) => `${e.book}/${e.chapter} ${e.school}/${e.volume}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('names the schools as their pages do', () => {
    expect(SCHOOL_NAME).toEqual({ piano: PIANO.title, drums: DRUMS.title, production: PRODUCTION.title });
  });

  const entry = { book: 'reading-music', chapter: 'middle-c', school: 'piano', volume: 1, lessons: [3] } as const;
  it.each([
    [{ ...entry, book: 'no-such-book' }, 'there is no music book "no-such-book"'],
    [{ ...entry, chapter: 'no-such-chapter' }, 'Reading Music has no chapter "no-such-chapter"'],
    [{ ...entry, volume: 9 }, 'the piano school has no volume 9'],
    [{ ...entry, lessons: [99] }, 'volume 1 of the piano school has no lesson 99'],
    [{ ...entry, volume: 2 }, 'volume 2 of the piano school has no lesson 3 (it is still "Coming soon")'],
    [{ ...entry, lessons: [] }, 'names no lessons'],
    [{ ...entry, lessons: [3, 3] }, 'lesson 3 is linked to this chapter twice'],
  ])('an entry naming something missing is an error naming it (%o)', (bad, message) => {
    expect(() => resolve([bad], MUSIC_BOOKS, VOLUMES)).toThrow(message);
  });

  it('gives a mapped chapter its lessons, in order, and Make it in Studio where asked', () => {
    expect(practiseFor('reading-music', 'note-lengths')).toEqual({
      lessons: [
        { school: 'piano', volume: 1, lesson: 10, title: 'Long and Short', href: '/schools/piano/1/10' },
        { school: 'piano', volume: 1, lesson: 11, title: 'Mary Had a Little Lamb', href: '/schools/piano/1/11' },
        { school: 'drums', volume: 1, lesson: 5, title: 'Popcorn', href: '/schools/drums/1/5' },
      ],
      studio: true,
    });
    expect(practiseFor('reading-music', 'sharps-and-flats')).toBeNull();
  });

  it('gives a lesson its chapters, and a volume all of its lessons’ chapters', () => {
    expect(readingFor('piano', 1, 13).map((c) => c.href)).toEqual(['/make/music/learn/reading-music/music-on-paper', '/make/music/learn/reading-music/middle-c']);
    expect(readingFor('drums', 1, 3)).toEqual([]);
    const volume = readingFor('drums', 1).map((c) => c.href);
    expect(new Set(volume).size).toBe(volume.length);
    expect(volume).toContain('/make/music/learn/rhythm-and-beats/the-backbeat');
    expect(booksFor('production').map((b) => b.id)).toEqual(['songwriting', 'music-production', 'your-voice']);
  });
});

describe('the school pages', () => {
  it('a lesson shows Read about it with its chapter', () => {
    for (const path of ['/schools/piano/1/3', '/schools/drums/1/13', '/schools/production/1/3']) {
      const html = at(path);
      expect(html, path).toContain('Read about it');
    }
    expect(at('/schools/piano/1/3')).toContain('href="/make/music/learn/reading-music/middle-c"');
    expect(at('/schools/drums/1/13')).toContain('href="/make/music/learn/rhythm-and-beats/the-backbeat"');
    expect(at('/schools/production/1/3')).toContain('href="/make/music/learn/music-production/the-mix"');
  });

  it('a lesson no chapter explains has no Read about it', () => {
    expect(at('/schools/drums/1/3')).not.toContain('data-read-about-it');
  });

  it('a volume shows its chapters, and a school its books', () => {
    const volume = at('/schools/drums/1');
    expect(volume).toContain('Read about it');
    expect(volume).toContain('href="/make/music/learn/rhythm-and-beats/the-pulse"');
    expect(at('/schools/drums/2')).not.toContain('Read about it');
    expect(at('/schools/piano')).toContain('href="/make/music/learn/reading-music"');
  });
});
