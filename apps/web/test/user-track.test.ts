// Upload and record tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): the recorder's
// lead-in trim and the dialog's rules.

import { describe, expect, it } from 'vitest';

import { trimLeadIn } from '../src/audio/recorder';
import { DEFAULT_RECORD_OPTIONS, defaultUserTrackName, userTrackNameProblem } from '../src/editor/sequencer/userTrack';

describe('recorder', () => {
  it('trimLeadIn drops samples before the song start', () => {
    const rate = 10;
    // 3 chunks of 4 samples from t = 1.0 s: samples 0..11 at 1.0, 1.1, ... 2.1 s
    const chunks = [0, 1, 2].map((c) => Float32Array.from({ length: 4 }, (_, i) => c * 4 + i));
    const out = trimLeadIn(chunks, rate, 1.0, 1.55); // the song reaches its start between samples 5 and 6
    expect([...out.flatMap((c) => [...c])]).toEqual([6, 7, 8, 9, 10, 11]);
    expect(trimLeadIn(chunks, rate, 1.0, 0.5).flatMap((c) => [...c])).toHaveLength(12); // the song started first
    expect(() => trimLeadIn(chunks, rate, 1.0, 5)).toThrow(/before the song reached/u);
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
  });

  it('count-in and click start unticked', () => {
    expect(DEFAULT_RECORD_OPTIONS).toEqual({ countIn: false, click: false });
  });
});
