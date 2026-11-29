import { userAudioTracks } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import {
  addUserAudioTrack,
  applyAceLayer,
  deleteUserAudioTrack,
  moveUserAudio,
  orchestrate,
  setTrackOrder,
  setUserAudioNotes,
  type AceLayerResult,
} from '../src/index.js';
import { vocalTakeFingerprint } from '@casperaki/song-schema';

const SONG = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'user-audio' });
const SHA = 'c'.repeat(64);
const add = (over: Partial<Parameters<typeof addUserAudioTrack>[1]> = {}) =>
  addUserAudioTrack(SONG, { track: 'Guitar take', group: 'electricGuitars', startSec: 2, sha256: SHA, durationSeconds: 30, lufs: -24, ...over });

describe('uploaded tracks: song edits', () => {
  it('addUserAudioTrack adds a fresh track-scoped artifact', () => {
    const [a, ...rest] = userAudioTracks(add());
    expect(rest).toEqual([]);
    expect(a).toMatchObject({
      id: `user-audio:Guitar take:${SHA.slice(0, 8)}`,
      kind: 'user-audio',
      output: { uri: `vocal-take:${SHA}.ogg`, sha256: SHA, durationSeconds: 30, lufs: -24 },
      attachedTo: { scope: 'track', instrument: 'Guitar take', group: 'electricGuitars', startSec: 2, bpm: 120 },
    });
  });

  it('addUserAudioTrack refuses a taken name', () => {
    const vocal = SONG.instrumentDefinitions.find((d) => d.name === 'Vocal')?.name ?? SONG.instrumentDefinitions[0]!.name;
    expect(() => add({ track: vocal })).toThrow(/already exists/u);
    const ace: AceLayerResult = {
      track: 'AI Guitar',
      instrument: 'guitar',
      caption: 'guitar',
      seed: 1,
      takes: [{ segment: SONG.songStructure[0]!.name, sha256: 'd'.repeat(64) as never, durationSeconds: 8, fingerprint: vocalTakeFingerprint(SONG, SONG.songStructure[0]!.name, 'AI Guitar') as never }],
    };
    expect(() => addUserAudioTrack(applyAceLayer(SONG, ace), { track: 'AI Guitar', group: 'acousticGuitars', startSec: 0, sha256: SHA, durationSeconds: 3, lufs: -24 })).toThrow(/already exists/u);
    expect(() => addUserAudioTrack(add(), { track: 'Guitar take', group: 'bass', startSec: 0, sha256: SHA, durationSeconds: 3, lufs: -24 })).toThrow(/already exists/u);
    expect(() => add({ track: 'Rap' })).toThrow(/already exists/u);
  });

  it('addUserAudioTrack places it after the clicked track', () => {
    const song = add({ after: 'Bass', order: ['Drums', 'Bass', 'Keys'] });
    expect(song.trackOrder).toEqual(['Drums', 'Bass', 'Guitar take', 'Keys']);
    expect(() => add({ after: 'Pad', order: ['Drums', 'Bass'] })).toThrow(/Pad/u);
    expect(add().trackOrder).toBeUndefined();
  });

  it('moveUserAudio keeps everything but startSec', () => {
    const song = add();
    const moved = moveUserAudio(song, 'Guitar take', -0.75);
    const [a] = userAudioTracks(moved);
    expect(a!.attachedTo.startSec).toBe(-0.75);
    expect({ ...a, attachedTo: { ...a!.attachedTo, startSec: 2 } }).toEqual(userAudioTracks(song)[0]);
    expect(() => moveUserAudio(song, 'Nope', 0)).toThrow(/no uploaded track "Nope"/u);
  });

  it('deleteUserAudioTrack removes artifact and order entry', () => {
    const song = deleteUserAudioTrack(add({ after: 'Bass', order: ['Bass'] }), 'Guitar take');
    expect(userAudioTracks(song)).toEqual([]);
    expect(song.trackOrder).toEqual(['Bass']);
  });

  it('setTrackOrder writes the order', () => {
    expect(setTrackOrder(SONG, ['Keys', 'Drums']).trackOrder).toEqual(['Keys', 'Drums']);
  });

  it('setUserAudioNotes refuses a non-vocals track and stores a vocal transcription', () => {
    const notes = [{ onsetSec: 0.2, offsetSec: 0.7, midi: 64 }];
    expect(() => setUserAudioNotes(add(), 'Guitar take', notes)).toThrow(/Vocals group/u);
    const vocal = setUserAudioNotes(add({ track: 'Vocal 2', group: 'vocals' }), 'Vocal 2', notes);
    expect(userAudioTracks(vocal)[0]!.transcription).toEqual(notes);
  });
});
