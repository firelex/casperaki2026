// Schlager variety (owner 2026-12-08: "Clearly each song sounds different - what do they do that allows them to keep
// variety that we don't?"): the bank's own shapes, a register and lift drawn per song, leaps, motifs and contours drawn
// per section, endings by scale degree, each song's own bar rhythms, and a new melody that is a new tune.
// src/vocals/catchy/profile-rules.ts, melody-profile.ts

import { describe, expect, it } from 'vitest';
import { createRng } from '@casperaki/music-theory';

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, newMelody, orchestrate } from '../src/index.js';
import { recutRhythm } from '../src/vocals/recut.js';
import { pronounceLine } from '../src/vocals/written-lyrics.js';
import { freshParamsOfGenre } from '../src/context.js';
import { canonicalStringifySong } from '@casperaki/song-schema';
import { repairMelody, tuneOnBeats } from '../src/vocals/catchy/repair.js';
import { chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import {
  CHORUS_MEAN,
  CHORUS_MUST_REPEAT,
  chordFunction,
  contourOf,
  drawEndings,
  drawLiftUnder,
  drawLineForm,
  drawRegister,
  drawShapeTargets,
  formOnRhythm,
  endingRole,
  endingShares,
  firstLineDistance,
  jumpCost,
  jumpMeasures,
  lineRelation,
  lineSyllables,
  MOVED_REGISTER,
  NEW_CONTOUR_DISTANCE,
  shapeMeasures,
  shapeTargetCost,
  songCells,
  VERSE_MEAN,
  songLiftUnder,
  verseCeiling,
} from '../src/vocals/catchy/profile-rules.js';
import { drawRuleWeights, loadProfile, PROFILE_PARAM, profileOf, RULES, SIT_OUT } from '../src/vocals/catchy/melody-profile.js';
import { buildProfile } from '../src/vocals/catchy/profile-build.js';

const profile = loadProfile('schlager')!;

const notes = (pitches: readonly number[], length = 1) => pitches.map((midi, i) => ({ start: i * length, duration: length, midi }));

describe('which songs get the Schlager variety', () => {
  it('fresh songs of a genre with a profile carry the mark (a derived genre too); every genre has one since 2026-12-09', () => {
    for (const genre of ['schlager', 'brightPop', 'casperakiPop', 'ballad', 'edm', 'latin', 'organicVibes', 'rock', 'urban']) expect(freshParamsOfGenre({ genre, key: 'C', bpm: 120, seed: 's' }).params?.[PROFILE_PARAM], genre).toBe(true);
    const fresh = freshParamsOfGenre({ genre: 'schlager', key: 'C', bpm: 120, seed: 's' });
    const { [PROFILE_PARAM]: _, ...older } = fresh.params!;
    expect(profileOf({ params: { ...fresh, params: older }, recipeGenre: 'schlager' })).toBeUndefined();
  });

  it('a fresh Schlager song regenerates exactly as made (its chosen melodies are stored)', () => {
    const song = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'G', bpm: 124, seed: 'variety-regen' }));
    expect(canonicalStringifySong(orchestrate(generatorParams(song)), 2)).toBe(canonicalStringifySong(song, 2));
  });
});

describe('2: register and lift, per song', () => {
  it('draws the lift at the bank\'s rates (level or lower, +3 to +6, +7 or more), always singable', () => {
    const rng = createRng('lifts');
    const draws = Array.from({ length: 4000 }, () => drawRegister(profile, rng));
    const share = (f: (l: number) => boolean) => draws.filter((d) => f(d.lift)).length / draws.length;
    expect(share((l) => l <= 1)).toBeCloseTo(profile.lifts.levelOrLower, 1);
    expect(share((l) => l >= 3 && l <= 6)).toBeCloseTo(profile.lifts.up, 1);
    expect(share((l) => l >= 7)).toBeCloseTo(profile.lifts.high, 1);
    for (const d of draws) {
      expect(d.chorusMean).toBeGreaterThanOrEqual(CHORUS_MEAN.min);
      expect(d.chorusMean).toBeLessThanOrEqual(CHORUS_MEAN.max);
      expect(d.chorusMean - d.lift).toBeGreaterThanOrEqual(VERSE_MEAN.min);
      expect(d.chorusMean - d.lift).toBeLessThanOrEqual(VERSE_MEAN.max);
    }
  });

  it('a new verse under a sung chorus draws a lift that keeps the verse in range, and refuses when none can', () => {
    const rng = createRng('under');
    for (let i = 0; i < 300; i++) {
      const lift = drawLiftUnder(profile, 66, 76, rng);
      expect(66 - lift).toBeGreaterThanOrEqual(VERSE_MEAN.min);
      expect(66 - lift).toBeLessThanOrEqual(VERSE_MEAN.max);
    }
    expect(() => drawLiftUnder(profile, 90, 96, rng)).toThrow(/no lift puts a verse/u);
  });

  it('a verse\'s lift keeps its highest note under the chorus\'s ceiling, not only its average in range', () => {
    // A chorus at 69.4 under a ceiling of 71: a lift of 3 keeps the verse's average in range (66.4) but its top at 72.
    const rng = createRng('ceiling');
    for (let i = 0; i < 300; i++) expect(verseCeiling(69.4, drawLiftUnder(profile, 69.4, 71, rng), 71)).toBeLessThanOrEqual(71);
    for (let i = 0; i < 50; i++) expect(verseCeiling(69.4, songLiftUnder(profile, `s${i}`, 3, 69.4, 71), 71)).toBeLessThanOrEqual(71);
  });

  it('the verse\'s ceiling follows the lift, and a lift that would sing over the top is an error, not a clamp', () => {
    expect(verseCeiling(66, 4, 76)).toBe(68);
    expect(verseCeiling(66, -2, 76)).toBe(74);
    expect(() => verseCeiling(70, -4, 76)).toThrow(/over the highest note sung/u);
  });
});

describe('3: leaps, motifs and contours, per section', () => {
  it('reads a line\'s contour', () => {
    expect(contourOf(notes([64, 64, 64, 65, 64]))).toBe('flat');
    expect(contourOf(notes([60, 64, 67, 64, 60]))).toBe('arch');
    expect(contourOf(notes([67, 64, 62, 60]))).toBe('descending');
    expect(contourOf(notes([60, 64, 62, 67, 64, 69]))).toBe('zigzag');
  });

  it('measures the widest leap and the motifs that come back', () => {
    expect(shapeMeasures(notes([60, 62, 64, 72]), 1).largestLeap).toBe(8);
    expect(shapeMeasures(notes([60, 62, 64, 60, 62, 64, 60, 62]), 2).motif).toBeGreaterThan(0);
    expect(shapeMeasures(notes([60, 62, 65, 64, 69, 67, 72, 71]), 2).motif).toBe(0);
  });

  it('draws targets from the bank\'s sections, and a melody that meets them costs less', () => {
    const t = drawShapeTargets(profile, 'verse', createRng('targets'));
    expect(t.largestLeap).toBeGreaterThan(0);
    const flat = notes([64, 64, 64, 64, 64, 64, 64, 64]);
    const leaping = notes([60, 64, 67, 72, 67, 64, 60, 62]);
    const wide = { largestLeap: 5, motif: 0, contours: { flat: 0, zigzag: 0, arch: 1, valley: 0, ascending: 0, descending: 0, level: 0 } };
    expect(shapeTargetCost(leaping, 2, wide)).toBeLessThan(shapeTargetCost(flat, 2, wide));
    // The drawn widest leap is the jumps rule's.
    expect(jumpCost(profile, leaping, 2, 'verse', 5)).toBeLessThan(jumpCost(profile, leaping, 2, 'verse', 12));
  });
});

describe('4: line endings by the chord under them, and a repair that keeps the range', () => {
  // Owner 2026-12-08: "I would also measure on what notes in which chords we typically end."
  it('reads a chord\'s function and which of its notes a line ends on', () => {
    expect(chordFunction('G7', 0)).toBe('V');
    expect(chordFunction('Am', 0)).toBe('vi');
    expect(endingRole(64, 'C')).toBe('third');
    expect(endingRole(65, 'G7')).toBe('seventh');
    expect(endingRole(62, 'C')).toBe('ninth');
  });

  it('ends a Schlager chorus\'s last line on the root of the tonic most often, its other lines on V\'s fifth or seventh as often as its root', () => {
    const last = endingShares(profile, 'chorus', true, 'I');
    expect(last.root).toBeGreaterThan(last.third);
    const v = endingShares(profile, 'chorus', false, 'V');
    expect(v.fifth + v.seventh).toBeGreaterThan(v.root);
  });

  it('draws each line\'s ending from the endings on the chord it sits on', () => {
    const rng = createRng('endings');
    const kinds = Array.from({ length: 2000 }, () => drawEndings(profile, 'chorus', 4, () => 'C', 0, rng).last);
    const root = kinds.filter((k) => k === 'root').length / kinds.length;
    expect(root).toBeCloseTo(endingShares(profile, 'chorus', true, 'I').root, 1);
  });

  const base = { bars: 2, chordAt: () => 'C', scale: new Set([0, 2, 4, 5, 7, 9, 11]), low: 48, high: 84, repeats: [undefined] };
  it('the repair moves an inner note, or widens, before it narrows a line', () => {
    const line = notes([60, 64, 67, 69]);
    expect(repairMelody({ ...base, notes: line })!.notes.map((n) => n.midi)).toEqual([60, 64, 67, 67]);
    expect(repairMelody({ ...base, notes: line, keepRange: true })!.notes.map((n) => n.midi)).toEqual([60, 64, 67, 72]);
  });

});

describe('5: each song\'s own bar rhythms and line lengths', () => {
  it('draws two or three of the bank\'s bar rhythms per song, the same for the same song', () => {
    const a = songCells(profile, 'song-a');
    expect(songCells(profile, 'song-a')).toEqual(a);
    expect(a.size).toBeGreaterThan(0);
    const all = Array.from({ length: 40 }, (_, i) => [...songCells(profile, `song-${i}`)].sort().join(' '));
    expect(new Set(all).size).toBeGreaterThan(15);
  });

  it('gives each part a line length from 5 to 10, verses of one song alike, spread across songs as the bank\'s', () => {
    const one = lineSyllables(profile, 'seed-1', ['verse1', 'verse2', 'chorus']);
    expect(one['verse1']).toBe(one['verse2']);
    const verses = Array.from({ length: 300 }, (_, i) => lineSyllables(profile, `seed-${i}`, ['verse'])['verse']!);
    for (const n of verses) {
      expect(n).toBeGreaterThanOrEqual(5);
      expect(n).toBeLessThanOrEqual(10);
    }
    const mean = verses.reduce((a, n) => a + n, 0) / verses.length;
    const sd = Math.sqrt(verses.reduce((a, n) => a + (n - mean) ** 2, 0) / verses.length);
    expect(sd).toBeGreaterThan(0.8);
    expect(() => lineSyllables(profile, 's', ['outro'])).toThrow(/no section type/u);
    // a Dance song's sung break draws as a bridge does
    expect(lineSyllables(profile, 's', ['break'])['break']).toBe(lineSyllables(profile, 's', ['bridge'])['bridge']);
  });
});

describe('6: a new melody is a new tune', () => {
  it('measures how far apart two first lines are', () => {
    const a = notes([60, 62, 64, 65, 67, 65, 64, 62], 0.5);
    expect(firstLineDistance(a, a, 2)).toBe(0);
    expect(firstLineDistance(a, notes([67, 65, 64, 62, 60, 62, 64, 65], 0.5), 2)).toBeGreaterThan(NEW_CONTOUR_DISTANCE);
  });

  it('New melody on a fresh Schlager verse gives another shape, its first line far from the old one or its register moved', () => {
    for (const seed of ['nm-1', 'nm-2']) {
      const song = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'D', bpm: 120, seed }));
      const before = chosenMelodiesOf(generatorParams(song).params).verse!;
      const after = chosenMelodiesOf(generatorParams(newMelody(song, 'verse').song).params).verse!;
      expect(after.shape.id).not.toBe(before.shape.id);
      const mean = (ns: readonly { midi: number }[]) => ns.reduce((a, n) => a + n.midi, 0) / ns.length;
      expect(firstLineDistance(after.notes, before.notes, before.bars) >= NEW_CONTOUR_DISTANCE || Math.abs(mean(after.notes) - mean(before.notes)) >= MOVED_REGISTER).toBe(true);
    }
  });
});

// Owner 2026-12-08 ("If I could be boss"): "There are still some large jumps in the melody"; "No two lines are exactly
// the same. In the 8-bar chorus, in particular, we never get to repeating anything."
describe('7: jumps as the bank leaps', () => {
  it('reads where a jump lands, what follows it, and big moves between lines', () => {
    // Line 1: a jump mid-line answered by a step back, then one into its last note; line 2 starts 9 below line 1's end.
    const m = jumpMeasures([...notes([60, 67, 65, 64, 72], 1), ...notes([63, 64, 65], 1).map((n) => ({ ...n, start: n.start + 8 }))], 4);
    expect(m.jumps).toBe(2);
    expect(m.places).toEqual({ start: 1, mid: 0, end: 1 });
    expect(m.afters.stepBack).toBe(1);
    expect(m.afters.none).toBe(1);
    expect(m.across).toBe(1);
    expect(m.acrossBig).toBe(1);
  });

  it('the bank turns back or repeats after a jump, seldom lands one on a line\'s last note, and seldom leaps 9 or more', () => {
    for (const type of ['verse', 'chorus'] as const) {
      const h = profile.types[type].jumps;
      expect(h.afters.onward, type).toBeLessThan(0.1);
      expect(h.places.end, type).toBeLessThan(0.25);
      expect(h.huge, type).toBeLessThan(0.05);
    }
  });

  it('a melody jumping into its line ends and on the same way costs more than one that jumps mid-line and turns back', () => {
    const line = (ps: readonly number[], at: number) => ps.map((midi, i) => ({ start: at + i, duration: 1, midi }));
    const bad = [...line([60, 62, 64, 65, 72, 76], 0), ...line([64, 65, 67, 60, 64, 69], 8)];
    const good = [...line([60, 62, 67, 66, 65, 64], 0), ...line([64, 65, 69, 67, 67, 65], 8)];
    expect(jumpCost(profile, bad, 4, 'chorus')).toBeGreaterThan(jumpCost(profile, good, 4, 'chorus'));
  });

  const base = { bars: 4, chordAt: () => 'C', scale: new Set([0, 2, 4, 5, 7, 9, 11]), low: 48, high: 84, repeats: [undefined, undefined] };
  it('the repair, mending a note after a jump, would rather not go on the same way', () => {
    // Short notes (any note of the key): 60 -> 65 is a jump, and the wanted G# (out of the key) must move: to 67, nearest,
    // it goes on; to 65 it stays. Precedents that seldom turn back after a leap make going on cheapest without the charge.
    const phrasing = { tonic: 0, heldOff: [false], leaps: { offBeat: 0.5, turnBack: 0.1, jumpBack: 0.05 } };
    const line = [60, 65, 68, 64, 72].map((midi, i) => ({ start: i * 0.5, duration: 0.5, midi }));
    const onward = (ps: readonly number[]) => ps.some((b, i) => i >= 1 && i + 1 < ps.length && Math.abs(b - ps[i - 1]!) >= 5 && Math.sign(ps[i + 1]! - b) === Math.sign(b - ps[i - 1]!) && ps[i + 1] !== b);
    expect(onward(repairMelody({ ...base, bars: 2, repeats: [undefined], notes: line, phrasing })!.notes.map((n) => n.midi))).toBe(true);
    expect(onward(repairMelody({ ...base, bars: 2, repeats: [undefined], notes: line, phrasing, keepRange: true })!.notes.map((n) => n.midi))).toBe(false);
  });
});

describe('8: line forms from the bank', () => {
  const line = (ps: readonly number[], at: number, lengths?: readonly number[]) => {
    let t = at;
    return ps.map((midi, i) => {
      const n = { start: t, duration: lengths?.[i] ?? 1, midi };
      t += n.duration;
      return n;
    });
  };
  it('tells an exact repeat, a near one (its ending changed), a sequence and a new line apart', () => {
    const one = line([64, 64, 65, 67, 65, 64], 0);
    expect(lineRelation([...one, ...line([64, 64, 65, 67, 65, 64], 8)], 0, 1)).toBe('exact');
    expect(lineRelation([...one, ...line([64, 64, 65, 67, 62, 60], 8)], 0, 1)).toBe('near');
    expect(lineRelation([...one, ...line([66, 66, 67, 69, 67, 66], 8)], 0, 1)).toBe('sequence');
    expect(lineRelation([...one, ...line([60, 67, 60, 67], 8, [2, 2, 2, 2])], 0, 1)).toBeUndefined();
  });

  it('draws a chorus form that repeats a line (CHORUS_MUST_REPEAT), a verse form at the bank\'s rates, pointing into its own group', () => {
    expect(CHORUS_MUST_REPEAT).toBe(true);
    const rng = createRng('forms');
    for (let i = 0; i < 200; i++) {
      const f = drawLineForm(profile, 'chorus', 4, rng);
      expect(f.some((x) => x !== undefined)).toBe(true);
    }
    const verses = Array.from({ length: 400 }, () => drawLineForm(profile, 'verse', 8, rng));
    const repeating = verses.flatMap((f) => [f.slice(0, 4), f.slice(4)]).filter((g) => g.some((x) => x !== undefined)).length / 800;
    const forms = profile.types.verse.forms;
    const bank = forms.filter((g) => g.some((x) => x !== null)).length / forms.length;
    expect(repeating).toBeCloseTo(bank, 1);
    for (const f of verses) f.forEach((x, k) => x && expect(Math.floor(x.from / 4)).toBe(Math.floor(k / 4)));
  });

  const base = { bars: 4, chordAt: () => 'C', scale: new Set([0, 2, 4, 5, 7, 9, 11]), low: 48, high: 84 };
  it('the repair sings a repeated line to its source: the whole line, or all but its last two notes', () => {
    const notes8 = [...line([64, 65, 67, 64, 60], 0), ...line([62, 62, 60, 62, 64], 8)].map((n) => ({ ...n, duration: 0.5 }));
    const near = repairMelody({ ...base, notes: notes8, repeats: [undefined, 0] })!.notes.slice(5).map((n) => n.midi);
    expect(near.slice(0, 3)).toEqual([64, 65, 67]);
    const whole = repairMelody({ ...base, notes: notes8, repeats: [undefined, 0], wholeRepeats: [false, true] })!.notes.slice(5).map((n) => n.midi);
    expect(whole).toEqual([64, 65, 67, 64, 60]);
  });

  it('a repeated line on another rhythm sings the earlier tune on the same beats, not note by note (owner 2026-12-08: "off by a beat")', () => {
    // "If I could be boss" (rules A): line 1 on 0.5 1 1.5 2.5 3.5 4.5 5.5 6, line 2 on 0.5 1 2 2.5 3 3.5 4.5 5.5.
    const one = [[0.5, 57], [1, 61], [1.5, 64], [2.5, 69], [3.5, 69], [4.5, 67], [5.5, 66], [6, 64]].map(([start, midi]) => ({ start: start!, duration: 0.5, midi: midi! }));
    const two = [0.5, 1, 2, 2.5, 3, 3.5, 4.5, 5.5].map((start) => ({ start: start + 8, duration: 0.5, midi: 62 }));
    const scale = new Set([2, 4, 6, 7, 9, 11, 1]);
    // Each note takes the earlier line's note nearest its beat: 2 → 1.5 (E), 3 → 2.5 (A), 3.5 → 3.5 (A), 4.5 → 4.5 (G).
    expect(tuneOnBeats(one, two)).toEqual([57, 61, 64, 69, 69, 69, 67, 66]);
    const out = repairMelody({ ...base, chordAt: () => 'D', scale, notes: [...one, ...two], repeats: [undefined, 0] })!.notes.slice(8, 13).map((n) => n.midi);
    expect(out).toEqual([57, 61, 64, 69, 69]);
  });

  it('a tune repeats only on its line\'s rhythm: a form the rhythm does not fit is drawn again from the bank\'s forms that fit', () => {
    // Lines 1 and 3 share a rhythm, and lines 2 and 4; line 2's rhythm is not line 1's.
    const a = [0.5, 1, 1.5, 2.5, 3.5, 4.5, 5.5, 6];
    const b = [0.5, 1, 2, 2.5, 3, 3.5, 4.5, 5.5];
    const sung = [a, b, a, b].flatMap((l, i) => l.map((s) => ({ start: s + 8 * i, duration: 0.5, midi: 60 })));
    const rng = createRng('fit');
    for (let k = 0; k < 50; k++) {
      const f = formOnRhythm(profile, 'chorus', [undefined, { from: 0, whole: false }, undefined, undefined], sung, 4, rng.fork(k));
      expect(f.some((x) => x !== undefined)).toBe(true);
      f.forEach((x, j) => x && expect([`${x.from}:${j}`]).toContainEqual(expect.stringMatching(/^(0:2|1:3)$/u)));
    }
    // A form the rhythm fits stays as drawn.
    const fits = [undefined, undefined, { from: 0, whole: true }, undefined];
    expect(formOnRhythm(profile, 'chorus', fits, sung, 4, rng)).toBe(fits);
  });

  it('the recut sings a line its form repeats to that line\'s rhythm', () => {
    const r = { id: 'test', properties: { start: 0, end: 4, useOriginal: false, useRemix: true, source: { kind: 'casperaki' as const } }, melody: Object.fromEntries([[0, 2], [2, 1], [3, 1], [4, 2], [6, 1], [8, 0.5], [8.5, 0.5], [9, 0.5], [9.5, 0.5], [10, 0.5], [10.5, 0.5], [11, 1], [12, 2]].map(([b, d]) => [Number.isInteger(b) ? `${b}.0` : String(b), [{ note: 'c4', midi: 48, duration: d! }]])), chords: {} };
    const words = ['Hold me tight tonight', 'Talking to the moon and stars'];
    const schlager = { pickups: [false, false], midHolds: [false, false], cellNotes: new Set<string>() };
    const plain = recutRhythm(r, words, { bpm: 120, bars: 4, phrasing: { runs: [true, true], sixteenths: false, schlager } });
    const echoed = recutRhythm(r, words, { bpm: 120, bars: 4, phrasing: { runs: [true, true], sixteenths: false, schlager: { ...schlager, echoFrom: [undefined, 0] } } });
    const onsets = (x: typeof plain, from: number, to: number, shift: number) => x.notes.filter((n) => n.start >= from && n.start < to).map((n) => n.start - shift);
    // Line 1 (5 syllables) starts on beat 3; line 2 (7) starts there too when its form repeats line 1, not otherwise.
    const one = onsets(echoed, 0, 8, 0);
    expect(onsets(echoed, 8, 16, 8).slice(0, one.length)).toEqual(one);
    expect(onsets(plain, 8, 16, 8).slice(0, one.length)).not.toEqual(one);
  });
});

describe('a line sung to an earlier line\'s rhythm still keeps its stresses (owner 2026-12-11, If I was boss)', () => {
  it('"For every hard day" on "I\'ve watched him count the bills at night": "hard" is sung on a beat, not as a pickup', () => {
    const line = [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1.5], [3.5, 0.5], [4, 1.5], [5.5, 0.5], [6, 1]];
    const r = { id: 'boss', properties: { start: 0, end: 4, useOriginal: false, useRemix: true, source: { kind: 'casperaki' as const } }, melody: Object.fromEntries([...line, ...line.map(([b, d]) => [b! + 8, d!])].map(([b, d]) => [Number.isInteger(b) ? `${b}.0` : String(b), [{ note: 'c4', midi: 48, duration: d! }]])), chords: {} };
    const words = ["I've watched him count the bills at night", 'For every hard day they get through'];
    const schlager = { pickups: [true, true], midHolds: [true, true], cellNotes: new Set<string>(), echoFrom: [undefined, 0] };
    // The song's marks, the bad one too ("For every / hard day"): stresses must hold even then.
    const out = recutRhythm(r, words, { bpm: 120, bars: 4, phrasing: { runs: [true, true], sixteenths: false, stressPushes: true, subPhrases: [[2], [1]], schlager } });
    // Line 2's notes: for, e-, -vry, hard, day, they, get, through.
    const two = out.notes.slice(8);
    expect(two).toHaveLength(8);
    const hard = two[3]!;
    expect(Number.isInteger(hard.start), `"hard" at beat ${hard.start}`).toBe(true);
    expect(hard.duration).toBeGreaterThanOrEqual(1);
    // A song without the mark (made before 2026-12-11) keeps its layout: "hard" the off-beat pickup it was.
    const before = recutRhythm(r, words, { bpm: 120, bars: 4, phrasing: { runs: [true, true], sixteenths: false, subPhrases: [[2], [1]], schlager } });
    expect(before.notes.slice(8)[3]!.start).toBe(11.5);
  });
});

describe('no weak syllable on a push (owner 2026-12-11, If I was boss: "EMP-ty", "HEA-vy", "PU-shing" held after the beat)', () => {
  it('the weak half of a word is never sung off the beat and longer than the note before it', () => {
    const line = [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1.5], [3.5, 0.5], [4, 1.5], [5.5, 0.5], [6, 1]];
    const r = { id: 'gym', properties: { start: 0, end: 8, useOriginal: false, useRemix: true, source: { kind: 'casperaki' as const } }, melody: Object.fromEntries([0, 8, 16, 24].flatMap((o) => line.map(([b, d]) => [b! + o, d!])).map(([b, d]) => [Number.isInteger(b) ? `${b}.0` : String(b), [{ note: 'c4', midi: 48, duration: d! }]])), chords: {} };
    const words = ['The room is empty and nobody else knows', "I'm lifting heavy and I'm on my own", "The sweat drips down and I'm pushing along", "I'm winning now and I'm raising the bar"];
    const schlager = { pickups: [true, true, true, true], midHolds: [true, true, true, true], cellNotes: new Set<string>(), echoFrom: [undefined, 0, undefined, 2] };
    const out = recutRhythm(r, words, { bpm: 120, bars: 8, phrasing: { runs: [true, true, true, true], sixteenths: false, stressPushes: true, subPhrases: [[3], [2], [3], [2]], schlager } });
    const weak = words.flatMap((l) => pronounceLine(l).flatMap((p) => p!.syllables.map((_, k) => p!.syllables.length > 1 && p!.stress[k] === 0)));
    expect(weak).toHaveLength(out.notes.length);
    const pushed = out.notes.filter((n, i) => weak[i] && n.start % 1 !== 0 && i > 0 && n.duration > out.notes[i - 1]!.duration);
    expect(pushed).toEqual([]);
  });
});

describe('a push takes the accent of the note before it (owner 2026-12-11, If I was boss: "lock the MAIN door")', () => {
  it('a stressed word is not an eighth straight before a longer note off the beat, the line\'s sung-on end too', () => {
    const line = [[0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1.5], [3.5, 0.5], [4, 1.5], [5.5, 0.5], [6, 0.5], [6.5, 1]];
    const r = { id: 'door', properties: { start: 0, end: 4, useOriginal: false, useRemix: true, source: { kind: 'casperaki' as const } }, melody: Object.fromEntries([0, 8].flatMap((o) => line.map(([b, d]) => [b! + o, d!])).map(([b, d]) => [Number.isInteger(b) ? `${b}.0` : String(b), [{ note: 'c4', midi: 48, duration: d! }]])), chords: {} };
    const words = ['I swipe my card and step into the hall', 'The lights are low and I lock the main door'];
    const schlager = { pickups: [true, true], midHolds: [true, true], cellNotes: new Set<string>(), echoFrom: [undefined, 0] };
    const out = recutRhythm(r, words, { bpm: 120, bars: 4, phrasing: { runs: [true, true], sixteenths: false, stressPushes: true, subPhrases: [[3], [3]], schlager } });
    const main = out.notes.at(-2)!;
    const door = out.notes.at(-1)!;
    const robbed = door.start % 1 !== 0 && door.start === main.start + main.duration && Math.max(door.duration, 1) > main.duration;
    expect(robbed, `main ${main.start}/${main.duration}, door ${door.start}/${door.duration}`).toBe(false);
  });
});

describe('a fresh Schlager chorus with its words repeats something', () => {
  it('in most songs, a later chorus line sings an earlier one\'s tune (its ending aside)', () => {
    const chorus = ['If I could be boss for a day', "I'd tell everyone what to say", 'But I keep my mouth shut and smile', 'If only for one single day'];
    const verse = ['I was at the coffee shop', 'You were in the corner spot', 'I was trying not to stare', 'You were looking pretty hot'];
    let repeating = 0;
    // Eight songs: which tune a song sings is a draw, so four swung with unrelated changes (the verse tunes, 2026-12-08).
    const seeds = ['rep-1', 'rep-2', 'rep-3', 'rep-4', 'rep-5', 'rep-6', 'rep-7', 'rep-8'];
    for (const seed of seeds) {
      const base = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'D', bpm: 120, seed }));
      const parts = Object.fromEntries(lyricsFirstParts(generatorParams(base)).map((p) => [p.part, Array.from({ length: p.lines }, (_, k) => (p.type === 'chorus' ? chorus : verse)[k % 4]!)]));
      const song = applyLyricsFirst(base, parts);
      const m = chosenMelodiesOf(generatorParams(song).params).chorus!;
      // A line's notes with its pickup (from a beat before its bar line), by their place in the line.
      const lines = [0, 1, 2, 3].map((l) => m.notes.filter((n) => n.start >= l * 8 - 1 && n.start < l * 8 + 7).map((n) => ({ at: n.start - l * 8, midi: n.midi })));
      // A repeat sings the earlier tune on the same beats (owner 2026-12-08: not "off by a beat"), its ending aside.
      const same = (a: { at: number; midi: number }[], b: { at: number; midi: number }[]) => {
        const body = b.slice(0, -2);
        const hits = body.filter((x) => a.some((y) => Math.abs(y.at - x.at) < 1e-6 && y.midi === x.midi)).length;
        return body.length >= 2 && hits / body.length >= 0.8;
      };
      if ([0, 1, 2].some((i) => [i + 1, i + 2, i + 3].some((j) => j < 4 && same(lines[i]!, lines[j]!)))) repeating++;
    }
    // 3 of 8 since lyrics keep the melody (owner 2026-12-11): the tune is Write melody's, not chosen for the words; 4
    // since stresses win over a repeated line's rhythm (owner 2026-12-11: "we don't want wrong stresses"); 5 before.
    expect(repeating).toBeGreaterThanOrEqual(3);
  });
});

describe('rule weights, drawn per melody', () => {
  it('weighs every rule afresh, a rule sitting out now and then, and records them with the melody', () => {
    const rng = createRng('weights');
    const draws = Array.from({ length: 2000 }, () => drawRuleWeights(rng));
    for (const r of RULES) expect(draws.filter((w) => w[r] === 0).length / draws.length, r).toBeCloseTo(SIT_OUT, 1);
    const song = orchestrate(freshGenerateParams({ genre: 'schlager', key: 'D', bpm: 120, seed: 'weights-song' }));
    const chosen = chosenMelodiesOf(generatorParams(song).params);
    for (const m of Object.values(chosen)) expect(Object.keys(m.rules ?? {}).sort()).toEqual([...RULES].sort());
    expect(canonicalStringifySong(orchestrate(generatorParams(song)), 2)).toBe(canonicalStringifySong(song, 2));
  });
});

describe('the profile file', () => {
  it('is what the measuring script makes from the bank (re-run scripts/melody-profile/build-profile.ts after a bank change)', () => {
    expect(JSON.parse(JSON.stringify(buildProfile('schlager', profile.banks, 'schlager')))).toEqual(profile);
  });
});
