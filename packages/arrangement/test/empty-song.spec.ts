// Empty songs (owner 2026-11-29: "allow empty new songs, I want to upload a backing track, then record vocals and
// export"): no generated tracks; the song grows in 8-bar sections to hold its uploaded tracks.

import { FOUR_FOUR, isEmptySong, parseSong, userAudioTracks } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { addUserAudioTrack, emptySong, moveUserAudio, orchestrate, trackOptions } from '../src/index.js';

const SHA = 'e'.repeat(64);
const EMPTY = emptySong({ genre: 'brightPop', key: 'A', bpm: 120, seed: 'empty-1', timeSignature: FOUR_FOUR }); // a bar is 2 s, a section 16 s
const totalSec = (s: typeof EMPTY) => s.songStructure.reduce((n, x) => n + x.bars.length, 0) * 2;

describe('empty songs', () => {
  it('is one 8-bar section with no tracks, a valid song with its generator settings', () => {
    expect(parseSong(JSON.parse(JSON.stringify(EMPTY)))).toEqual(EMPTY);
    expect(EMPTY.instrumentDefinitions).toEqual([]);
    expect(EMPTY.songStructure.map((s) => [s.name, s.bars.length])).toEqual([['part1', 8]]);
    expect(isEmptySong(EMPTY)).toBe(true);
    expect(isEmptySong(orchestrate({ genre: 'brightPop', key: 'A', bpm: 120, seed: 'x' }))).toBe(false);
    expect(Object.keys(trackOptions(EMPTY).tracks)).toEqual([]);
  });

  it('grows to hold an uploaded track', () => {
    const song = addUserAudioTrack(EMPTY, { track: 'Backing', group: 'synths', startSec: 0, sha256: SHA, durationSeconds: 40, lufs: -24 });
    expect(song.songStructure.map((s) => s.name)).toEqual(['part1', 'part2', 'part3']);
    expect(totalSec(song)).toBe(48);
    expect(Object.keys(song.arrangement)).toEqual(['part1', 'part2', 'part3']);
    expect(userAudioTracks(song)).toHaveLength(1);
  });

  it('grows when a track is moved past its end, never shrinks', () => {
    const song = addUserAudioTrack(EMPTY, { track: 'Backing', group: 'synths', startSec: 0, sha256: SHA, durationSeconds: 10, lufs: -24 });
    expect(totalSec(song)).toBe(16);
    expect(totalSec(moveUserAudio(song, 'Backing', 20))).toBe(32);
    expect(totalSec(moveUserAudio(moveUserAudio(song, 'Backing', 20), 'Backing', 0))).toBe(32);
  });

  it('a generated song does not grow', () => {
    const gen = orchestrate({ genre: 'brightPop', key: 'A', bpm: 120, seed: 'x' });
    const song = addUserAudioTrack(gen, { track: 'Backing', group: 'synths', startSec: 0, sha256: SHA, durationSeconds: 3600, lufs: -24 });
    expect(song.songStructure).toEqual(gen.songStructure);
  });
});
