// Upload and record tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the recorder's
// lead-in trim and the dialog's rules.

import { describe, expect, it } from 'vitest';

import { alignTake } from '../src/audio/recorder';
import { DEFAULT_RECORD_OPTIONS, defaultUserTrackName, userTrackNameProblem } from '../src/editor/sequencer/userTrack';

describe('recorder', () => {
  // 10 samples a second; blocks of 4 samples stamped with their first sample's context time
  const rate = 10;
  const block = (t: number, from: number) => ({ t, d: Float32Array.from({ length: 4 }, (_, i) => from + i) });
  const flat = (chunks: Float32Array[]) => chunks.flatMap((c) => [...c]);

  it('alignTake drops samples before the song start', () => {
    const blocks = [block(1.0, 0), block(1.4, 4), block(1.8, 8)];
    expect(flat(alignTake(blocks, rate, 1.6))).toEqual([6, 7, 8, 9, 10, 11]);
    expect(() => alignTake(blocks, rate, 5)).toThrow(/before the song reached/u);
  });

  it('alignTake pads silence when the microphone starts after the song start', () => {
    expect(flat(alignTake([block(1.2, 1)], rate, 1.0))).toEqual([0, 0, 1, 2, 3, 4]);
  });

  it('alignTake fills a missing block with silence', () => {
    expect(flat(alignTake([block(1.0, 1), block(1.8, 9)], rate, 1.0))).toEqual([1, 2, 3, 4, 0, 0, 0, 0, 9, 10, 11, 12]);
  });
});

describe('the upload and record dialog', () => {
  it('defaultUserTrackName numbers recordings and vocals', () => {
    expect(defaultUserTrackName('upload', 'electricGuitars', 'My riff.final.wav', [])).toBe('My riff.final');
    expect(defaultUserTrackName('upload', 'electricGuitars', 'Bass', ['Bass'])).toBe('Bass 2');
    expect(defaultUserTrackName('record', 'keys', undefined, ['Recording 1'])).toBe('Recording 2');
    expect(defaultUserTrackName('record', 'vocals', undefined, ['Vocal'])).toBe('Vocal 2');
    expect(defaultUserTrackName('upload', 'vocals', 'take.wav', ['Vocal', 'Vocal 2'])).toBe('Vocal 3');
  });

  it('dialog refuses a taken name', () => {
    expect(userTrackNameProblem('Bass', ['Drums', 'Bass'])).toMatch(/already/u);
    expect(userTrackNameProblem('  ', [])).toMatch(/name/u);
    expect(userTrackNameProblem('Guitar take', ['Bass'])).toBeUndefined();
    expect(userTrackNameProblem('Guitar(1)', [])).toMatch(/cannot be used/u);
    expect(userTrackNameProblem('Keys wet', [])).toMatch(/cannot be used/u);
    expect(userTrackNameProblem('Keys wet+chorus', [])).toMatch(/cannot be used/u);
  });

  it('defaultUserTrackName makes a usable name from any file name', () => {
    expect(defaultUserTrackName('upload', 'electricGuitars', 'Guitar(1).wav', [])).toBe('Guitar 1');
    expect(defaultUserTrackName('upload', 'drums', 'loop-kicks.wav', [])).toBe('loop kicks');
    expect(defaultUserTrackName('upload', 'keys', 'pad wet+chorus.wav', [])).toBe('pad wet chorus');
    expect(defaultUserTrackName('upload', 'vocals', 'x.wav', [])).toBe('Vocal 1'); // no lead Vocal (an empty song)
    expect(defaultUserTrackName('record', 'vocals', undefined, ['Vocal 1'])).toBe('Vocal 2');
  });

  it('count-in and click start unticked', () => {
    expect(DEFAULT_RECORD_OPTIONS).toEqual({ countIn: false, click: false });
  });
});

describe('Clean up…', () => {
  it('a vocal loses its room and gets the vocal chain; anything else only loses its room', async () => {
    const { defaultCleanUpSteps } = await import('../src/editor/sequencer/CleanUpDialog');
    expect(defaultCleanUpSteps(true)).toEqual({ separate: false, dereverb: true, chain: true });
    expect(defaultCleanUpSteps(false)).toEqual({ separate: false, dereverb: true, chain: false });
  });
});
