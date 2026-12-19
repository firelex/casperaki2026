import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { aiMelodyOf, freshGenerateParams, generatorParams, playedMelodyOf } from '@casperaki/arrangement';

import { parseAceScore } from '../src/aiSong/aceScore.js';
import { aceLyricSheet, aiSongFromScore, lyricsForScore } from '../src/aiSong/aiSongBuild.js';

const score = parseAceScore(readFileSync(new URL('./fixtures/ace-scores/bright-pop-c.abc', import.meta.url), 'utf8'));
const lyrics = {
  verse1: ['Walking down the empty street tonight', 'Every window shining golden light', 'I keep your number like a secret song', 'Humming it the whole way home along'],
  chorus: ['Say it again, say it again', 'I want to hear it one more time', 'Say it again, say it again', 'Tell me that you will be mine'],
};

describe('aceLyricSheet', () => {
  it('tags the form in order, sung sections with their words and the rest empty', () => {
    const sheet = aceLyricSheet([{ name: 'intro1' }, { name: 'verse1' }, { name: 'chorus1' }, { name: 'break1' }, { name: 'chorus2' }, { name: 'outro1' }], lyrics);
    expect(sheet.split('\n\n')).toEqual([
      '[Intro]',
      `[Verse]\n${lyrics.verse1.join('\n')}`,
      `[Chorus]\n${lyrics.chorus.join('\n')}`,
      '[Instrumental]',
      `[Chorus]\n${lyrics.chorus.join('\n')}`,
      '[Outro]',
    ]);
  });
});

describe('lyricsForScore', () => {
  const bars = (n: number) => Array.from({ length: n }, () => ['C', 'C', 'C', 'C']);
  it('gives each verse its own words in turn and the choruses the chorus words', () => {
    const sections = [
      { name: 'verse1', type: 'verse', chords: bars(2) },
      { name: 'chorus1', type: 'chorus', chords: bars(2) },
      { name: 'verse2', type: 'verse', chords: bars(2) },
      { name: 'verse3', type: 'verse', chords: bars(2) },
    ] as unknown as Parameters<typeof lyricsForScore>[0];
    const words = lyricsForScore(sections, { verse1: ['a'], verse2: ['b'], chorus: ['c'] });
    expect(words).toEqual({ verse1: ['a'], chorus1: ['c'], verse2: ['b'], verse3: ['a'] });
  });

  it('sings the lines again, a line per two bars, in a section longer than its words', () => {
    const sections = [{ name: 'chorus1', type: 'chorus', chords: bars(12) }] as unknown as Parameters<typeof lyricsForScore>[0];
    expect(lyricsForScore(sections, { chorus: ['x', 'y', 'z', 'w'] })).toEqual({ chorus1: ['x', 'y', 'z', 'w', 'x', 'y'] });
  });
});

describe('aiSongFromScore', () => {
  it("makes the genre's song on the AI's form, chords and melody, with the words on the notes", () => {
    const fresh = freshGenerateParams({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'ai-test' });
    const song = aiSongFromScore(fresh, score, lyrics);
    expect(song.songStructure.map((s) => [s.name, s.bars.length])).toEqual([
      ['intro1', 5],
      ['verse1', 8],
      ['chorus1', 18],
    ]);
    expect(song.key).toBe('C');
    // The AI's chords, beat by beat.
    expect(song.songStructure[1]!.bars.slice(0, 4).map((b) => b.chords)).toEqual([['C', 'C', 'C', 'C'], ['G', 'G', 'G', 'G'], ['Am', 'Am', 'Am', 'Am'], ['F', 'F', 'F', 'F']]);
    // The AI's melody is kept note for note; the lead sings the words recut onto it, a note a syllable at its pitches.
    const params = generatorParams(song).params;
    const played = playedMelodyOf(params);
    expect(Object.keys(played).sort()).toEqual(['chorus1', 'verse1']);
    const verse = score.sections.find((s) => s.name === 'verse1')!;
    expect(aiMelodyOf(params)['verse1']).toEqual({ bars: 8, notes: verse.vocal.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })) });
    expect(played['verse1']!.every((n) => n.word !== undefined && verse.vocal.some((v) => v.midi === n.midi))).toBe(true);
    const lead = song.arrangement['verse1']!.overrides['Vocal']!.bars as { notes: Record<string, { note: number }[]> }[];
    expect(lead[0]!.notes['0.0']![0]!.note).toBe(76);
    // The intro is not sung: the AI's notes there are left out.
    expect(played['intro1']).toBeUndefined();
  });
});

describe('real scores of every kind ACE wrote', () => {
  const cases: [string, string, number][] = [
    ['ballad-eb-2-4.abc', 'ballad', 73],
    ['latin-dm-2-4.abc', 'latin', 100],
    ['edm-real.abc', 'edm', 126],
    ['rock-real.abc', 'rock', 120],
    ['schlager-real.abc', 'schlager', 124],
  ];
  it.each(cases)('%s makes a %s song that sings the AI melody', (file, genre, bpm) => {
    const s = parseAceScore(readFileSync(new URL(`./fixtures/ace-scores/${file}`, import.meta.url), 'utf8'));
    const words = { verse1: ['one two three four five six'], verse2: ['six five four three two one'], preChorus: ['up we go again'], chorus: ['sing it out loud tonight'], bridge: ['far away from here'] };
    const song = aiSongFromScore(freshGenerateParams({ genre, key: s.key, bpm, seed: `real-${genre}` }), s, words);
    expect(song.songStructure.map((x) => x.name)).toEqual(s.sections.map((x) => x.name));
    const played = playedMelodyOf(generatorParams(song).params);
    expect(Object.keys(played).length).toBeGreaterThan(0);
    // The words are recut onto the AI's rhythm: no sung note goes without a syllable (2026-12-18: rock had ~2 a syllable).
    for (const notes of Object.values(played)) expect(notes.filter((n) => n.word === undefined)).toEqual([]);
  });
});
