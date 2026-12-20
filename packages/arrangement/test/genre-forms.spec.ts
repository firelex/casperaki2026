// Genre-typical song forms of a length that suits the genre (owner 2026-12-02: "Sometimes we get really short songs like
// a 1:30 mins ... make sure we get genre-typical, but varied structures"; structure/genre-forms.ts).
import { describe, expect, it } from 'vitest';
import { genreTempoRange } from '@casperaki/song-schema';

import { freshGenerateParams, orchestrate } from '../src/index.js';
import { createRng } from '@casperaki/music-theory';

import { drawGenreForm, GENRE_FORMS, RECIPE_WINDOWS, secondsOf, type GenreForms } from '../src/structure/genre-forms.js';

const lengthOf = (genre: string, bpm: number, seed: string) => {
  const song = orchestrate(freshGenerateParams({ genre, key: 'C', bpm, seed, timeSignature: '4/4' }));
  // (at the song's own tempo: a children's kind moves a tempo outside its range into it)
  return { song, sec: secondsOf(song.songStructure.reduce((s, x) => s + x.bars.length, 0), song.bpm, '4/4') };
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

  it('real forms: every form that fits the window is as likely as another, however many intros and outros fit it', () => {
    // At 120 bpm a bar is 2 s, so the window is 50 to 100 bars: the short body (56 bars) fits with every intro and
    // outro (9 ways), the long one (96 bars) with 4 bars of them at most (3 ways; a quarter of all draws by combination).
    const short: GenreForms['forms'][number] = [['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['chorus', 8], ['bridge', 8], ['chorus', 8]];
    const long: GenreForms['forms'][number] = [['verse', 16], ['chorus', 16], ['verse', 16], ['chorus', 16], ['chorus', 16], ['chorus', 16]];
    const spec: GenreForms = { minSec: 100, maxSec: 200, intros: [0, 4, 8], outros: [0, 4, 8], forms: [short, long] };
    const n = 400;
    let longs = 0;
    for (let i = 0; i < n; i++) if (drawGenreForm(createRng(`by-form-${i}`), spec, 120, true).some(([, bars]) => bars === 16)) longs++;
    expect(longs / n).toBeGreaterThan(0.4);
    expect(longs / n).toBeLessThan(0.6);
  });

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
