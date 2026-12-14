// Genre-typical song forms of a length that suits the genre (owner 2026-12-02: "Sometimes we get really short songs like
// a 1:30 mins ... make sure we get genre-typical, but varied structures"; structure/genre-forms.ts).
import { describe, expect, it } from 'vitest';
import { genreTempoRange } from '@casperaki/song-schema';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { GENRE_FORMS, RECIPE_WINDOWS, secondsOf } from '../src/structure/genre-forms.js';

const lengthOf = (genre: string, bpm: number, seed: string) => {
  const song = orchestrate(freshGenerateParams({ genre, key: 'C', bpm, seed }));
  return { song, sec: secondsOf(song.songStructure.reduce((s, x) => s + x.bars.length, 0), bpm) };
};

describe('genre forms', () => {
  for (const genre of Object.keys(GENRE_FORMS)) {
    it(`${genre}: songs at the slowest and fastest tempo of the genre fall in its window, in varied forms`, () => {
      const { minSec, maxSec } = GENRE_FORMS[genre]!;
      const r = genreTempoRange(genre);
      const forms = new Set<string>();
      for (const [i, bpm] of [r.min, r.max, Math.round((r.min + r.max) / 2)].entries()) {
        for (const seed of ['a', 'b', 'c']) {
          const { song, sec } = lengthOf(genre, bpm, `${seed}${i}`);
          // A genre that becomes a recipe by chance (Bright pop: Candidate, 2026-12-07) takes the recipe's own forms and
          // window.
          const recipe = song.genre !== genre ? RECIPE_WINDOWS[song.genre] : undefined;
          expect(sec, `${genre} ${bpm} bpm`).toBeGreaterThanOrEqual(recipe?.minSec ?? minSec);
          expect(sec, `${genre} ${bpm} bpm`).toBeLessThanOrEqual(recipe?.maxSec ?? maxSec);
          if (recipe) continue;
          forms.add(song.songStructure.map((s) => `${s.name}:${s.bars.length}`).join(' '));
          // a sung section type keeps one length within a song
          for (const type of ['verse', 'preChorus', 'chorus']) {
            expect(new Set(song.songStructure.filter((s) => s.name.startsWith(type)).map((s) => s.bars.length)).size).toBeLessThanOrEqual(1);
          }
        }
      }
      expect(forms.size).toBeGreaterThanOrEqual(3);
    });
  }

  it('techno songs run 5 to 7 minutes at any of its tempos', () => {
    for (const bpm of [125, 130, 138]) {
      const { sec } = lengthOf('casperakiTechno', bpm, 't');
      expect(sec).toBeGreaterThanOrEqual(RECIPE_WINDOWS.casperakiTechno!.minSec);
      expect(sec).toBeLessThanOrEqual(RECIPE_WINDOWS.casperakiTechno!.maxSec);
    }
  });

  it('a song made before keeps its legacy structure', () => {
    const old = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'pop-0' });
    expect(JSON.stringify(old.generator?.params ?? {})).not.toContain('genreForms');
  });
});
