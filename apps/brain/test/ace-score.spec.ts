import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { parseAceScore, sectionTypeOf } from '../src/aiSong/aceScore.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/ace-scores/${name}`, import.meta.url), 'utf8');

describe('parseAceScore', () => {
  it('reads the tempo, the key and the sections of a real score (L:1/16)', () => {
    const score = parseAceScore(fixture('bright-pop-c.abc'), '4/4');
    expect(score.bpm).toBe(120);
    expect(score.key).toBe('C');
    expect(score.sections.map((s) => [s.name, s.chords.length])).toEqual([
      ['intro1', 5],
      ['verse1', 8],
      ['chorus1', 18],
    ]);
  });

  it('gives every beat a chord; a bar before the first chord name takes the first chord', () => {
    const score = parseAceScore(fixture('bright-pop-c.abc'), '4/4');
    const intro = score.sections[0]!;
    expect(intro.chords[0]).toEqual(['C', 'C', 'C', 'C']);
    expect(intro.chords[1]).toEqual(['C', 'C', 'C', 'C']);
    expect(intro.chords[2]).toEqual(['G', 'G', 'G', 'G']);
    expect(score.sections[1]!.chords.slice(0, 4)).toEqual([['C', 'C', 'C', 'C'], ['G', 'G', 'G', 'G'], ['Am', 'Am', 'Am', 'Am'], ['F', 'F', 'F', 'F']]);
  });

  it('reads the vocal notes in beats from the section start, with ties joined', () => {
    const verse = parseAceScore(fixture('bright-pop-c.abc'), '4/4').sections[1]!;
    // "C"e2g2g2g2a4e4| at L:1/16: e at 0 (half a beat), g at 0.5 ...
    expect(verse.vocal.slice(0, 6)).toEqual([
      { start: 0, duration: 0.5, midi: 76 },
      { start: 0.5, duration: 0.5, midi: 79 },
      { start: 1, duration: 0.5, midi: 79 },
      { start: 1.5, duration: 0.5, midi: 79 },
      { start: 2, duration: 1, midi: 81 },
      { start: 3, duration: 1, midi: 76 },
    ]);
    const chorus = parseAceScore(fixture('bright-pop-c.abc'), '4/4').sections[2]!;
    // "C"c'4g2e2e4z2b2-|"G"b2gz...: the b tied over the bar line is one note of a beat.
    const tied = chorus.vocal.find((n) => n.midi === 83)!;
    expect(tied).toEqual({ start: 3.5, duration: 1, midi: 83 });
    // c' is midi 84
    expect(chorus.vocal[0]).toEqual({ start: 0, duration: 1, midi: 84 });
  });

  it('reads a score in F with L:1/32 (Bb from the key signature) and its multi-bar rests', () => {
    const score = parseAceScore(fixture('synth-pop-f.abc'), '4/4');
    expect(score.bpm).toBe(118);
    expect(score.key).toBe('F');
    expect(score.sections.map((s) => s.type)).toEqual(['intro', 'verse', 'chorus']);
    const verse = score.sections[1]!;
    expect(verse.chords.length).toBe(8);
    // "F"z8"C"a4a4g8f8|: the chord changes on beat 2
    expect(verse.chords[0]).toEqual(['F', 'C', 'C', 'C']);
    expect(score.sections[2]!.vocal.some((n) => n.midi === 82)).toBe(true); // "b" in F is Bb5
    expect(score.sections[2]!.vocal.some((n) => n.midi === 83)).toBe(false);
  });

  it('refuses a score in another metre, a key change and a bar of the wrong length', () => {
    const head = 'X:1\nL:1/16\nQ:1/4=100\nV: Vocal\nK:C\n% verse\nV: Vocal\n';
    expect(() => parseAceScore(head.replace('L:1/16', 'M:3/4\nL:1/16') + '"C"c12|', '4/4')).toThrow(/3\/4/u);
    expect(() => parseAceScore(head.replace('L:1/16', 'M:4/4\nL:1/16') + '"C"c16|\nK:G\n"G"c16|', '4/4')).toThrow(/K:/u);
    expect(() => parseAceScore(head.replace('L:1/16', 'M:4/4\nL:1/16') + '"C"c12|', '4/4')).toThrow(/3 beats in bar 1 of verse/u);
  });

  it('reads accidentals for the rest of the bar and triplets', () => {
    const abc = 'X:1\nM:4/4\nL:1/8\nQ:1/4=90\nV: Vocal\nK:Am\n% chorus\nV: Vocal\n"Am"^G2 G2 (3ABc B2|"E"=G8|\n';
    const s = parseAceScore(abc, '4/4');
    expect(s.key).toBe('Am');
    const notes = s.sections[0]!.vocal;
    expect(notes.map((n) => n.midi)).toEqual([68, 68, 69, 71, 72, 71, 67]);
    expect(notes[2]!.duration).toBeCloseTo(1 / 3);
    expect(notes[5]!.start).toBeCloseTo(3);
  });
});

describe('2/4 scores (ACE writes slow songs in 2/4)', () => {
  it('reads two 2/4 bars as one 4/4 bar', () => {
    const score = parseAceScore(fixture('ballad-eb-2-4.abc'), '4/4');
    expect(score.key).toBe('Eb');
    expect(score.bpm).toBe(73);
    expect(score.sections.map((s) => `${s.name}:${s.chords.length}`)).toEqual(['intro1:5', 'verse1:8', 'preChorus1:5', 'verse2:8', 'preChorus2:4', 'chorus1:12', 'verse3:8', 'preChorus3:4', 'chorus2:8', 'break1:4', 'chorus3:8', 'outro1:11']);
  });

  it('puts half a bar of rest before an opening pickup bar, so the song stays on 4/4 downbeats', () => {
    const score = parseAceScore(fixture('latin-dm-2-4.abc'), '4/4');
    const intro = score.sections[0]!;
    expect(intro.chords.length).toBe(5);
    // "z2a2g2fz|" sits after two beats of rest: its first note (a5) at beat 2.5.
    expect(intro.vocal[0]).toEqual({ start: 2.5, duration: 0.5, midi: 81 });
  });

  it('refuses an odd number of 2/4 bars after the first section', () => {
    const abc = 'X:1\nM:2/4\nL:1/8\nQ:1/4=80\nV: Vocal\nK:C\n% intro\nV: Vocal\n"C"z4|z4|\n% verse\nV: Vocal\n"C"c4|\n';
    expect(() => parseAceScore(abc, '4/4')).toThrow(/1 bars of 2\/4 in verse/u);
  });
});

describe('sectionTypeOf', () => {
  it('maps the score names to Casperaki kinds and refuses an unknown one', () => {
    expect(sectionTypeOf('Pre-Chorus')).toBe('preChorus');
    expect(sectionTypeOf('verse 2')).toBe('verse');
    expect(sectionTypeOf('instrumental')).toBe('break');
    expect(() => sectionTypeOf('rap part')).toThrow(/rap part/u);
  });
});

// Metre (task 14 of docs/superpowers/plans/2026-12-19-three-four-six-eight): a waltz or a jig asks ACE for its own
// metre and reads the score in it: bars of three quarter notes, a chord a pulse (3 in 3/4, 2 dotted quarters in 6/8).
describe('scores in 3/4 and 6/8', () => {
  const WALTZ = 'X:1\nM:3/4\nL:1/8\nQ:1/4=96\nV: Vocal\nK:C\n% verse\nV: Vocal\n"C"c2 e2 g2|"F"a4 "G"g2|"C"e6|z6|\n% chorus\nV: Vocal\n"F"f2 a2 c\'2|"C"g6|"G"d2 "G7"f2 g2|"C"c6|\n';
  const JIG = 'X:1\nM:6/8\nL:1/8\nQ:3/8=80\nV: Vocal\nK:G\n% chorus\nV: Vocal\n"G"G2 B d2 B|"D"A3 "G"G3|\n';

  it('reads a 3/4 score: bars of three beats, a chord a beat, the notes in beats from the section start', () => {
    const score = parseAceScore(WALTZ, '3/4');
    expect(score.bpm).toBe(96);
    expect(score.sections.map((s) => `${s.name}:${s.chords.length}`)).toEqual(['verse1:4', 'chorus1:4']);
    expect(score.sections[0]!.chords).toEqual([['C', 'C', 'C'], ['F', 'F', 'G'], ['C', 'C', 'C'], ['C', 'C', 'C']]);
    expect(score.sections[1]!.chords[2]).toEqual(['G', 'G7', 'G7']);
    expect(score.sections[0]!.vocal.slice(0, 5)).toEqual([
      { start: 0, duration: 1, midi: 72 },
      { start: 1, duration: 1, midi: 76 },
      { start: 2, duration: 1, midi: 79 },
      { start: 3, duration: 2, midi: 81 },
      { start: 5, duration: 1, midi: 79 },
    ]);
    expect(score.sections[1]!.vocal[0]).toEqual({ start: 0, duration: 1, midi: 77 });
  });

  it('reads a 6/8 score: a dotted-quarter tempo in quarter notes, two chords a bar (on the dotted quarters)', () => {
    const score = parseAceScore(JIG, '6/8');
    expect(score.bpm).toBe(120);
    expect(score.key).toBe('G');
    expect(score.sections[0]!.chords).toEqual([['G', 'G'], ['D', 'G']]);
    expect(score.sections[0]!.vocal).toEqual([
      { start: 0, duration: 1, midi: 67 },
      { start: 1, duration: 0.5, midi: 71 },
      { start: 1.5, duration: 1, midi: 74 },
      { start: 2.5, duration: 0.5, midi: 71 },
      { start: 3, duration: 1.5, midi: 69 },
      { start: 4.5, duration: 1.5, midi: 67 },
    ]);
  });

  it("refuses a score in another metre than the song's", () => {
    expect(() => parseAceScore(WALTZ, '4/4')).toThrow("the AI's score is in 3/4; this song is in 4/4");
    expect(() => parseAceScore(WALTZ, '6/8')).toThrow("the AI's score is in 3/4; this song is in 6/8");
    expect(() => parseAceScore(fixture('bright-pop-c.abc'), '3/4')).toThrow("the AI's score is in 4/4; this song is in 3/4");
    expect(() => parseAceScore(fixture('ballad-eb-2-4.abc'), '3/4')).toThrow("the AI's score is in 2/4; this song is in 3/4");
    expect(() => parseAceScore(WALTZ.replace('"C"e6|', '"C"e4|'), '3/4')).toThrow(/2 beats in bar 3 of verse instead of 3/u);
  });
});
