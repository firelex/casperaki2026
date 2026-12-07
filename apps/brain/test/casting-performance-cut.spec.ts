// The casting's recut performance (docs/superpowers/specs/2026-12-05-talent-submit-design.md, "The recut"): which parts
// of the song are kept, the mapping from song time to performance time, and the cut audio (real ffmpeg).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { applyRapLyrics, orchestrate } from '@casperaki/arrangement';
import { parseSong } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { cutLevels, cutLyrics, cutOf, cutRap, cutSections, cutSongAudio, performanceCut, toPerformance, toSong } from '../src/casting/performanceCut.js';
import { performedRap, rappedSections } from '../src/casting/video.js';
import { wavLevels, wavSeconds } from '../src/routes/renders.js';
import { songTiming } from '../src/video/videoInput.js';

/** Sections of 8 s each, by name, end to end. */
const timed = (...names: string[]) => names.map((name, i) => ({ name, startSeconds: i * 8, endSeconds: (i + 1) * 8 }));

describe('the parts the performance keeps', () => {
  it('keeps the intro, then the verse leading into the first chorus, its pre-chorus and that chorus', () => {
    const cut = performanceCut(timed('Intro', 'Verse 1', 'Verse 2', 'Pre-chorus 1', 'Chorus 1', 'Verse 3', 'Pre-chorus 2', 'Chorus 2'), []);
    expect(cut.spans).toEqual([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 16, toSeconds: 40 }]);
    expect(cut.seconds).toBe(32);
  });
  it('keeps the whole start when one verse leads straight into the chorus', () => {
    expect(performanceCut(timed('Intro', 'Verse 1', 'Chorus 1', 'Pre-chorus 1', 'Chorus 2'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 24 }]);
    expect(performanceCut(timed('Intro', 'Verse 1', 'Pre-chorus 1', 'Chorus 1', 'Verse 2'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 32 }]);
  });
  it('starts on the verse leading in when the song starts on a verse', () => {
    expect(performanceCut(timed('Verse 1', 'Verse 2', 'Pre-chorus 1', 'Chorus 1'), []).spans).toEqual([{ fromSeconds: 8, toSeconds: 32 }]);
    expect(performanceCut(timed('Verse 1', 'Chorus 1', 'Verse 2', 'Chorus 2'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 16 }]);
  });
  it('keeps an opening chorus: chorus, verse, chorus', () => {
    expect(performanceCut(timed('Chorus 1', 'Verse 1', 'Chorus 2', 'Verse 2'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 24 }]);
    expect(performanceCut(timed('Intro', 'Chorus 1', 'Verse 1', 'Pre-chorus 1', 'Chorus 2'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 40 }]);
    expect(performanceCut(timed('Chorus 1', 'Verse 1', 'Verse 2', 'Chorus 2'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 16, toSeconds: 32 }]);
  });
  it('keeps the start to the first chorus when no verse comes before a chorus', () => {
    expect(performanceCut(timed('Intro', 'Pre-chorus 1', 'Chorus 1', 'Bridge'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 24 }]);
    expect(performanceCut(timed('Intro', 'Chorus 1', 'Bridge'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 16 }]);
  });
  it('matches names whatever their case, spaces and hyphens, and a post-chorus is no chorus', () => {
    expect(performanceCut(timed('intro', 'verse1', 'verse2', 'preChorus1', 'chorus1'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 16, toSeconds: 40 }]);
    expect(performanceCut(timed('Intro', 'Verse 1', 'PRE CHORUS', 'Post-chorus 1', 'CHORUS'), []).spans).toEqual([{ fromSeconds: 0, toSeconds: 40 }]);
  });
  it('with a rap verse among the verses before the chorus, keeps the sung verse and the rapped verse (owner 2026-12-07)', () => {
    // Casper Pop: a sung verse 1, a rapped verse 2, then the pre-chorus and the chorus.
    expect(performanceCut(timed('Intro', 'Verse 1', 'Verse 2', 'Pre-chorus 1', 'Chorus 1', 'Verse 3'), ['verse2']).spans).toEqual([{ fromSeconds: 0, toSeconds: 40 }]);
    // The rap first, then the sung verse.
    expect(performanceCut(timed('Intro', 'Verse 1', 'Verse 2', 'Verse 3', 'Chorus 1'), ['Verse 2']).spans).toEqual([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 16, toSeconds: 40 }]);
    // A rap that is not before the first chorus changes nothing.
    expect(performanceCut(timed('Intro', 'Verse 1', 'Verse 2', 'Chorus 1', 'Verse 3'), ['verse3']).spans).toEqual([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 16, toSeconds: 32 }]);
  });
  it('refuses a song without a chorus, naming its sections', () => {
    expect(() => performanceCut(timed('Intro', 'Verse 1', 'Post-chorus'), [])).toThrow(/no chorus.*Intro, Verse 1, Post-chorus/);
  });
  it('refuses spans out of order or empty', () => {
    expect(() => cutOf([])).toThrow(/no part/);
    expect(() => cutOf([{ fromSeconds: 4, toSeconds: 4 }])).toThrow(/empty/);
    expect(() => cutOf([{ fromSeconds: 4, toSeconds: 8 }, { fromSeconds: 6, toSeconds: 9 }])).toThrow(/starts before/);
    expect(cutOf([{ fromSeconds: 0, toSeconds: 4 }, { fromSeconds: 4, toSeconds: 9 }]).spans).toEqual([{ fromSeconds: 0, toSeconds: 9 }]);
  });
});

describe('song time in the performance', () => {
  // Kept: 0-8 (the intro), then 24-40; 8-24 is cut. (The mapping, whatever the rule that chose the parts.)
  const cut = cutOf([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 24, toSeconds: 40 }]);
  it('maps kept times and says which are cut', () => {
    expect(toPerformance(cut, 3)).toBe(3);
    expect(toPerformance(cut, 12)).toBeNull();
    expect(toPerformance(cut, 24)).toBe(8);
    expect(toPerformance(cut, 39)).toBe(23);
    expect(toPerformance(cut, 45)).toBeNull();
    expect(toSong(cut, 3)).toBe(3);
    expect(toSong(cut, 8)).toBe(24);
    expect(toSong(cut, 23)).toBe(39);
    // Past the end the song plays on (the fade).
    expect(toSong(cut, 26)).toBe(42);
    expect(() => toSong(cut, -1)).toThrow(/before its start/);
  });
  it('re-times the sections, the cut ones gone', () => {
    expect(cutSections(cut, timed('Intro', 'Verse 1', 'Verse 2', 'Pre-chorus 1', 'Chorus 1', 'Verse 3'))).toEqual([
      { name: 'Intro', startSeconds: 0, endSeconds: 8 },
      { name: 'Pre-chorus 1', startSeconds: 8, endSeconds: 16 },
      { name: 'Chorus 1', startSeconds: 16, endSeconds: 24 },
    ]);
  });
  it('keeps the lines starting in a kept part (their words with them, ends at most at the join) and drops the rest', () => {
    const lines = [
      { text: 'In the intro', startSeconds: 2, endSeconds: 8.5, words: [2, 3, 4] },
      { text: 'Verse words', startSeconds: 10, endSeconds: 13, words: [10, 11] },
      { text: 'Before the chorus', startSeconds: 25, endSeconds: 28, words: [25, 26, 27] },
      { text: 'The hook', startSeconds: 33, endSeconds: 36, words: [33, 34] },
      { text: 'After it', startSeconds: 41, endSeconds: 44, words: [41, 42] },
    ];
    expect(cutLyrics(cut, lines)).toEqual([
      { text: 'In the intro', startSeconds: 2, endSeconds: 8, words: [2, 3, 4] },
      { text: 'Before the chorus', startSeconds: 9, endSeconds: 12, words: [9, 10, 11] },
      { text: 'The hook', startSeconds: 17, endSeconds: 20, words: [17, 18] },
    ]);
  });
  it('drops the rap parts cut away and maps the kept ones', () => {
    const rap = [
      { name: 'verse1', startSeconds: 8, endSeconds: 16, lines: ['a'] },
      { name: 'chorus1', startSeconds: 32, endSeconds: 40, lines: ['b'] },
    ];
    expect(cutRap(cut, rap)).toEqual([{ name: 'chorus1', startSeconds: 16, endSeconds: 24, lines: ['b'] }]);
  });
  it('hears song-time levels through the cut, the fade included, and refuses levels that end too soon', () => {
    // One level per second of song: the level is the second's number.
    const levels = Array.from({ length: 48 }, (_, i) => i);
    expect(cutLevels(cut, levels, 1, 27)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42]);
    expect(() => cutLevels(cut, levels.slice(0, 30), 1, 27)).toThrow(/levels end at 30\.00 s/);
  });
});

describe('a rapped song through the cut', () => {
  const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'casting-video' });
  const rapOn = (segment: string) => {
    const clip = {
      attachedTo: { instrument: 'Rap', scope: 'segment', segment },
      conditioning: { hashes: ['b'.repeat(64)] },
      id: `ace:${segment}:Rap:1`,
      kind: 'ace-step-conditioned',
      modelId: 'ACE-Step',
      modelVersion: '1',
      output: { durationSeconds: 16, sha256: 'a'.repeat(64), uri: `vocal-take:${'a'.repeat(64)}.ogg` },
    };
    return applyRapLyrics(parseSong({ ...base, aiArtifacts: [...base.aiArtifacts, clip] }), { [segment]: ['Line one here', 'Line two there'] });
  };
  // Intro 0-8, Verse 1 8-24, Verse 2 24-40, Pre-chorus 1 40-56, Chorus 1 56-72: performed 0-8 then 24-72.
  const cut = performanceCut(songTiming(base).sections, []);
  it('keeps a rapped first verse with the sung verse after it', () => {
    expect(cut.spans).toEqual([{ fromSeconds: 0, toSeconds: 8 }, { fromSeconds: 24, toSeconds: 72 }]);
    const verse = base.songStructure.find((s) => s.name.startsWith('verse'))!.name;
    const rapped = rapOn(verse);
    const withRap = performanceCut(songTiming(rapped).sections, rappedSections(rapped));
    expect(withRap.spans).toEqual([{ fromSeconds: 0, toSeconds: 72 }]);
    expect(performedRap(rapped, withRap)).toEqual([{ name: verse, startSeconds: 8, endSeconds: 24, lines: ['Line one here', 'Line two there'] }]);
  });
  it('keeps a rapped chorus, in performance time', () => {
    const chorus = base.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
    expect(performedRap(rapOn(chorus), cut)).toEqual([{ name: chorus, startSeconds: 40, endSeconds: 56, lines: ['Line one here', 'Line two there'] }]);
  });
});

describe('the cut audio', () => {
  it('plays the kept parts end to end with a short crossfade at the join, then the fade tail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casting-cut-'));
    try {
      // A song with a loudness per section: intro 0-2 s (0.2), verse 1 2-6 s (0.9, cut), verse 2, pre-chorus and chorus
      // 6-10 s (0.4), then 0.6.
      const song = join(dir, 'song.wav');
      const amp = '0.2*lt(t,2)+0.9*gte(t,2)*lt(t,6)+0.4*gte(t,6)*lt(t,10)+0.6*gte(t,10)'.replace(/,/gu, '\\,');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=(${amp})*sin(440*2*PI*t):s=48000:d=16`, '-ac', '2', '-c:a', 'pcm_s16le', song]);
      const sections = [
        { name: 'Intro', startSeconds: 0, endSeconds: 2 },
        { name: 'Verse 1', startSeconds: 2, endSeconds: 6 },
        { name: 'Verse 2', startSeconds: 6, endSeconds: 7 },
        { name: 'Pre-chorus 1', startSeconds: 7, endSeconds: 8 },
        { name: 'Chorus 1', startSeconds: 8, endSeconds: 10 },
        { name: 'Verse 2', startSeconds: 10, endSeconds: 16 },
      ];
      const cut = performanceCut(sections, []);
      expect(cut.seconds).toBe(6);
      const out = join(dir, 'performance.wav');
      cutSongAudio({ ffmpegBin: 'ffmpeg', songPath: song, songSeconds: 16, cut, tailSeconds: 3, outPath: out });
      expect(wavSeconds(out)).toBeCloseTo(9, 2);
      // Each part's loudness as the song has it (0.05 s bins).
      const own = wavLevels(song, 0.05);
      const [intro, verse, chorus, tail] = [own[20]!, own[80]!, own[170]!, own[250]!];
      expect(verse).toBeGreaterThan(chorus * 2);
      const levels = wavLevels(out, 0.05);
      // The intro, verse 2, the pre-chorus and chorus, the tail at their own loudness: the loud verse is gone.
      for (let i = 0; i < 39; i++) expect(levels[i]).toBeCloseTo(intro, 2);
      for (let i = 41; i < 119; i++) expect(levels[i]).toBeCloseTo(chorus, 2);
      for (let i = 121; i < 179; i++) expect(levels[i]).toBeCloseTo(tail, 2);
      expect(Math.max(...levels)).toBeLessThan(tail + 0.02);
      // At the join the two cross over: no gap, and (equal power: the gains' squares sum to one) at most the 3 dB rise
      // two parts in phase can make.
      for (const i of [39, 40]) {
        expect(levels[i]).toBeGreaterThan(intro * 0.8);
        expect(levels[i]).toBeLessThan(chorus * Math.SQRT2);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("refuses a song whose export ends before the chorus and the fade, naming both", () => {
    const cut = performanceCut(timed('Intro', 'Verse 1', 'Chorus 1'), []);
    expect(() => cutSongAudio({ ffmpegBin: 'ffmpeg', songPath: '/nowhere.wav', songSeconds: 25, cut, tailSeconds: 3, outPath: '/nowhere-out.wav' })).toThrow(/24\.0 s.*25\.0 s/);
  });
});
