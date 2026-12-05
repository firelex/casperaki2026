// The Music Production school's lessons (in the web app) name only lesson songs the brain has. The brain cannot import
// the web package, so the lessons file is read as text and each `song: '<id>'` is taken from it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { BRAIN_DATA_DIR, lessonSong, lessonSongIds } from '../src/schools/lessonSongs.js';

const VOLUMES = ['volume1.ts'];

describe('the production school’s lessons', () => {
  it('every song a lesson names exists and parses', () => {
    const have = lessonSongIds(BRAIN_DATA_DIR);
    for (const file of VOLUMES) {
      const text = readFileSync(fileURLToPath(new URL(`../../web/src/schools/production/${file}`, import.meta.url)), 'utf8');
      const ids = [...text.matchAll(/song: '([^']+)'/gu)].map((m) => m[1]!);
      expect(ids.length, `${file} names no song`).toBeGreaterThan(0);
      for (const id of new Set(ids)) {
        expect(have, `${file} names "${id}"`).toContain(id);
        expect(lessonSong(BRAIN_DATA_DIR, id).songStructure.length).toBeGreaterThan(0);
      }
    }
  });
});
