// Sequencer track editing routes: options and edits over a generated song.

import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { addPartNote, applyLyricsFirst, copyPart, copyPartSummary, setRoll, applySungVocals, freshGenerateParams, generatorParams, movePartNote, orchestrate, partNotesOf, sungSections, vocalFxRejectedOf } from '@casperaki/arrangement';
import { octaveAdjustmentFor } from '@casperaki/engine-adapter';
import { ADLIBS_TRACK, adlibsOf, laneSungNotes, noteLevelsOfSong, userAudioTracks, vocalFxOf, parseSong, withLineParts, type Song } from '@casperaki/song-schema';

import { createApp } from '../src/bootstrap.js';
import { sectionChords } from '../src/hum/sectionChords.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore, type SongsStore } from '../src/store.js';

interface Harness { url: string; stop: () => Promise<void> }

async function boot(): Promise<Harness> {
  const store: SongsStore = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })),
  };
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const song = (): Song => orchestrate({ genre: 'edm', key: 'Am', bpm: 126, seed: 'tracks-route-1' });

interface Options {
  tracks: Record<string, { family: string | null; soundId: string | null; editable: boolean }>;
  families: { family: string; label: string; sounds: { id: string; name: string }[] }[];
}

describe('track editing routes', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });

  it('the addSectionChops op keeps the list of single chops the brain made them with', async () => {
    const base = song();
    const section = base.songStructure[1]!.name;
    const chopList = [{ key: `${section}:0:0`, atSec: 0, lengthSec: 0.3, word: 'home' }];
    const r = await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'addSectionChops', section, sha256: 'a'.repeat(64), durationSeconds: 8, lufs: -14, startSec: 10, chopList } });
    expect(r.status).toBe(200);
    expect(userAudioTracks(((await r.json()) as { song: Song }).song)[0]!.attachedTo.chopList).toEqual(chopList);
  });

  it('the setAdlibs op writes the lane and answers the empty choruses; removeAdlibs removes it', async () => {
    const base = applyLyricsFirst(orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' }), {
      verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
      preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
      chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
      bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
    });
    const choruses = sungSections(base).map((x) => x.name).filter((n) => n.startsWith('chorus'));
    const settings = { lines: ['oh yeah', 'hey'], sections: choruses, singerId: 'yue2_female_dry2', take: 1 };
    // the ad-libs' range is measured on the singer's voice: a brain set up to sing
    await h.stop();
    const store: SongsStore = openSongsStore({ path: ':memory:' });
    const app = createApp(loadConfig({ VOCALS_SERVICE_URL: 'http://127.0.0.1:9', BRAIN_TASK_FILES_DIR: '/tmp/claude-1000/adlibs-files', BRAIN_VOCAL_TAKES_DIR: '/tmp/claude-1000/adlibs-takes' } as NodeJS.ProcessEnv), { store });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    h = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => new Promise<void>((resolve) => server.close(() => { store.close(); resolve(); })) };
    const unknown = await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'setAdlibs', settings: { ...settings, singerId: 'nobody' } } });
    expect(unknown.status).toBe(400);
    const set = await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'setAdlibs', settings } });
    expect(set.status).toBe(200);
    const a = (await set.json()) as { song: Song; track: string; empty: string[] };
    expect(a.track).toBe(ADLIBS_TRACK);
    expect(a.empty).toEqual([]);
    expect(adlibsOf(a.song)).toEqual(settings);
    expect(laneSungNotes(a.song, choruses[0]!, ADLIBS_TRACK).length).toBeGreaterThan(0);
    const bad = await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'setAdlibs', settings: { ...settings, lines: ['oh zorblax'] } } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { message: string }).message).toMatch(/zorblax/u);
    const take = { segment: choruses[0]!, track: ADLIBS_TRACK, kind: 'soulx-vocal', sha256: 'e'.repeat(64), durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1 };
    const put = await post(`${h.url}/api/tracks/edit`, { song: a.song, op: { kind: 'applyAdlibTakes', result: { melody: {}, takes: [take] } } });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { song: Song }).song.aiArtifacts.filter((x) => x.attachedTo.scope === 'segment' && x.attachedTo.instrument === ADLIBS_TRACK)).toHaveLength(1);
    // deleting the Ad-libs track in one section: the others keep theirs
    const some = await post(`${h.url}/api/tracks/edit`, { song: a.song, op: { kind: 'removeAdlibs', sections: [choruses[0]!] } });
    expect(some.status).toBe(200);
    expect(adlibsOf(((await some.json()) as { song: Song }).song)!.sections).toEqual(choruses.slice(1));
    const removed = await post(`${h.url}/api/tracks/edit`, { song: a.song, op: { kind: 'removeAdlibs' } });
    expect(removed.status).toBe(200);
    const r = (await removed.json()) as { song: Song };
    expect(adlibsOf(r.song)).toBeUndefined();
    expect(r.song.instrumentDefinitions.some((d) => d.name === ADLIBS_TRACK)).toBe(false);
  });

  it('POST /api/tracks/edit applyVocalFx then setVocalFxOn: patches stored, ticked by id', async () => {
    const base = song();
    const section = sungSections(base)[0]!.name;
    const takeSha = 'a'.repeat(64);
    const sung = applySungVocals(base, { melody: {}, takes: [{ segment: section, track: 'Vocal', kind: 'soulx-vocal', sha256: takeSha, durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1 }] });
    const result = {
      patches: [{ segment: section, sha256: 'c'.repeat(64), durationSeconds: 1.5, takeSha256: takeSha, on: false, fx: { effect: 'hardTune', mode: 'replace', startSec: 1, endSec: 2, words: 'la', reason: 'because' } }],
      dropped: [],
    };
    const applied = await post(`${h.url}/api/tracks/edit`, { song: sung, op: { kind: 'applyVocalFx', result } });
    expect(applied.status).toBe(200);
    const a = (await applied.json()) as { song: Song; track: string };
    expect(a.track).toBe('Vocal');
    const [fx] = vocalFxOf(a.song);
    expect(fx!.muted).toBe(true);
    const ticked = await post(`${h.url}/api/tracks/edit`, { song: a.song, op: { kind: 'setVocalFxOn', onIds: [fx!.id] } });
    expect(ticked.status).toBe(200);
    expect(vocalFxOf(((await ticked.json()) as { song: Song }).song)[0]!.muted).toBeUndefined();
  });

  it('POST /api/tracks/edit approveVocalFx and unapproveVocalFx: approved (and unmuted), then a suggestion again', async () => {
    const base = song();
    const section = sungSections(base)[0]!.name;
    const takeSha = 'a'.repeat(64);
    const sung = applySungVocals(base, { melody: {}, takes: [{ segment: section, track: 'Vocal', kind: 'soulx-vocal', sha256: takeSha, durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1 }] });
    const result = {
      patches: [{ segment: section, sha256: 'c'.repeat(64), durationSeconds: 1.5, takeSha256: takeSha, on: false, fx: { effect: 'telephone', mode: 'replace', startSec: 1, endSec: 2, words: 'la', reason: 'because' } }],
      dropped: [],
      kept: [],
    };
    const applied = (await (await post(`${h.url}/api/tracks/edit`, { song: sung, op: { kind: 'applyVocalFx', result } })).json()) as { song: Song };
    const [fx] = vocalFxOf(applied.song);
    expect(fx!.muted).toBe(true);
    const approved = await post(`${h.url}/api/tracks/edit`, { song: applied.song, op: { kind: 'approveVocalFx', id: fx!.id } });
    expect(approved.status).toBe(200);
    const body = (await approved.json()) as { song: Song; track: string };
    expect(body.track).toBe('Vocal');
    expect([vocalFxOf(body.song)[0]!.vocalFx!.approved, vocalFxOf(body.song)[0]!.muted]).toEqual([true, undefined]);
    // an approved effect cannot be ticked off
    const off = await post(`${h.url}/api/tracks/edit`, { song: body.song, op: { kind: 'setVocalFxOn', onIds: [] } });
    expect(off.status).toBeGreaterThanOrEqual(400);
    const pending = await post(`${h.url}/api/tracks/edit`, { song: body.song, op: { kind: 'unapproveVocalFx', id: fx!.id } });
    expect(pending.status).toBe(200);
    expect(vocalFxOf(((await pending.json()) as { song: Song }).song)[0]!.vocalFx!.approved).toBeUndefined();
    const unknown = await post(`${h.url}/api/tracks/edit`, { song: applied.song, op: { kind: 'approveVocalFx', id: 'vocal-fx:nope' } });
    expect(unknown.status).toBeGreaterThanOrEqual(400);
  });

  it('POST /api/tracks/edit rejectVocalFx: the effect is removed and its section, effect and words recorded', async () => {
    const base = song();
    const section = sungSections(base)[0]!.name;
    const takeSha = 'a'.repeat(64);
    const sung = applySungVocals(base, { melody: {}, takes: [{ segment: section, track: 'Vocal', kind: 'soulx-vocal', sha256: takeSha, durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1 }] });
    const result = {
      patches: [{ segment: section, sha256: 'c'.repeat(64), durationSeconds: 1.5, takeSha256: takeSha, on: true, fx: { effect: 'hardTune', mode: 'replace', startSec: 1, endSec: 2, words: 'la', reason: 'because' } }],
      dropped: [],
      kept: [],
    };
    const applied = (await (await post(`${h.url}/api/tracks/edit`, { song: sung, op: { kind: 'applyVocalFx', result } })).json()) as { song: Song };
    const [fx] = vocalFxOf(applied.song);
    const rejected = await post(`${h.url}/api/tracks/edit`, { song: applied.song, op: { kind: 'rejectVocalFx', id: fx!.id } });
    expect(rejected.status).toBe(200);
    const body = (await rejected.json()) as { song: Song; track: string };
    expect(body.track).toBe('Vocal');
    expect(vocalFxOf(body.song)).toEqual([]);
    expect(vocalFxRejectedOf(generatorParams(body.song).params)).toEqual([{ segment: section, effect: 'hardTune', words: 'la' }]);
    const unknown = await post(`${h.url}/api/tracks/edit`, { song: applied.song, op: { kind: 'rejectVocalFx', id: 'vocal-fx:nope' } });
    expect(unknown.status).toBeGreaterThanOrEqual(400);
  });

  it('POST /api/tracks/edit moveUserAudio: an uploaded track added, then moved left past the song start', async () => {
    const sha = 'e'.repeat(64);
    const added = await post(`${h.url}/api/tracks/edit`, {
      song: song(),
      op: { kind: 'addUserAudio', track: 'Guitar take', group: 'electricGuitars', startSec: 1, sha256: sha, durationSeconds: 20, lufs: -24 },
    });
    expect(added.status).toBe(200);
    const withTrack = ((await added.json()) as { song: Song }).song;
    const moved = await post(`${h.url}/api/tracks/edit`, { song: withTrack, op: { kind: 'moveUserAudio', track: 'Guitar take', startSec: -0.5 } });
    expect(moved.status).toBe(200);
    const body = (await moved.json()) as { song: Song; track: string };
    expect(body.track).toBe('Guitar take');
    expect(body.song.aiArtifacts.find((a) => a.kind === 'user-audio')!.attachedTo).toMatchObject({ scope: 'track', startSec: -0.5 });
    const taken = await post(`${h.url}/api/tracks/edit`, {
      song: withTrack,
      op: { kind: 'addUserAudio', track: 'Guitar take', group: 'bass', startSec: 0, sha256: sha, durationSeconds: 20, lufs: -24 },
    });
    expect(taken.status).toBe(500);
    expect(((await taken.json()) as { message: string }).message).toMatch(/already exists/u);
  });

  it('applies lyrics written first and bends a new rhythm to them', async () => {
    const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
    const lyrics = {
      verse: ['Saw your phone light up again', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
      preChorus: ['Now I am walking fast', 'Hoping this will last', 'Do not wait for me', 'I am already past'],
      chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'],
      bridge: ['Turn the corner lose the map', 'I do not want it back', 'Maybe it is nothing', 'But I like it like that'],
    };
    const applied = await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'applyLyricsFirst', lyrics } });
    expect(applied.status).toBe(200);
    const written = ((await applied.json()) as { song: Song }).song;
    expect(JSON.stringify(written)).toBe(JSON.stringify(applyLyricsFirst(base, lyrics)));
    const res = await post(`${h.url}/api/tracks/edit`, { song: written, op: { kind: 'newRhythm', section: 'chorus2' } });
    expect(res.status).toBe(200);
    const again = ((await res.json()) as { song: Song }).song;
    const chorus = (s: Song) => sungSections(s).find((x) => x.name === 'chorus1')!;
    expect(chorus(again).words).toEqual(chorus(written).words);
    expect(JSON.stringify(again.arrangement.chorus1!.overrides.Vocal)).not.toBe(JSON.stringify(written.arrangement.chorus1!.overrides.Vocal));
    const refused = await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'newRhythm', section: 'chorus1' } });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe('no_lyrics');
  });

  // Owner 2026-11-28: Write melody asks which sections (it had overwritten the whole melody).
  it('writes a new melody for the chosen section types only', async () => {
    const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
    const shown = ((await (await post(`${h.url}/api/tracks/edit`, { song: base, op: { kind: 'writeMelody' } })).json()) as { song: Song }).song;
    const res = await post(`${h.url}/api/tracks/edit`, { song: shown, op: { kind: 'writeMelody', types: ['chorus'] } });
    expect(res.status).toBe(200);
    const again = ((await res.json()) as { song: Song }).song;
    const lead = (x: Song, name: string) => JSON.stringify(x.arrangement[name]!.overrides.Vocal);
    expect(lead(again, 'chorus1')).not.toBe(lead(shown, 'chorus1'));
    expect(lead(again, 'verse1')).toBe(lead(shown, 'verse1'));
    expect((await post(`${h.url}/api/tracks/edit`, { song: shown, op: { kind: 'writeMelody', types: [] } })).status).toBe(400);
  });

  it('lists each track and the sounds per family', async () => {
    const res = await post(`${h.url}/api/tracks/options`, { song: song() });
    expect(res.status).toBe(200);
    const o = (await res.json()) as Options;
    expect(o.tracks.Drums).toMatchObject({ family: 'drums', editable: true });
    expect(o.tracks.Vocal).toMatchObject({ family: null, soundId: null, editable: false });
    const bass = o.families.find((f) => f.family === 'bass')!;
    expect(bass.label).toBe('Bass');
    expect(bass.sounds.length).toBeGreaterThan(1);
    expect(bass.sounds.map((s) => s.id)).toContain(o.tracks.Bass!.soundId);
  });

  it("gives each track its sound's playable range, when the library has one (owner 2026-12-13)", async () => {
    const s0 = song();
    const bassId = (((await (await post(`${h.url}/api/tracks/options`, { song: s0 })).json()) as Options).tracks.Bass!.soundId)!;
    const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }), soundRange: (id) => (id === bassId ? { low: 36, high: 54 } : undefined) });
    const server = app.listen(0);
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const o = (await (await post(`${url}/api/tracks/options`, { song: s0 })).json()) as { tracks: Record<string, { range?: unknown }> };
      expect(o.tracks.Bass!.range).toEqual({ low: 36, high: 54 });
      expect(o.tracks.Drums!.range).toBeUndefined();
    } finally {
      server.close();
    }
  });

  it('changes a sound, makes a new pattern and adds a track', async () => {
    const s0 = song();
    const o = (await (await post(`${h.url}/api/tracks/options`, { song: s0 })).json()) as Options;
    const other = o.families.find((f) => f.family === 'bass')!.sounds.find((x) => x.id !== o.tracks.Bass!.soundId)!;
    const a = (await (await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'changeSound', track: 'Bass', soundId: other.id } })).json()) as { song: Song; track: string };
    expect(a.track).toBe('Bass');
    expect(a.song.instrumentDefinitions.find((d) => d.name === 'Bass')!.id).toBe(other.id);

    const b = await post(`${h.url}/api/tracks/edit`, { song: a.song, op: { kind: 'newPattern', track: 'Drums' } });
    expect(b.status).toBe(200);

    const chorus = s0.songStructure.filter((x) => x.name.startsWith('chorus')).map((x) => x.name);
    const c = (await (await post(`${h.url}/api/tracks/edit`, { song: ((await b.json()) as { song: Song }).song, op: { kind: 'addTrack', family: 'keys', segments: chorus } })).json()) as { song: Song; track: string };
    expect(c.track).toMatch(/^Keys( \d+)?$/u);
    for (const seg of s0.songStructure) expect(c.song.arrangement[seg.name]!.instruments[c.track]).toBe(chorus.includes(seg.name));
  });

  it('addPartNote, movePartNote and deletePartNotes edit a melodic track note by note (Plan 2 Task 2)', async () => {
    const s0 = song();
    const section = s0.songStructure.find((x) => s0.arrangement[x.name]!.instruments.Bass === true)!.name;
    const edit = async (s: Song, op: unknown) => {
      const res = await post(`${h.url}/api/tracks/edit`, { song: s, op });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { song: Song; track: string };
      expect(body.track).toBe('Bass');
      return body.song;
    };
    const added = await edit(s0, { kind: 'addPartNote', track: 'Bass', section, start: 1.5, duration: 0.5, midi: 41 });
    expect(added).toEqual(addPartNote(withLineParts(s0), { track: 'Bass', section, start: 1.5, duration: 0.5, midi: 41 }));
    const to = { start: 2.5, duration: 1, midi: 43 };
    const moved = await edit(added, { kind: 'movePartNote', track: 'Bass', section, start: 1.5, midi: 41, to });
    expect(moved).toEqual(movePartNote(withLineParts(added), { track: 'Bass', section, start: 1.5, midi: 41, to }));
    const deleted = await edit(moved, { kind: 'deletePartNotes', track: 'Bass', section, starts: [2.5], midis: [43] });
    expect(partNotesOf(deleted, 'Bass', section)).toEqual(partNotesOf(s0, 'Bass', section));
    const refused = await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'addPartNote', track: 'Drums', section, start: 0, duration: 1, midi: 36 } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toBe('Drums take drum hits, not notes.');
    // review round 1: a part walked along the chord (no exact notes) is refused with why (400), not a server error
    const payload = s0.arrangement[section]!;
    const walked = {
      ...s0,
      arrangement: {
        ...s0.arrangement,
        [section]: { ...payload, overrides: { ...payload.overrides, Bass: { bars: [{ notes: { '0.0': [{ type: 'noteRelative', chord: 'C', octave: 4, direction: 'up', note: 2, offset: 1, duration: 1 }] } }] } } },
      },
    };
    const walkRefused = await post(`${h.url}/api/tracks/edit`, { song: walked, op: { kind: 'addPartNote', track: 'Bass', section, start: 2, duration: 1, midi: 40 } });
    expect(walkRefused.status).toBe(400);
    expect(((await walkRefused.json()) as { message: string }).message).toMatch(/walked along the chord/u);
  });

  it('copyPart copies a track\'s part into other sections and says how many bars (Plan 2 Task 3)', async () => {
    const s0 = song();
    const [from, ...rest] = s0.songStructure.filter((x) => s0.arrangement[x.name]!.instruments.Bass === true).map((x) => x.name) as [string, ...string[]];
    const to = [rest[0]!];
    const res = await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'copyPart', track: 'Bass', from, to } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { song: Song; track: string; summary: string };
    expect(body.track).toBe('Bass');
    expect(body.song).toEqual(copyPart(withLineParts(s0), { track: 'Bass', from, to }));
    expect(body.summary).toBe(copyPartSummary(withLineParts(s0), { track: 'Bass', from, to }));
    expect(body.summary).toMatch(/^Copied the .*bars of Bass in /u);
    const refused = await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'copyPart', track: 'Bass', from, to: [from] } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toMatch(/onto itself/u);
  });

  it("gives each melodic track its sound's octave shift, which the piano roll shows its notes by (Plan 2 Task 2)", async () => {
    const o = (await (await post(`${h.url}/api/tracks/options`, { song: song() })).json()) as { tracks: Record<string, { soundId: string | null; octaveShift?: number }> };
    expect(o.tracks.Bass!.octaveShift).toBe(octaveAdjustmentFor(o.tracks.Bass!.soundId));
    expect(o.tracks.Drums!.octaveShift).toBeUndefined();
    expect(o.tracks.Vocal!.octaveShift).toBeUndefined();
  });

  it('fails loudly on bad requests', async () => {
    const s0 = song();
    const o = (await (await post(`${h.url}/api/tracks/options`, { song: s0 })).json()) as Options;
    const keys = o.families.find((f) => f.family === 'keys')!.sounds[0]!;
    const wrongFamily = await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'changeSound', track: 'Bass', soundId: keys.id } });
    expect(wrongFamily.status).toBe(400);
    expect(((await wrongFamily.json()) as { error: string }).error).toBe('sound_not_in_family');
    expect((await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'newPattern', track: 'Nope' } })).status).toBe(400);
    expect((await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'newPattern', track: 'Vocal' } })).status).toBe(400);
    expect((await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'addTrack', family: 'keys', segments: ['nope'] } })).status).toBe(400);
    expect((await post(`${h.url}/api/tracks/edit`, { song: s0, op: { kind: 'explode' } })).status).toBe(400);
    expect((await post(`${h.url}/api/tracks/edit`, { song: { bogus: true }, op: { kind: 'newPattern', track: 'Drums' } })).status).toBe(400);
    const { generator: _g, ...bare } = s0;
    expect((await post(`${h.url}/api/tracks/edit`, { song: bare, op: { kind: 'newPattern', track: 'Drums' } })).status).toBe(409);
  });

  it('lists the drum kit and replaces one drum', async () => {
    const s = song();
    const kitRes = await post(`${h.url}/api/tracks/drum-kit`, { song: s });
    expect(kitRes.status).toBe(200);
    const { kit } = (await kitRes.json()) as { kit: { role: string; label: string; family: string; soundId: string; name: string; overridden: boolean }[] };
    expect(kit).toHaveLength(17);
    const snare = kit.find((k) => k.role === 'snareDrum1')!;
    expect(snare).toMatchObject({ label: 'Snare 1', family: 'snareDrums', overridden: false });
    expect(JSON.stringify(kit)).not.toMatch(/library|preset|matchedPath|\.mp3/);
    // Another snare from the Sounds catalog.
    const list = (await (await fetch(`${h.url}/api/sounds?family=snareDrums&limit=5`)).json()) as { items: { id: string; drumRoles: string[] }[] };
    const other = list.items.find((i) => i.id !== snare.soundId)!;
    expect(other.drumRoles).toEqual(['snareDrum1', 'snareDrum2']);
    const edit = await post(`${h.url}/api/tracks/edit`, { song: s, op: { kind: 'setDrumSound', role: 'snareDrum1', soundId: other.id } });
    expect(edit.status).toBe(200);
    const { song: edited, track } = (await edit.json()) as { song: Song; track: string };
    expect(track).toBe('Drums');
    const kit2 = ((await (await post(`${h.url}/api/tracks/drum-kit`, { song: edited })).json()) as { kit: typeof kit }).kit;
    expect(kit2.find((k) => k.role === 'snareDrum1')).toMatchObject({ soundId: other.id, overridden: true });
    // A kick is not a snare.
    const kick = kit.find((k) => k.role === 'bassDrum1')!.soundId;
    const bad = await post(`${h.url}/api/tracks/edit`, { song: s, op: { kind: 'setDrumSound', role: 'snareDrum1', soundId: kick } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe('sound_not_in_family');
  });

  it('lists the kits to choose and swaps the whole kit', async () => {
    const s = song();
    type Kits = { kits: { kit: string; label: string; current: boolean }[] };
    const { kits } = (await (await post(`${h.url}/api/tracks/drum-kit`, { song: s })).json()) as Kits;
    expect(kits[0]).toMatchObject({ kit: s.genre, current: true });
    const other = kits.find((k) => !k.current)!;
    expect(other.label.length).toBeGreaterThan(0);
    const edit = await post(`${h.url}/api/tracks/edit`, { song: s, op: { kind: 'setDrumKit', kit: other.kit } });
    expect(edit.status).toBe(200);
    const { song: edited } = (await edit.json()) as { song: Song };
    const after = (await (await post(`${h.url}/api/tracks/drum-kit`, { song: edited })).json()) as Kits;
    expect(after.kits.filter((k) => k.current).map((k) => k.kit)).toEqual([other.kit]);
  });

});

describe('the lead played in from a MIDI keyboard, and chords for it (spec 2026-12-11-midi-keyboard-note-entry)', () => {
  let h: Harness;
  beforeEach(async () => { h = await boot(); });
  afterEach(async () => { await h.stop(); });
  const cMajor = (): Song => orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
  const NOTES = [
    { start: 0, duration: 1, midi: 64 },
    { start: 1, duration: 1, midi: 65 },
    { start: 2, duration: 2, midi: 67 },
    { start: 4, duration: 2, midi: 69 },
  ];
  /** The lead's notes in a section: [beats from the section start, pitch], in time order. */
  const leadOf = (s: Song, section: string) =>
    s.arrangement[section]!.overrides['Vocal']!.bars!.flatMap((b, bi) =>
      Object.entries(b.notes ?? {}).flatMap(([beat, evs]) => (evs ?? []).filter((e) => e.type === 'vocalNote').map((e) => [bi * 4 + Number.parseFloat(beat), (e as { note: number }).note])),
    ).sort((a, b) => a[0]! - b[0]!);

  it('setLeadMelody edits the lead', async () => {
    const res = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { song: Song; track: string };
    expect(body.track).toBe('Vocal');
    expect(leadOf(body.song, 'chorus1')).toEqual(NOTES.map((n) => [n.start, n.midi]));
    // The shown section must be one of those edited.
    const bad = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus2', sections: ['chorus1'], notes: NOTES } });
    expect(bad.status).toBe(400);
  });

  it('setLeadPitch moves one lead note up or down and nothing else (owner 2026-12-11)', async () => {
    const played = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    const song = ((await played.json()) as { song: Song }).song;
    const res = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setLeadPitch', section: 'chorus1', start: NOTES[1]!.start, midi: NOTES[1]!.midi + 1 } });
    expect(res.status).toBe(200);
    expect(leadOf(((await res.json()) as { song: Song }).song, 'chorus1')).toEqual(NOTES.map((n, i) => [n.start, n.midi + (i === 1 ? 1 : 0)]));
    const none = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setLeadPitch', section: 'chorus1', start: 0.123, midi: 60 } });
    expect(none.status).toBe(400);
  });

  it('setNoteLevel makes a lead note quieter and nothing else (owner 2026-12-13)', async () => {
    const played = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    const song = ((await played.json()) as { song: Song }).song;
    const res = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setNoteLevel', section: 'chorus1', starts: [NOTES[1]!.start], gainDb: -6, everywhere: false } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { song: Song; track: string };
    expect(body.track).toBe('Vocal');
    expect(noteLevelsOfSong(body.song)).toEqual({ chorus1: [{ start: NOTES[1]!.start, gainDb: -6 }] });
    expect(body.song.arrangement).toEqual(song.arrangement);
    const loud = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setNoteLevel', section: 'chorus1', starts: [NOTES[1]!.start], gainDb: 6, everywhere: false } });
    expect(loud.status).toBe(400);
  });

  it('setLeadTiming moves a lead note in time and changes its length (owner 2026-12-12)', async () => {
    const played = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    const song = ((await played.json()) as { song: Song }).song;
    // the third note (beats 2–4) a quarter later and half a beat shorter
    const res = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setLeadTiming', section: 'chorus1', start: 2, to: 2.25, duration: 1.5 } });
    expect(res.status).toBe(200);
    expect(leadOf(((await res.json()) as { song: Song }).song, 'chorus1')).toEqual(NOTES.map((n, i) => [i === 2 ? 2.25 : n.start, n.midi]));
    // into the next note (beats 4–6): it is shortened to fit
    const into = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setLeadTiming', section: 'chorus1', start: 2, to: 2.5, duration: 2 } });
    expect(into.status).toBe(200);
    expect(leadOf(((await into.json()) as { song: Song }).song, 'chorus1')).toEqual(NOTES.map((n, i) => [i === 2 ? 2.5 : i === 3 ? 4.5 : n.start, n.midi]));
    // over the whole next note: refused
    const over = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'setLeadTiming', section: 'chorus1', start: 2, to: 2, duration: 4 } });
    expect(over.status).toBe(400);
  });

  it('moveLeadNotes moves several lead notes together, up or in time (owner 2026-12-12)', async () => {
    const played = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    const song = ((await played.json()) as { song: Song }).song;
    const starts = [NOTES[1]!.start, NOTES[2]!.start];
    const up = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'moveLeadNotes', section: 'chorus1', starts, rows: 2, shift: 0 } });
    expect(up.status).toBe(200);
    expect(leadOf(((await up.json()) as { song: Song }).song, 'chorus1')).toEqual(NOTES.map((n, i) => [n.start, n.midi + (i === 1 || i === 2 ? 2 : 0)]));
    const later = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'moveLeadNotes', section: 'chorus1', starts, rows: 0, shift: 0.25 } });
    expect(later.status).toBe(200);
    // the group now ends at 4.25: the next note (from 4) is shortened to start there
    expect(leadOf(((await later.json()) as { song: Song }).song, 'chorus1')).toEqual(NOTES.map((n, i) => [i >= 1 ? n.start + 0.25 : n.start, n.midi]));
    const both = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'moveLeadNotes', section: 'chorus1', starts, rows: 1, shift: 0.25 } });
    expect(both.status).toBe(400);
  });

  it('copyLeadMelody gives another section of the kind the pitches, keeping its rhythm (owner 2026-12-12)', async () => {
    const first = await post(`${h.url}/api/tracks/edit`, { song: cMajor(), op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    const one = ((await first.json()) as { song: Song }).song;
    const other = NOTES.map((n) => ({ ...n, start: n.start + 0.5, duration: n.duration - 0.5, midi: n.midi - 5 }));
    const second = await post(`${h.url}/api/tracks/edit`, { song: one, op: { kind: 'setLeadMelody', section: 'chorus2', sections: ['chorus2'], notes: other } });
    const song = ((await second.json()) as { song: Song }).song;
    const res = await post(`${h.url}/api/tracks/edit`, { song, op: { kind: 'copyLeadMelody', section: 'chorus1' } });
    expect(res.status).toBe(200);
    const copied = ((await res.json()) as { song: Song }).song;
    // half a beat into each of chorus 1's notes: its pitch
    expect(leadOf(copied, 'chorus2')).toEqual(NOTES.map((n) => [n.start + 0.5, n.midi]));
    expect(leadOf(copied, 'chorus1')).toEqual(NOTES.map((n) => [n.start, n.midi]));
    const again = await post(`${h.url}/api/tracks/edit`, { song: copied, op: { kind: 'copyLeadMelody', section: 'chorus1' } });
    expect(again.status).toBe(400);
  });

  it('while Sing runs, an edit of another section goes through and one of a section being sung is refused (owner 2026-12-12)', async () => {
    const { createTracksRouter } = await import('../src/routes/tracks.js');
    const express = (await import('express')).default;
    const app = express().use(express.json({ limit: '20mb' })).use(createTracksRouter({ sectionsBeingSung: (_o, id) => (id === 'sung' ? ['chorus1'] : null) }));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tracks/edit`;
      const edit = (section: string) => post(url, { song: cMajor(), songId: 'sung', op: { kind: 'setLeadMelody', section, sections: [section], notes: NOTES } });
      expect((await edit('verse1')).status).toBe(200);
      const refused = await edit('chorus1');
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toMatch(/^Sing is singing chorus1/u);
    } finally {
      server.close();
    }
  });

  it('refitLyrics route puts the lyrics on the played notes and says how many syllables were left over', async () => {
    const written = applyLyricsFirst(cMajor(), { chorus: ['You gotta feel it', 'Take me home tonight', 'Maybe I was wrong about you', 'Hold me till the light'] });
    const played = await post(`${h.url}/api/tracks/edit`, { song: written, op: { kind: 'setLeadMelody', section: 'chorus1', sections: ['chorus1'], notes: NOTES } });
    const playedSong = ((await played.json()) as { song: Song }).song;
    const res = await post(`${h.url}/api/tracks/edit`, { song: playedSong, op: { kind: 'refitLyrics', section: 'chorus1', sections: ['chorus1'] } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { song: Song; track: string; dropped: number; spare: number };
    expect(body.track).toBe('Vocal');
    expect(body.dropped).toBeGreaterThan(0);
    expect(body.spare).toBe(0);
    const words = body.song.arrangement['chorus1']!.overrides['Vocal']!.bars!.flatMap((b) => Object.values(b.notes ?? {}).flatMap((evs) => (evs ?? []).map((e) => (e as { fullWord?: string }).fullWord)));
    expect(words).toEqual(['You', 'Got-', 'ta', 'Feel']);
    const bad = await post(`${h.url}/api/tracks/edit`, { song: playedSong, op: { kind: 'refitLyrics', section: 'chorus2', sections: ['chorus1'] } });
    expect(bad.status).toBe(400);
    const notPlayed = await post(`${h.url}/api/tracks/edit`, { song: playedSong, op: { kind: 'refitLyrics', section: 'chorus2', sections: ['chorus2'] } });
    expect(notPlayed.status).toBe(400);
    expect(((await notPlayed.json()) as { error: string }).error).toBe('not_played');
  });

  it('chord-fit returns one chord list per bar', async () => {
    const s = cMajor();
    expect(s.songStructure.find((x) => x.name === 'chorus1')!.bars.length).toBe(8);
    const res = await post(`${h.url}/api/tracks/chord-fit`, { song: s, section: 'chorus1' });
    expect(res.status).toBe(200);
    const { bars } = (await res.json()) as { bars: string[][] };
    expect(bars.length).toBe(8);
    for (const bar of bars) {
      expect(bar.length).toBeGreaterThanOrEqual(1);
      expect(bar.length).toBeLessThanOrEqual(2);
    }
  });

  it('chord-fit on C-E-G whole notes in C major starts on C', () => {
    const melody = [60, 64, 67, 60, 64, 67, 60, 64].map((midi, i) => ({ beat: i * 4, midi, duration: 4 }));
    const bars = sectionChords(melody, 8, 'C');
    expect(bars.length).toBe(8);
    expect(bars[0]![0]).toBe('C');
  });

  it('sectionChords fits a section longer than 8 bars window by window, the last one shorter', () => {
    const melody = Array.from({ length: 12 }, (_, i) => ({ beat: i * 4, midi: 60, duration: 4 }));
    const bars = sectionChords(melody, 12, 'Am');
    expect(bars.length).toBe(12);
    for (const bar of bars) expect(bar.length === 1 || bar.length === 2).toBe(true);
  });

  it('setSectionChords sets the chords of the sections', async () => {
    const s = cMajor();
    const bars = s.songStructure.find((x) => x.name === 'chorus1')!.bars.map(() => ['F']);
    const res = await post(`${h.url}/api/tracks/edit`, { song: s, op: { kind: 'setSectionChords', sections: ['chorus1'], bars } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { song: Song; track: string };
    expect(body.song.songStructure.find((x) => x.name === 'chorus1')!.bars.map((b) => b.chords)).toEqual(bars.map(() => ['F', 'F', 'F', 'F']));
  });
});

describe('transitionState: snare rolls (owner 2026-12-06: their snares are stored in the song and can be changed)', () => {
  it('a roll is swappable and names its stored snares; an older roll without them names what plays', async () => {
    const { transitionState } = await import('../src/routes/tracks.js');
    const song = orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'roll-state' }));
    const state = transitionState(song);
    expect(state.types.find((t) => t.type === 'edmSnareDrumRoll')!.swappable).toBe(true);
    const name = Object.keys(state.sections).find((n) => state.sections[n]!.some((t) => t.type === 'edmSnareDrumRoll'))!;
    const roll = state.sections[name]!.find((t) => t.type === 'edmSnareDrumRoll')!;
    expect(roll.soundId).toMatch(/^[0-9a-f]{16}$/u);
    expect(typeof roll.soundName).toBe('string');
    const t = song.arrangement[name]!.transitions as Record<string, Record<string, unknown>>;
    const old = { ...song, arrangement: { ...song.arrangement, [name]: { ...song.arrangement[name]!, transitions: { ...t, edmSnareDrumRoll: { ...t['edmSnareDrumRoll'], soundId: undefined, soundId2: undefined } } } } } as unknown as Song;
    const was = transitionState(JSON.parse(JSON.stringify(old)) as Song).sections[name]!.find((x) => x.type === 'edmSnareDrumRoll')!;
    expect(was.soundId).toBeNull();
    expect(typeof was.soundName).toBe('string');
  });
});

describe('POST /api/transitions/set', () => {
  it('switches a transition on in sections and refuses unknown types', async () => {
    const { createTracksRouter } = await import('../src/routes/tracks.js');
    const express = (await import('express')).default;
    const app = express().use(express.json({ limit: '20mb' })).use(createTracksRouter({ sectionsBeingSung: () => null }));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/transitions/set`;
      const send = (body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'tr-route' });
      const ok = await send({ song, segments: ['verse1', 'verse2'], type: 'fxUplifter', placement: 'endOfSegment', on: true });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { song: Song };
      expect(body.song.arrangement['verse2']!.transitions!['fxUplifter']).toMatchObject({ type: 'fxUplifter', placement: 'endOfSegment' });
      expect((body.song.arrangement['verse2']!.transitions!['fxUplifter'] as unknown as { soundId: string }).soundId).toMatch(/^[0-9a-f]{16}$/u);
      const bad = await send({ song, segments: ['verse1'], type: 'fxBoom', placement: 'endOfSegment', on: true });
      expect(bad.status).toBe(400);
      // Every chorus carries chorus1's transitions (legacy lockSegments), with sounds.
      const stateUrl = url.replace('/set', '/state');
      const st = await fetch(stateUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ song }) });
      expect(st.status).toBe(200);
      const state = (await st.json()) as {
        types: { type: string; swappable: boolean }[];
        sections: Record<string, { type: string; placement: string; soundId: string | null; soundName: string | null }[]>;
      };
      expect(state.types.find((t) => t.type === 'fxNoiseRise')!.swappable).toBe(false);
      const chorusTags = (n: string) => state.sections[n]!.filter((t) => t.type !== 'fxNoiseRise' && t.type !== 'cymbalsCrashHit').map((t) => t.type).sort();
      const choruses = song.songStructure.map((x) => x.name).filter((n) => n.startsWith('chorus'));
      for (const c of choruses) expect(chorusTags(c)).toEqual(chorusTags('chorus1'));
      for (const list of Object.values(state.sections)) {
        for (const t of list) {
          if (t.type === 'fxNoiseRise' || t.type === 'edmSnareDrumRoll') continue;
          expect(t.soundId).toMatch(/^[0-9a-f]{16}$/u);
          expect(typeof t.soundName).toBe('string');
          expect(JSON.stringify(t)).not.toMatch(/\.mp3|bigZ|kontakt/u);
        }
      }

    } finally {
      server.close();
    }
  });
});

describe('POST /api/transitions/roll (Plan 2 Task 4: the Roll panel)', () => {
  it('edits a roll as setRoll does, lists the snares a roll can play, and refuses a section without a roll', async () => {
    const { createTracksRouter, transitionState } = await import('../src/routes/tracks.js');
    const express = (await import('express')).default;
    const app = express().use(express.json({ limit: '20mb' })).use(createTracksRouter({ sectionsBeingSung: () => null }));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/transitions/roll`;
      const send = (body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const song = orchestrate(freshGenerateParams({ genre: 'edm', key: 'Am', bpm: 126, seed: 'roll-state' }));
      const state = transitionState(song);
      const section = Object.keys(state.sections).find((n) => state.sections[n]!.some((t) => t.type === 'edmSnareDrumRoll'))!;
      const roll = (song.arrangement[section]!.transitions as Record<string, { lengthInBars: number; stepsPerBar?: number; soundId: string; soundId2: string }>)['edmSnareDrumRoll']!;
      // The snares a roll can play, with their public names; the stored ones among them.
      expect(state.snareSounds.length).toBeGreaterThan(1);
      expect(state.snareSounds.map((x) => x.id)).toEqual(expect.arrayContaining([roll.soundId, roll.soundId2]));
      for (const x of state.snareSounds) expect(x.name).not.toMatch(/\.wav|\.mp3/u);
      const other = state.snareSounds.find((x) => x.id !== roll.soundId)!.id;
      const steps = roll.lengthInBars * (roll.stepsPerBar ?? 32);
      const edit = { section, pattern: { snareDrum1: 'x'.repeat(steps) }, rise: { fromVelocity: 0.5, semitones: 3, toVelocity: 0.9 }, soundId: other };
      const ok = await send({ song, ...edit });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { song: Song }).song).toEqual(JSON.parse(JSON.stringify(setRoll(parseSong(JSON.parse(JSON.stringify(song))), edit))));
      const verse = song.songStructure.map((x) => x.name).find((n) => !state.sections[n]!.some((t) => t.type === 'edmSnareDrumRoll'))!;
      const refused = await send({ song, section: verse, soundId: other });
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { message: string }).message).toContain(verse);
      expect((await send({ song, section, stepsPerBar: 16 })).status).toBe(400);
      // The panel sends blank rise fields as null (no rise) and Snare 2's "The same as Snare 1" as null.
      const cleared = await send({ song, section, rise: null, soundId2: null });
      expect(cleared.status).toBe(200);
      const after = (((await cleared.json()) as { song: Song }).song.arrangement[section]!.transitions as Record<string, Record<string, unknown>>)['edmSnareDrumRoll']!;
      expect('rise' in after).toBe(false);
      expect('soundId2' in after).toBe(false);
    } finally {
      server.close();
    }
  });
});
