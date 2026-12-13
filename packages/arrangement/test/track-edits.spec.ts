// Sequencer track edits: change sound, new pattern, add track (edits/track-edits.ts).

import { describe, expect, it } from 'vitest';

import { canonicalStringifySong, type Song } from '@casperaki/song-schema';

import {
  editTrack,
  familySoundPool,
  laneFamilyOf,
  loadPublicNames,
  orchestrate,
  TrackEditError,
  trackOptions,
} from '../src/index.js';

const base = (): Song => orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'track-edits-1' });

/** Everything a track owns in a song, for comparing tracks across songs. */
function trackSlice(song: Song, track: string): string {
  return JSON.stringify({
    def: song.instrumentDefinitions.find((d) => d.name === track) ?? null,
    segs: song.songStructure.map((s) => {
      const a = song.arrangement[s.name]!;
      return [a.instruments[track], a.overrides[track], a.fills[track], a.mutes[track], a.signalProcessors[track]];
    }),
  });
}
const tracks = (song: Song) => song.instrumentDefinitions.map((d) => d.name);
const otherTracksSame = (a: Song, b: Song, except: string) => {
  for (const t of tracks(a)) if (t !== except) expect(trackSlice(b, t), t).toBe(trackSlice(a, t));
};

describe('track edits', () => {
  it('changeSound swaps the sound and leaves every other track byte-identical', () => {
    const song = base();
    const def = song.instrumentDefinitions.find((d) => d.name === 'Bass')!;
    const other = familySoundPool('bass', 'brightPop').find((e) => e.id !== def.id)!;
    const { song: edited, track } = editTrack(song, { kind: 'changeSound', track: 'Bass', soundId: other.id });
    expect(track).toBe('Bass');
    expect(edited.instrumentDefinitions.find((d) => d.name === 'Bass')!.id).toBe(other.id);
    otherTracksSame(song, edited, 'Bass');
    // Same section structure, same transitions.
    expect(edited.songStructure).toEqual(song.songStructure);
  });

  it('changeSound rejects a sound of another family', () => {
    const song = base();
    const keysSound = familySoundPool('keys', 'brightPop')[0]!;
    expect(() => editTrack(song, { kind: 'changeSound', track: 'Bass', soundId: keysSound.id })).toThrow(TrackEditError);
  });

  it('newPattern changes only that track, and again on the next call', () => {
    const song = base();
    const once = editTrack(song, { kind: 'newPattern', track: 'Drums' }).song;
    expect(trackSlice(once, 'Drums')).not.toBe(trackSlice(song, 'Drums'));
    for (const t of tracks(song)) if (t !== 'Drums' && t !== 'Bass') expect(trackSlice(once, t), t).toBe(trackSlice(song, t));
    const twice = editTrack(once, { kind: 'newPattern', track: 'Drums' }).song;
    expect(trackSlice(twice, 'Drums')).not.toBe(trackSlice(once, 'Drums'));
  });

  it('newPattern on a tonal track keeps every other track identical', () => {
    const song = base();
    const tonal = tracks(song).find((t) => !['Drums', 'Bass', 'Vocal', 'Backing vocals 1', 'Backing vocals 2', 'Loop'].includes(t))!;
    const edited = editTrack(song, { kind: 'newPattern', track: tonal }).song;
    otherTracksSame(song, edited, tonal);
  });

  it('addTrack adds a track to exactly the given sections', () => {
    const song = base();
    const sections = song.songStructure.map((s) => s.name);
    const chosen = sections.filter((n) => n.startsWith('chorus'));
    expect(chosen.length).toBeGreaterThan(0);
    const { song: edited, track } = editTrack(song, { kind: 'addTrack', family: 'keys', segments: chosen });
    expect(tracks(song)).not.toContain(track);
    expect(track).toMatch(/^Keys( \d+)?$/u);
    for (const n of sections) {
      const a = edited.arrangement[n]!;
      expect(a.instruments[track], n).toBe(chosen.includes(n));
      expect(a.overrides[track] !== undefined, n).toBe(chosen.includes(n));
    }
    otherTracksSame(song, edited, track);
  });

  it('addTrack follows client-side structure edits (duplicated section, more bars)', () => {
    const song = base();
    const verse = song.songStructure.find((s) => s.name.startsWith('verse'))!;
    const longer = { ...verse, name: 'verseCopy', bars: [...verse.bars, ...verse.bars] };
    const working: Song = {
      ...song,
      songStructure: [...song.songStructure, longer],
      arrangement: { ...song.arrangement, verseCopy: structuredClone(song.arrangement[verse.name]!) },
    };
    const { song: edited, track } = editTrack(working, { kind: 'addTrack', family: 'pad', segments: ['verseCopy'] });
    expect(edited.arrangement.verseCopy!.overrides[track]!.bars).toHaveLength(longer.bars.length);
    expect(edited.arrangement[verse.name]!.instruments[track]).toBe(false);
  });

  it('the drum kit cannot be chosen (it follows the genre)', () => {
    const song = base();
    expect(trackOptions(song).families.find((f) => f.family === 'drums')!.sounds).toEqual([]);
    const kick = familySoundPool('drums', 'brightPop')[0]!;
    expect(() => editTrack(song, { kind: 'changeSound', track: 'Drums', soundId: kick.id })).toThrow(/drum kit follows the genre/u);
  });

  it('adding drums to a song whose drum track was removed brings it back', () => {
    const song = base();
    const working: Song = {
      ...song,
      instrumentDefinitions: song.instrumentDefinitions.filter((d) => d.name !== 'Drums'),
      arrangement: Object.fromEntries(
        Object.entries(song.arrangement).map(([k, a]) => {
          const { Drums: _i, ...instruments } = a.instruments;
          const { Drums: _o, ...overrides } = a.overrides;
          const { Drums: _f, ...fills } = a.fills;
          const { Drums: _s, ...signalProcessors } = a.signalProcessors;
          return [k, { ...a, instruments, overrides, fills, signalProcessors }];
        }),
      ),
    };
    const first = song.songStructure[0]!.name;
    const { song: edited, track } = editTrack(working, { kind: 'addTrack', family: 'drums', segments: [first] });
    expect(track).toBe('Drums');
    expect(edited.arrangement[first]!.overrides.Drums).toEqual(song.arrangement[first]!.overrides.Drums);
    expect(edited.arrangement[song.songStructure[1]!.name]!.instruments.Drums).toBe(false);
  });

  it('a second drum track is refused (the engine plays one kit)', () => {
    const song = base();
    expect(() => editTrack(song, { kind: 'addTrack', family: 'drums', segments: [song.songStructure[0]!.name] })).toThrow(/one drum kit/u);
  });

  it('is deterministic, and replaying the generator block reproduces the edited song', () => {
    const song = base();
    const run = () => {
      let s = editTrack(song, { kind: 'newPattern', track: 'Drums' }).song;
      s = editTrack(s, { kind: 'addTrack', family: 'keys', segments: [s.songStructure[1]!.name] }).song;
      return s;
    };
    const a = run();
    expect(canonicalStringifySong(run(), 2)).toBe(canonicalStringifySong(a, 2));
    const g = a.generator!.params as { genre: string; key: string; bpm: number; params: Record<string, unknown> };
    const replay = orchestrate({ genre: g.genre, key: g.key, bpm: g.bpm, seed: a.generator!.seed!, params: g.params });
    expect(canonicalStringifySong(replay, 2)).toBe(canonicalStringifySong(a, 2));
  });

  it('options list public names only, and every track', () => {
    const song = base();
    const opts = trackOptions(song);
    for (const t of tracks(song)) expect(opts.tracks[t]).toBeDefined();
    expect(opts.tracks.Vocal?.editable).toBe(false);
    expect(opts.tracks.Bass).toMatchObject({ family: 'bass', editable: true });
    const publicNames = new Set(loadPublicNames().values());
    for (const f of opts.families) {
      for (const s of f.sounds) expect(publicNames.has(s.name), `${f.family} ${s.name}`).toBe(true);
    }
    expect(opts.families.map((f) => f.label)).toContain('Drums');
  });

  it('a song without a generator block answers 409', () => {
    const song = base();
    const { generator: _g, ...bare } = song;
    expect(() => editTrack(bare as Song, { kind: 'newPattern', track: 'Drums' })).toThrow(
      expect.objectContaining({ status: 409 }),
    );
  });
});

describe('brass in every style', () => {
  it('can be added to a song of any style, while generated songs keep brass to schlager, latin and organicVibes', () => {
    for (const genre of ['brightPop', 'rock', 'urban', 'ballad', 'edm'] as const) {
      expect(familySoundPool('popBrass', genre).length).toBeGreaterThan(0);
      for (const seed of ['brass-a', 'brass-b', 'brass-c', 'brass-d', 'brass-e', 'brass-f']) {
        const song = orchestrate({ genre, key: 'C', bpm: genre === 'ballad' ? 72 : 120, seed });
        expect(song.instrumentDefinitions.some((d) => laneFamilyOf(d.name) === 'popBrass')).toBe(false);
      }
    }
    const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'brass-add' });
    const sections = song.songStructure.map((s) => s.name);
    const added = editTrack(song, { kind: 'addTrack', family: 'popBrass', segments: sections }).song;
    const lane = added.instrumentDefinitions.find((d) => laneFamilyOf(d.name) === 'popBrass');
    expect(lane).toBeDefined();
    expect(Object.values(added.arrangement).some((seg) => (seg.overrides[lane!.name]?.bars ?? []).some((b) => Object.keys(b.notes ?? {}).length > 0))).toBe(true);
  });
});

describe('strings in every style', () => {
  it('stabbed strings can be added to a bright pop chorus, while generated bright pop songs have none', () => {
    expect(familySoundPool('popStrings', 'brightPop').length).toBeGreaterThan(0);
    for (const seed of ['strings-a', 'strings-b', 'strings-c']) {
      const generated = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed });
      expect(generated.instrumentDefinitions.some((d) => laneFamilyOf(d.name) === 'popStrings')).toBe(false);
    }
    const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'strings-add' });
    const chorus = song.songStructure.map((s) => s.name).find((n) => n.startsWith('chorus'))!;
    const added = editTrack(song, { kind: 'addTrack', family: 'popStrings', segments: [chorus] }).song;
    const lane = added.instrumentDefinitions.find((d) => laneFamilyOf(d.name) === 'popStrings')!;
    const notes = (added.arrangement[chorus]!.overrides[lane.name]?.bars ?? []).flatMap((b) => Object.values(b.notes ?? {}).flat() as { duration?: number }[]);
    expect(notes.length).toBeGreaterThan(0);
    expect(Math.max(...notes.map((n) => n.duration ?? 0))).toBeLessThanOrEqual(1);
  });
});

describe('track edits on a song with thin-section partner tracks', () => {
  // Sunlit Sidewalk's seed: since Bright Pop's own picker (3394a0a) its verses get Pad 2 and its bridge Pad 3
  // (thin-sections.ts).
  const sunlit = (): Song => orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'seed-19ptbn' });

  it('an added track takes the next free name after the partner tracks', () => {
    const song = sunlit();
    expect(tracks(song)).toContain('Pad 2');
    expect(tracks(song)).toContain('Pad 3');
    const { song: edited, track } = editTrack(song, { kind: 'addTrack', family: 'pad', segments: ['chorus1'] });
    expect(track).toBe('Pad 4');
    otherTracksSame(song, edited, track);
  });

  it('a partner track can change its sound and get a new pattern, leaving every other track as it was', () => {
    const song = sunlit();
    const current = song.instrumentDefinitions.find((d) => d.name === 'Pad 2')!.id;
    const other = familySoundPool('pad', 'brightPop').find((e) => e.id !== current)!;
    const swapped = editTrack(song, { kind: 'changeSound', track: 'Pad 2', soundId: other.id }).song;
    otherTracksSame(song, swapped, 'Pad 2');
    const renewed = editTrack(song, { kind: 'newPattern', track: 'Pad 2' }).song;
    expect(trackSlice(renewed, 'Pad 2')).not.toBe(trackSlice(song, 'Pad 2'));
    otherTracksSame(song, renewed, 'Pad 2');
  });
});

// Owner 2026-12-07 ("If I could be boss"): strings and brass follow the melody, and a track given another sound still
// does (the generator writes it): its notes are the ones it played before the edit.
describe('a track given another sound still follows the melody', () => {
  for (const family of ['popStrings', 'popBrass'] as const) {
    it(`${family}: the same notes before and after changeSound`, () => {
      let song: Song | undefined;
      let lane: string | undefined;
      for (let i = 0; i < 60 && !lane; i++) {
        const s = orchestrate({ genre: 'schlager', key: 'D', bpm: 120, seed: `follow-edited-${family}-${i}` });
        const def = s.instrumentDefinitions.find((d) => laneFamilyOf(d.name) === family);
        if (def) {
          song = s;
          lane = def.name;
        }
      }
      if (!song || !lane) throw new Error(`no schlager song with a ${family} track in 60 seeds`);
      const def = song.instrumentDefinitions.find((d) => d.name === lane)!;
      // Schlager offers one strings sound (violins): the edit picks it again, still an edit.
      const soundId = family === 'popStrings' ? def.id : familySoundPool(family, 'schlager').find((e) => e.id !== def.id)!.id;
      const { song: edited } = editTrack(song, { kind: 'changeSound', track: lane, soundId });
      expect(JSON.stringify(edited.generator)).toContain('changeSound');
      const notes = (s: Song) => JSON.stringify(s.songStructure.map((seg) => s.arrangement[seg.name]!.overrides[lane!] ?? null));
      expect(notes(edited)).toBe(notes(song));
    });
  }
});

describe('addClip: a track put into sections where it is silent (owner 2026-12-13)', () => {
  const song = base();
  const plays = (s: Song, track: string, section: string) => s.arrangement[section]!.overrides[track] !== undefined;
  // a pitched track silent in some section of a kind it plays in elsewhere, or in any section
  const pick = (() => {
    for (const d of song.instrumentDefinitions) {
      if (!laneFamilyOf(d.name) || laneFamilyOf(d.name) === 'drums') continue;
      const silent = song.songStructure.map((x) => x.name).filter((n) => !plays(song, d.name, n));
      if (silent.length > 0 && song.songStructure.some((x) => plays(song, d.name, x.name))) return { track: d.name, silent };
    }
    throw new Error('no track is silent anywhere in the test song');
  })();

  it("plays there afterwards, with its sound; its other sections and the other tracks stay", () => {
    const at = pick.silent[0]!;
    const { song: out } = editTrack(song, { kind: 'addClip', track: pick.track, segments: [at] });
    expect(plays(out, pick.track, at)).toBe(true);
    expect(out.arrangement[at]!.instruments[pick.track]).toBe(true);
    for (const s of song.songStructure.map((x) => x.name)) {
      if (s === at) continue;
      expect(JSON.stringify(out.arrangement[s]!.overrides[pick.track] ?? null)).toBe(JSON.stringify(song.arrangement[s]!.overrides[pick.track] ?? null));
    }
    expect(out.instrumentDefinitions).toEqual(song.instrumentDefinitions);
    otherTracksSame(song, out, pick.track);
    // recorded: a later edit of another track keeps it
    const other = song.instrumentDefinitions.find((d) => d.name !== pick.track && laneFamilyOf(d.name) && laneFamilyOf(d.name) !== 'drums')!.name;
    const later = editTrack(out, { kind: 'newPattern', track: other }).song;
    expect(plays(later, pick.track, at)).toBe(true);
  });

  it('refuses a section where the track already plays, and an unknown track', () => {
    const playing = song.songStructure.map((x) => x.name).find((n) => plays(song, pick.track, n))!;
    expect(() => editTrack(song, { kind: 'addClip', track: pick.track, segments: [playing] })).toThrow(TrackEditError);
    expect(() => editTrack(song, { kind: 'addClip', track: 'Nope', segments: [pick.silent[0]!] })).toThrow(TrackEditError);
  });
});
