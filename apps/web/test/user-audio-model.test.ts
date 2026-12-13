// Uploaded tracks in the track model (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md).

import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { buildSequencerModel, orderTracks } from '../src/editor/sequencerModel';
import { makeFixtureSong } from './fixture';

const SHA = 'a'.repeat(64);

function withUpload(song: Song, o: { track?: string; group?: string; startSec?: number; durationSeconds?: number; bpm?: number; transcription?: unknown; trim?: Record<string, unknown> } = {}): Song {
  const track = o.track ?? 'Guitar take';
  return {
    ...song,
    aiArtifacts: [
      ...song.aiArtifacts,
      {
        id: `user-audio:${track}:${SHA.slice(0, 8)}`,
        kind: 'user-audio',
        modelId: 'user',
        modelVersion: 'upload',
        output: { uri: `vocal-take:${SHA}.ogg`, sha256: SHA, durationSeconds: o.durationSeconds ?? 10, lufs: -24 },
        attachedTo: { scope: 'track', instrument: track, group: o.group ?? 'electricGuitars', startSec: o.startSec ?? 0, bpm: o.bpm ?? song.bpm, ...(o.trim ?? {}) },
        ...(o.transcription ? { transcription: o.transcription } : {}),
      },
    ],
  } as Song;
}

describe('uploaded tracks in the track model', () => {
  it('user audio track has one clip at its start', () => {
    const { song } = makeFixtureSong();
    const secPerBar = (4 * 60) / song.bpm;
    const m = buildSequencerModel(withUpload(song, { startSec: secPerBar * 2.5, durationSeconds: secPerBar * 3 }));
    const t = m.tracks.find((x) => x.name === 'Guitar take')!;
    expect(t.audioOnly).toBe(true);
    expect(t.userAudio).toEqual({ group: 'electricGuitars', startSec: secPerBar * 2.5, durationSec: secPerBar * 3, offsetSec: 0, lengthSec: secPerBar * 3, fadeInSec: 0, fadeOutSec: 0, stale: false });
    expect(t.clips).toHaveLength(1);
    expect(t.clips[0]!.startBar).toBeCloseTo(2.5, 9);
    expect(t.clips[0]!.bars).toBeCloseTo(3, 9);
    const holding = m.sections.findIndex((s) => s.startBar <= 2.5 && 2.5 < s.startBar + s.bars);
    expect(t.clips[0]!.section).toBe(holding);
  });

  it("a vocal chops track lists its single chops, the muted ones marked, to draw and edit one by one", () => {
    const { song } = makeFixtureSong();
    const section = song.songStructure[1]!.name;
    const chopList = [{ key: `${section}:0:0`, atSec: 0.1, lengthSec: 0.3, word: 'home' }, { key: `${section}:0:1`, atSec: 0.6, lengthSec: 0.3, word: 'night' }];
    const chopsOptions = { pick: [0], variation: 0, stutter: true, blips: 'some', lowpassHz: null, delay: null, gapsOnly: false, muted: [`${section}:0:1`] };
    const m = buildSequencerModel(withUpload(song, { track: `Chops ${section}`, group: 'vocals', trim: { chopsOf: section, chopList, chopsOptions } }));
    const u = m.tracks.find((x) => x.name === `Chops ${section}`)!.userAudio!;
    expect(u.chopsOf).toBe(section);
    expect(u.chops).toEqual([{ ...chopList[0], muted: false }, { ...chopList[1], muted: true }]);
  });

  it('a clip before the song starts belongs to the first section', () => {
    const { song } = makeFixtureSong();
    const t = buildSequencerModel(withUpload(song, { startSec: -1 })).tracks.find((x) => x.name === 'Guitar take')!;
    expect(t.clips[0]!.section).toBe(0);
    expect(t.clips[0]!.startBar).toBeLessThan(0);
  });

  it('stale user audio is marked', () => {
    const { song } = makeFixtureSong();
    const t = buildSequencerModel(withUpload(song, { bpm: song.bpm + 3 })).tracks.find((x) => x.name === 'Guitar take')!;
    expect(t.userAudio!.stale).toBe(true);
    expect(t.clips[0]!.stale).toBe(true);
  });

  it('vocal transcription becomes notes', () => {
    const { song } = makeFixtureSong();
    const secPerBeat = 60 / song.bpm;
    const m = buildSequencerModel(
      withUpload(song, {
        track: 'Vocal 2',
        group: 'vocals',
        startSec: secPerBeat * 4,
        transcription: [
          { onsetSec: secPerBeat * 1.02, offsetSec: secPerBeat * 2, midi: 64 }, // beat 5 after the clip's start (rounded to a 16th)
          { onsetSec: secPerBeat * 3, offsetSec: secPerBeat * 3.05, midi: 67 }, // shorter than a 16th: a 16th long
        ],
      }),
    );
    const t = m.tracks.find((x) => x.name === 'Vocal 2')!;
    expect(t.isVocal).toBe(true);
    expect(t.clips[0]!.notes).toEqual([
      { start: 5, length: 1, pitch: 64, kind: 'note' },
      { start: 7, length: 0.25, pitch: 67, kind: 'note' },
    ]);
    expect(t.pitchRange).toEqual({ low: 64, high: 67 });
  });

  it('trackOrder ignores unknown names and ranks unlisted tracks', () => {
    const t = (...names: string[]) => names.map((name) => ({ name }));
    const names = (xs: { name: string }[]) => xs.map((x) => x.name);
    // natural order A B C D; saved order C A (and a gone track): B keeps its place after A, D after C
    expect(names(orderTracks(t('A', 'B', 'C', 'D'), ['C', 'Gone', 'A']))).toEqual(['C', 'D', 'A', 'B']);
    // a track ranked before every saved one goes first
    expect(names(orderTracks(t('Vocal', 'Drums', 'Bass'), ['Bass', 'Drums']))).toEqual(['Vocal', 'Bass', 'Drums']);
    expect(orderTracks(t('A', 'B'), undefined)).toEqual(t('A', 'B'));
  });

  it('the model follows the song trackOrder', () => {
    const { song } = makeFixtureSong();
    const up = withUpload(song);
    const first = buildSequencerModel(up).tracks[0]!.name;
    const m = buildSequencerModel({ ...up, trackOrder: ['Guitar take', first] });
    const names = m.tracks.map((t) => t.name);
    expect(names.indexOf('Guitar take')).toBeLessThan(names.indexOf(first));
    expect(names[0]).toBe('Guitar take');
  });

  it('a trimmed clip shows its window, and only the notes inside it', () => {
    const { song } = makeFixtureSong();
    const secPerBeat = 60 / song.bpm;
    const m = buildSequencerModel(
      withUpload(song, {
        track: 'Vocal 2',
        group: 'vocals',
        startSec: secPerBeat * 8,
        durationSeconds: secPerBeat * 16,
        trim: { offsetSec: secPerBeat * 4, lengthSec: secPerBeat * 4, fadeInSec: secPerBeat },
        transcription: [
          { onsetSec: secPerBeat * 1, offsetSec: secPerBeat * 2, midi: 60 }, // before the window: hidden
          { onsetSec: secPerBeat * 5, offsetSec: secPerBeat * 6, midi: 64 }, // in it: at beat 8 + (5 - 4) = 9
          { onsetSec: secPerBeat * 9, offsetSec: secPerBeat * 10, midi: 67 }, // after it: hidden
        ],
      }),
    );
    const t = m.tracks.find((x) => x.name === 'Vocal 2')!;
    expect(t.clips[0]!.startBar).toBeCloseTo(2, 9);
    expect(t.clips[0]!.bars).toBeCloseTo(1, 9);
    expect(t.clips[0]!.notes).toEqual([{ start: 9, length: 1, pitch: 64, kind: 'note' }]);
    expect(t.userAudio).toMatchObject({ offsetSec: secPerBeat * 4, lengthSec: secPerBeat * 4, fadeInSec: secPerBeat, fadeOutSec: 0 });
  });
});
