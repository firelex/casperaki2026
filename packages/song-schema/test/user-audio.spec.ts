import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { isTakeFresh, parseSong, type AIArtifact, type Song } from '../src/index.js';
import { isUserAudioFresh, USER_AUDIO_GROUP_TYPES, USER_AUDIO_GROUPS, USER_AUDIO_KIND, userAudioTracks } from '../src/user-audio.js';

const base = {
  key: 'C major',
  bpm: 100,
  songStructure: [{ name: 'verse1', bars: [{ chords: ['C'] }, { chords: ['F'] }] }],
  arrangement: {},
};

const upload = (over: Partial<AIArtifact> & { attachedTo?: unknown } = {}): unknown => ({
  id: 'user-audio:Guitar take:abcdef12',
  kind: USER_AUDIO_KIND,
  modelId: 'user',
  modelVersion: 'upload',
  output: { uri: `vocal-take:${'a'.repeat(64)}.ogg`, sha256: 'a'.repeat(64), durationSeconds: 12.5, lufs: -24 },
  attachedTo: { scope: 'track', instrument: 'Guitar take', group: 'electricGuitars', startSec: -0.5, bpm: 100 },
  ...over,
});

const songWith = (...artifacts: unknown[]): Song => parseSong({ ...base, aiArtifacts: artifacts });

describe('user-audio tracks', () => {
  it('parses a track-scoped user-audio artifact', () => {
    const transcription = [{ onsetSec: 0.1, offsetSec: 0.6, midi: 64 }];
    const song = songWith(upload({ transcription }));
    const [a] = userAudioTracks(song);
    expect(a!.attachedTo).toEqual({ scope: 'track', instrument: 'Guitar take', group: 'electricGuitars', startSec: -0.5, bpm: 100 });
    expect(a!.transcription).toEqual(transcription);
    expect(parseSong(JSON.parse(JSON.stringify(song)))).toEqual(song);
  });

  it('rejects transcription on other kinds', () => {
    expect(() =>
      songWith({
        ...(upload() as object),
        kind: 'ace-step-conditioned',
        attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'AI Guitar' },
        transcription: [{ onsetSec: 0, offsetSec: 1, midi: 60 }],
      }),
    ).toThrow();
  });

  it('rejects a track scope on other kinds', () => {
    expect(() => songWith({ ...(upload() as object), kind: 'ace-step-conditioned' })).toThrow();
  });

  it('rejects an unknown group', () => {
    expect(() => songWith(upload({ attachedTo: { scope: 'track', instrument: 'X', group: 'strings', startSec: 0, bpm: 100 } as never }))).toThrow();
  });

  it('fresh until the tempo changes', () => {
    const song = songWith(upload());
    const a = userAudioTracks(song)[0]!;
    expect(isUserAudioFresh(song, a)).toBe(true);
    expect(isUserAudioFresh({ ...song, bpm: 101 }, a)).toBe(false);
  });

  it('every group plays as a type the mix routes to that group', () => {
    const cfgPath = fileURLToPath(new URL('../../../apps/native-engine/config/mix-config.json', import.meta.url));
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as { typeToFxGroup: Record<string, string> };
    for (const g of USER_AUDIO_GROUPS) expect(cfg.typeToFxGroup[USER_AUDIO_GROUP_TYPES[g]], g).toBe(g);
    expect(USER_AUDIO_GROUP_TYPES.vocals).toBe('vocalsLaSinger');
  });

  it('isTakeFresh callers skip track scope (it throws for one)', () => {
    const song = songWith(upload());
    expect(() => isTakeFresh(song, song.aiArtifacts[0]!)).toThrow(/not attached to a segment/u);
  });

  it('trackOrder round-trips', () => {
    const song = parseSong({ ...base, trackOrder: ['Bass', 'Guitar take'] });
    expect(song.trackOrder).toEqual(['Bass', 'Guitar take']);
  });
});
