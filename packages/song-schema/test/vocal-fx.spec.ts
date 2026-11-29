import { describe, expect, it } from 'vitest';
import {
  AIArtifactSchema,
  isVocalFxPlaying,
  sectionStartSec,
  vocalFxOf,
  vocalFxTakeOf,
  vocalTakeFingerprint,
  type AIArtifact,
  type Song,
} from '../src/index.js';

const TAKE_SHA = 'b'.repeat(64);

function makeSong(): Song {
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: 120,
    songStructure: [
      { name: 'verse', bars: Array.from({ length: 8 }, () => ({ chords: ['C', 'C', 'G', 'G'] })) },
      { name: 'chorus1', bars: [{ chords: ['F', 'F', 'C', 'C'] }] },
    ],
    arrangement: {
      verse: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
      chorus1: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
    },
    patterns: {},
    instrumentDefinitions: [],
    aiArtifacts: [],
  } as unknown as Song;
}

const fxArtifact = (over: Record<string, unknown> = {}) => ({
  id: 'fx1',
  kind: 'vocal-fx',
  modelId: 'vocal-fx',
  modelVersion: '1',
  conditioning: { hashes: [TAKE_SHA] },
  output: { uri: 'fx1.wav', sha256: 'c'.repeat(64) },
  attachedTo: { scope: 'segment', segment: 'chorus1', instrument: 'Vocal' },
  vocalFx: { effect: 'hardTune', mode: 'replace', startSec: 1.5, endSec: 2.5, words: 'love', reason: 'the hook word' },
  ...over,
});

describe('vocal-fx artifact schema', () => {
  it('a vocal-fx artifact parses', () => {
    expect(AIArtifactSchema.parse(fxArtifact()).vocalFx?.effect).toBe('hardTune');
  });
  it('rejects vocalFx on another kind', () => {
    expect(() => AIArtifactSchema.parse(fxArtifact({ kind: 'soulx-vocal' }))).toThrow(/only they, carry vocalFx/);
  });
  it('rejects a vocal-fx artifact without vocalFx', () => {
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: undefined }))).toThrow(/carry vocalFx/);
  });
  it('rejects mode not matching the effect', () => {
    const v = { effect: 'delayThrow', mode: 'replace', startSec: 1, endSec: 2, words: 'w', reason: 'r' };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v }))).toThrow(/mode must match/);
  });
  it('rejects endSec <= startSec', () => {
    const v = { effect: 'hardTune', mode: 'replace', startSec: 2, endSec: 2, words: 'w', reason: 'r' };
    expect(() => AIArtifactSchema.parse(fxArtifact({ vocalFx: v }))).toThrow(/endSec/);
  });
  it('rejects a vocal-fx artifact not attached to a section Vocal', () => {
    expect(() => AIArtifactSchema.parse(fxArtifact({ attachedTo: { scope: 'song' } }))).toThrow(/Vocal track/);
    expect(() =>
      AIArtifactSchema.parse(fxArtifact({ attachedTo: { scope: 'segment', segment: 'verse', instrument: 'Bass' } })),
    ).toThrow(/Vocal track/);
  });
});

describe('isVocalFxPlaying', () => {
  function setup(): { song: Song; fx: AIArtifact; take: AIArtifact } {
    const song = makeSong();
    const take = {
      id: 'take1',
      kind: 'soulx-vocal',
      modelId: 'm',
      modelVersion: 'v',
      conditioning: { hashes: [vocalTakeFingerprint(song, 'chorus1', 'Vocal')] },
      output: { uri: 'take.wav', sha256: TAKE_SHA },
      attachedTo: { scope: 'segment', segment: 'chorus1', instrument: 'Vocal' },
    } as unknown as AIArtifact;
    const fx = AIArtifactSchema.parse(fxArtifact());
    song.aiArtifacts = [take, fx];
    return { song, fx, take };
  }
  it('lists the vocal-fx artifacts and finds the take', () => {
    const { song, fx, take } = setup();
    expect(vocalFxOf(song)).toEqual([fx]);
    expect(vocalFxTakeOf(song, fx)).toBe(take);
  });
  it('is true for a fresh, unmuted take with a matching sha', () => {
    const { song, fx } = setup();
    expect(isVocalFxPlaying(song, fx)).toBe(true);
  });
  it('is false when the fx is muted', () => {
    const { song, fx } = setup();
    expect(isVocalFxPlaying(song, { ...fx, muted: true })).toBe(false);
  });
  it('is false when the take is muted', () => {
    const { song, fx, take } = setup();
    song.aiArtifacts = [{ ...take, muted: true }, fx];
    expect(isVocalFxPlaying(song, fx)).toBe(false);
  });
  it('is false when no take has that sha (re-sung)', () => {
    const { song, fx, take } = setup();
    song.aiArtifacts = [{ ...take, output: { ...take.output, sha256: 'd'.repeat(64) as never } }, fx];
    expect(isVocalFxPlaying(song, fx)).toBe(false);
  });
  it('is false when the take is stale', () => {
    const { song, fx } = setup();
    (song.songStructure[1]!.bars[0] as { chords: string[] }).chords[0] = 'D';
    expect(isVocalFxPlaying(song, fx)).toBe(false);
  });
});

describe('sectionStartSec', () => {
  it('is the summed bars x 4 beats at the song tempo', () => {
    const song = makeSong();
    expect(sectionStartSec(song, 'verse')).toBe(0);
    expect(sectionStartSec(song, 'chorus1')).toBe(16);
  });
  it('throws naming an unknown section', () => {
    expect(() => sectionStartSec(makeSong(), 'bridge')).toThrow(/bridge/);
  });
});
