import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { applyAiMelody, applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, playedMelodyOf, writeMelody, type LyricsByType } from '@casperaki/arrangement';
import type { Song } from '@casperaki/song-schema';

import type { AceMusicClient, ScoreRequest } from '../src/aiSong/aceMusicClient.js';
import { runAiMelody } from '../src/aiSong/aiMelodyTask.js';
import type { TaskStep } from '../src/store.js';

const SCORE = readFileSync(new URL('./fixtures/ace-scores/bright-pop-c.abc', import.meta.url), 'utf8');
const clock = () => '2026-12-19T12:00:00Z';

function fakeAce(sent: ScoreRequest[], score = SCORE): AceMusicClient {
  return {
    async writeScore(r) {
      sent.push(r);
      return score;
    },
  };
}

/** Lines for every lyric part of `types` (one per two bars, as the writer gives them). */
function linesFor(song: Song, types: readonly string[]): LyricsByType {
  return Object.fromEntries(lyricsFirstParts(generatorParams(song)).filter((p) => types.includes(p.type)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => ['sing it out tonight', 'under city lights'][i % 2]!)]));
}

const song = (key: string) => writeMelody(orchestrate(freshGenerateParams({ genre: 'brightPop', key, bpm: 120, seed: 'ai-melody-task' })));

describe('runAiMelody', () => {
  it('asks the AI for a score to the words in the song form, and its chorus goes into the song', async () => {
    const input = applyLyricsFirst(song('C'), linesFor(song('C'), ['chorus']));
    const sent: ScoreRequest[] = [];
    let steps: readonly TaskStep[] = [];
    const r = await runAiMelody({ aceMusic: fakeAce(sent), writeLyrics: () => Promise.reject(new Error('no words needed')) }, input, { types: ['chorus'] }, (s) => (steps = s), new AbortController().signal, clock);
    expect(steps.map((s) => [s.label, s.state])).toEqual([
      ['AI is writing the melody and chords', 'done'],
      ['Reading the score', 'done'],
      ['Fitting it to the song', 'done'],
    ]);
    expect(sent[0]!.keyscale).toBe('C major');
    expect(sent[0]!.lyrics).toContain('[Chorus]\nsing it out tonight');
    expect(r.lyricsFirst).toBeUndefined();
    const out = applyAiMelody(input, r.ai);
    const chorus = out.songStructure.find((s) => s.name.startsWith('chorus'))!;
    expect(chorus.bars[0]!.chords).toEqual(r.ai.sections['chorus']!.chords[0]);
    expect(playedMelodyOf(generatorParams(out).params)[chorus.name]!.every((n) => n.word !== undefined)).toBe(true);
  });

  it('writes the words first for a kind without any', async () => {
    const input = song('C');
    const asked: string[][] = [];
    let steps: readonly TaskStep[] = [];
    const r = await runAiMelody(
      { aceMusic: fakeAce([]), writeLyrics: async (s, types) => (asked.push([...types]), linesFor(s, types)) },
      input,
      { types: ['verse'] },
      (s) => (steps = s),
      new AbortController().signal,
      clock,
    );
    expect(asked).toEqual([['verse']]);
    expect(steps[0]!.label).toBe('Writing lyrics');
    expect(Object.keys(r.lyricsFirst!).every((p) => p.startsWith('verse'))).toBe(true);
  });

  it('works on a song whose Vocal track is still empty: its words are written for the sung kinds', async () => {
    const input = orchestrate(freshGenerateParams({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'ai-melody-task', params: { vocalMelody: false } }));
    const r = await runAiMelody({ aceMusic: fakeAce([]), writeLyrics: async (s, types) => linesFor(s, types) }, input, { types: ['chorus'] }, () => undefined, new AbortController().signal, clock);
    const out = applyAiMelody(applyLyricsFirst(input, r.lyricsFirst!), r.ai);
    const chorus = out.songStructure.find((s) => s.name.startsWith('chorus'))!;
    expect(playedMelodyOf(generatorParams(out).params)[chorus.name]!.length).toBeGreaterThan(0);
  });

  it('fails on fitting when the AI wrote in another key, naming both', async () => {
    const input = applyLyricsFirst(song('D'), linesFor(song('D'), ['chorus']));
    let steps: readonly TaskStep[] = [];
    await expect(runAiMelody({ aceMusic: fakeAce([]), writeLyrics: () => Promise.reject(new Error('no')) }, input, { types: ['chorus'] }, (s) => (steps = s), new AbortController().signal, clock)).rejects.toThrow(/the AI wrote in C, but the song is in D/u);
    expect(steps.at(-1)!.state).toBe('failed');
  });
});

// Metre (task 14): Write melody with the AI on a waltz asks ACE for 3/4 and reads its score in 3/4.
describe('runAiMelody on a waltz', () => {
  const WALTZ = 'X:1\nM:3/4\nL:1/8\nQ:1/4=96\nV: Vocal\nK:C\n% chorus\nV: Vocal\n"F"f2 a2 c\'2|"C"g6|"G"d2 "G7"f2 g2|"C"c6|\n';
  const waltz = () => writeMelody(orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 96, seed: 'ai-melody-waltz', timeSignature: '3/4', allowAnyMetre: true })));

  it("sends the song's metre and a length of three-beat bars; the chorus takes three chords a bar", async () => {
    const base = waltz();
    const input = applyLyricsFirst(base, linesFor(base, ['chorus']));
    const sent: ScoreRequest[] = [];
    const r = await runAiMelody({ aceMusic: fakeAce(sent, WALTZ), writeLyrics: () => Promise.reject(new Error('no words needed')) }, input, { types: ['chorus'] }, () => undefined, new AbortController().signal, clock);
    expect(sent[0]!.timeSignature).toBe('3/4');
    const bars = input.songStructure.reduce((n, s) => n + s.bars.length, 0);
    expect(sent[0]!.duration).toBe(Math.min(600, Math.max(10, Math.round((bars * 3 * 60) / 96))));
    expect(r.ai.sections['chorus']!.chords).toEqual([['F', 'F', 'F'], ['C', 'C', 'C'], ['G', 'G7', 'G7'], ['C', 'C', 'C']]);
    const out = applyAiMelody(input, r.ai);
    expect(out.timeSignature).toBe('3/4');
    const chorus = out.songStructure.find((s) => s.name.startsWith('chorus'))!;
    expect(chorus.bars[0]!.chords).toEqual(['F', 'F', 'F']);
  });

  it('fails on reading when the AI wrote in 4/4, naming both metres', async () => {
    const base = waltz();
    const input = applyLyricsFirst(base, linesFor(base, ['chorus']));
    await expect(runAiMelody({ aceMusic: fakeAce([]), writeLyrics: () => Promise.reject(new Error('no')) }, input, { types: ['chorus'] }, () => undefined, new AbortController().signal, clock)).rejects.toThrow("the AI's score is in 4/4; this song is in 3/4");
  });
});
