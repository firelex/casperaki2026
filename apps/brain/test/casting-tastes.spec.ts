// The judges' tastes and how they vote (owner 2026-12-07: "if the song is 9/10 why are all judges voting no? ... give
// each judge a profile of what they prefer ... I wouldn't make the outcomes entirely random").
import { SongGenreSchema } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { JUDGE_TASTES, JUDGES, outcomeOf, tasteVotes, type JudgeId, type Vote } from '../src/casting/cast.js';
import { ratingOutOf10 } from '../src/casting/listening.js';

const always = (x: number) => () => x;
const yeses = (v: Record<JudgeId, Vote>) => Object.values(v).filter((x) => x === 'yes').length;

describe('the judges\' tastes', () => {
  it('give every judge a liking for every genre a song can have, and words for the writer', () => {
    for (const j of JUDGES) {
      const t = JUDGE_TASTES[j.id];
      for (const g of SongGenreSchema.options) expect(t.genres[g], `${j.name} / ${g}`).toBeTypeOf('number');
      expect(t.loves.length).toBeGreaterThan(20);
      expect(t.offBy.length).toBeGreaterThan(20);
    }
  });
});

describe('ratingOutOf10', () => {
  it('reads the listener\'s rating', () => {
    expect(ratingOutOf10('I would rate this song\'s commercial potential as a 7 out of 10. The song...')).toBe(7);
    expect(ratingOutOf10('A solid 8.5/10 from me.')).toBe(8.5);
  });
  it('refuses an answer without one', () => {
    expect(() => ratingOutOf10('It is a lovely song.')).toThrow(/no rating/u);
  });
});

describe('tasteVotes', () => {
  const song = (genre: string, rap = false, bpm = 120) => ({ genre, rap, bpm });

  it('lets a great song in a judge\'s favourite genre win them over, and a weak one lose everyone', () => {
    expect(tasteVotes(9, song('brightPop'), always(0.5)).love).toBe('yes');
    expect(yeses(tasteVotes(3, song('brightPop'), always(0.99)))).toBe(0);
  });

  it('turns a judge against a song they dislike that the others like', () => {
    const v = tasteVotes(8, song('casperakiTechno'), always(0.5));
    expect(v.nicky).toBe('yes');
    expect(v.bob).toBe('no');
  });

  it('counts rap and a slow tempo by each judge\'s taste', () => {
    expect(tasteVotes(7, song('brightPop', true), always(0.5)).nicky).toBe('yes');
    expect(tasteVotes(7, song('brightPop', false, 80), always(0.5)).bob).toBe('yes');
  });

  it('gives a 9 out of 10 Casperaki Pop song at least three yeses nearly always', () => {
    let passes = 0;
    for (let i = 0; i < 200; i++) if (yeses(tasteVotes(9, song('casperakiPop', true), Math.random)) >= 3) passes++;
    expect(passes).toBeGreaterThan(180);
  });

  it('refuses a genre a judge has no liking for', () => {
    expect(() => tasteVotes(7, song('polka'), always(0.5))).toThrow(/polka/u);
  });
});

describe('outcomeOf', () => {
  it('sends the singer through with three or four yeses', () => {
    expect(outcomeOf({ ice: 'yes', nicky: 'yes', love: 'yes', bob: 'yes' })).toBe('fourYes');
    expect(outcomeOf({ ice: 'no', nicky: 'yes', love: 'yes', bob: 'yes' })).toBe('threeOne');
    expect(outcomeOf({ ice: 'no', nicky: 'yes', love: 'yes', bob: 'no' })).toBe('notThisTime');
  });
});
