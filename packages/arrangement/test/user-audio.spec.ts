import { choppedSections, parseSong, sectionChopsOf, userAudioTracks } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import {
  addSectionChops,
  setChopsWithSinging,
  addUserAudioTrack,
  applyAceLayer,
  editTrack,
  deleteUserAudioTrack,
  moveUserAudio,
  orchestrate,
  setTrackOrder,
  setUserAudioNotes,
  setUserAudioTake,
  trimUserAudio,
  setUserAudioFades,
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

  it('refuses names the engine or the mixer would merge into another track', () => {
    for (const name of ['Guitar(1)', 'Keys wet', 'Drums-kicks', 'Loop-rest']) expect(() => add({ track: name }), name).toThrow(/cannot be used/u);
  });

  it('a track added later does not take an upload name', () => {
    // the name Add track would give a new track of a family whose next name is free
    const seg = [SONG.songStructure[0]!.name];
    const taken = new Set([...SONG.instrumentDefinitions.map((d) => d.name), 'Rap']);
    const family = (['keys', 'pad', 'synths', 'guitar'] as const).find((f) => !taken.has(editTrack(SONG, { kind: 'addTrack', family: f, segments: seg }).track))!;
    const next = editTrack(SONG, { kind: 'addTrack', family, segments: seg }).track;
    const withUpload = addUserAudioTrack(SONG, { track: next, group: 'keys', startSec: 0, sha256: SHA, durationSeconds: 3, lufs: -24 });
    expect(editTrack(withUpload, { kind: 'addTrack', family, segments: seg }).track).not.toBe(next);
  });

  it('moveUserAudio refuses a start that puts the whole clip before the song', () => {
    expect(() => moveUserAudio(add(), 'Guitar take', -30)).toThrow(/before the song/u);
    expect(userAudioTracks(moveUserAudio(add(), 'Guitar take', -29.5))[0]!.attachedTo.startSec).toBe(-29.5);
  });

  it('setUserAudioTake swaps the audio and keeps the start, the group and the notes', () => {
    const notes = [{ onsetSec: 0.2, offsetSec: 0.7, midi: 64 }];
    const song = moveUserAudio(setUserAudioNotes(add({ track: 'Vocal 2', group: 'vocals' }), 'Vocal 2', notes), 'Vocal 2', 1.5);
    const sha2 = '9'.repeat(64);
    const [a] = userAudioTracks(setUserAudioTake(song, 'Vocal 2', { sha256: sha2, durationSeconds: 30, lufs: -16.8 }));
    expect(a!.output).toEqual({ uri: `vocal-take:${sha2}.ogg`, sha256: sha2, durationSeconds: 30, lufs: -16.8 });
    expect(a!.attachedTo).toMatchObject({ startSec: 1.5, group: 'vocals', instrument: 'Vocal 2' });
    expect(a!.transcription).toEqual(notes);
    expect(a!.id).toBe(`user-audio:Vocal 2:${sha2.slice(0, 8)}`);
  });

  it('trimUserAudio keeps a window of the file (start, how far in, how long), and refuses one outside it', () => {
    const song = trimUserAudio(add(), 'Guitar take', { startSec: 2.5, offsetSec: 0.5, lengthSec: 20 });
    expect(userAudioTracks(song)[0]!.attachedTo).toMatchObject({ startSec: 2.5, offsetSec: 0.5, lengthSec: 20 });
    expect(() => trimUserAudio(add(), 'Guitar take', { startSec: 0, offsetSec: 25, lengthSec: 10 })).toThrow(/past the end/u);
    expect(() => trimUserAudio(add(), 'Guitar take', { startSec: 0, offsetSec: -1, lengthSec: 10 })).toThrow(/offset/u);
    expect(() => trimUserAudio(add(), 'Guitar take', { startSec: 0, offsetSec: 0, lengthSec: 0 })).toThrow(/length/u);
  });

  it('setUserAudioFades sets the fades within the clip, and keeps them inside a later trim', () => {
    const song = setUserAudioFades(add(), 'Guitar take', { fadeInSec: 2, fadeOutSec: 3 });
    expect(userAudioTracks(song)[0]!.attachedTo).toMatchObject({ fadeInSec: 2, fadeOutSec: 3 });
    expect(() => setUserAudioFades(add(), 'Guitar take', { fadeInSec: 20, fadeOutSec: 20 })).toThrow(/longer than the clip/u);
    const shorter = trimUserAudio(song, 'Guitar take', { startSec: 2, offsetSec: 0, lengthSec: 4 });
    const at = userAudioTracks(shorter)[0]!.attachedTo;
    expect(at.fadeInSec! + at.fadeOutSec!).toBeLessThanOrEqual(4);
  });
});

// Owner 2026-12-13: right-click a sung section, Turn into vocal chops; Sing it again deletes the chops track.
describe('a section turned into vocal chops', () => {
  const seg = SONG.songStructure.find((s) => s.name.startsWith('chorus'))!.name;
  const chops = { section: seg, sha256: SHA, durationSeconds: 16, lufs: -20, startSec: 30 };

  it('puts the chops on their own vocals track, marked as replacing the section, which is then chopped', () => {
    const song = addSectionChops(SONG, chops);
    const [a] = userAudioTracks(song);
    expect(a!.attachedTo).toMatchObject({ instrument: `Chops ${seg}`, group: 'vocals', startSec: 30, chopsOf: seg });
    expect([...choppedSections(song)]).toEqual([seg]);
  });

  it('undone by deleting the track (a muted chops artifact silences nothing); refused twice or for an unknown section', () => {
    const song = addSectionChops(SONG, chops);
    expect(choppedSections(deleteUserAudioTrack(song, `Chops ${seg}`)).size).toBe(0);
    expect(choppedSections({ ...song, aiArtifacts: song.aiArtifacts.map((a) => ({ ...a, muted: true })) }).size).toBe(0);
    expect(() => addSectionChops(song, chops)).toThrow(/already turned into vocal chops/u);
    expect(() => addSectionChops(SONG, { ...chops, section: 'nowhere' })).toThrow(/no section nowhere/u);
  });

  it('keeps how the chops were made, for Edit vocal chops (owner 2026-12-13: "I don\'t want to start over")', () => {
    const options = { pick: [0, 2], variation: 3, stutter: false, blips: 'every', lowpassHz: 2000, delay: '3/16', gapsOnly: true } as const;
    const song = addSectionChops(SONG, { ...chops, withSinging: true, options: { ...options, pick: [...options.pick] } });
    expect(sectionChopsOf(song, seg)?.options).toEqual(options);
    expect(parseSong(song)).toBeDefined();
  });

  it('keeps the list of single chops, for the track to draw and edit one by one (owner 2026-12-13)', () => {
    const list = [{ key: `${seg}:0:0`, atSec: 0, lengthSec: 0.3, word: 'home' }, { key: `${seg}:0:1`, atSec: 0.5, lengthSec: 0.3, word: 'night' }];
    const song = addSectionChops(SONG, { ...chops, chopList: list });
    expect(userAudioTracks(song)[0]!.attachedTo.chopList).toEqual(list);
    expect(sectionChopsOf(song, seg)?.chops).toEqual(list);
    expect(parseSong(song)).toBeDefined();
  });

  it('chops under the singing (Add vocal chops) silence nothing; the switch moves them between the two', () => {
    const under = addSectionChops(SONG, { ...chops, withSinging: true });
    expect(choppedSections(under).size).toBe(0);
    expect(sectionChopsOf(under, seg)).toEqual({ track: `Chops ${seg}`, withSinging: true, options: undefined });
    const only = setChopsWithSinging(under, seg, false);
    expect([...choppedSections(only)]).toEqual([seg]);
    expect(userAudioTracks(only)[0]!.attachedTo.chopsWithSinging).toBeUndefined();
    expect(choppedSections(setChopsWithSinging(only, seg, true)).size).toBe(0);
    expect(() => setChopsWithSinging(SONG, seg, true)).toThrow(/has no vocal chops/u);
  });
});

