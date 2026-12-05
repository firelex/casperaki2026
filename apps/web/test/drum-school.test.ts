import { describe, expect, it } from 'vitest';

import { checkDrumVolume } from '../src/schools/drums/checks';
import { hitsOf, type DrumExercise } from '../src/schools/drums/exercise';
import { drumExerciseAbc } from '../src/schools/drums/notation';
import { VOLUME_1 } from '../src/schools/drums/volume1';

const exercise = (over: Partial<DrumExercise>): DrumExercise => ({ number: 1, title: 'T', teaches: 't', meter: 4, bpm: 80, bars: 1, hits: hitsOf([{ snare: 'R. L. R. ..' }]), ...over });
const volume = (...exercises: DrumExercise[]) => ({ number: 1, title: 'V', topic: 't', exercises: exercises.map((e, i) => ({ ...e, number: i + 1 })) });

describe('the drum school, volume 1', () => {
  it('has 20 exercises that can be played, each with at most one new thing', () => {
    expect(VOLUME_1.exercises).toHaveLength(20);
    expect(checkDrumVolume(VOLUME_1)).toEqual([]);
  });
});

describe('the checks', () => {
  it('name two new things at once, a limb on two drums, a hand on the kick and a missing syllable', () => {
    const two = exercise({ hits: hitsOf([{ snare: 'RL R. R. ..', kick: 'F. .. .. ..' }]) });
    expect(checkDrumVolume(volume(exercise({}), two)).join()).toMatch(/new things at once/u);
    expect(checkDrumVolume(volume(exercise({ hits: hitsOf([{ snare: 'R.......', hat: 'R.......' }]) }))).join()).toMatch(/one limb plays two drums/u);
    expect(checkDrumVolume(volume(exercise({ hits: hitsOf([{ kick: 'R.......' }]) }))).join()).toMatch(/R plays the kick/u);
    expect(checkDrumVolume(volume(exercise({ words: ['one', 'two'] }))).join()).toMatch(/2 syllables for 3 strokes/u);
  });
  it('a bar that is not eight eighth notes is an error', () => {
    expect(() => hitsOf([{ snare: 'R.R.' }])).toThrow(/bar 1, snare/u);
  });
});

describe('the score', () => {
  it('writes every beat out: hits, pairs of eighth notes and rests, the hands above and the count below', () => {
    const lines = drumExerciseAbc(exercise({ bars: 2, hits: hitsOf([{ snare: 'R. L. RL ..' }, { hat: 'R. .R .. ..', kick: 'F. .. .. ..' }]) }), 4).split('\n');
    expect(lines.at(-2)).toBe('"^R"c2 "^L"c2 "^R"c1"^L"c1 z2 | "^R"[!style=x!gF]2 z1"^R"!style=x!g1 z2 z2 |]');
    expect(lines.at(-1)).toBe('w: 1 2 3 & 1 &');
  });
  it('writes the rhyme below when there is one, a word across two strokes joined', () => {
    expect(drumExerciseAbc(exercise({ words: ['Hic-', 'cup,', 'hic!'] }), 4)).toContain('w: Hic-cup, hic!');
  });
});
