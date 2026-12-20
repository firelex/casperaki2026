// Children's songs are never plain held chords (owner 2026-12-20: "Just plain chords is probably never a great
// arrangement. Quiet liveliness could come from keys or finger-picked acoustic guitars"; docs/superpowers/specs/
// 2026-12-18-children-genre-design.md, "Sounds and tracks"). In every kind and metre every section has a harmony part
// that moves: the keys with a note start on every beat of every bar (4 a bar in 4/4, 3 in 3/4 and 6/8; at least one per
// pulse), or a finger-picked acoustic guitar as often; in action songs a strummed guitar counts too. The listening and
// wind-down kinds get a finger-picked guitar (never a strum) in about half their songs, beside the keys in the verse,
// and the wind-down guitar starts quieter. Wind-down keeps its soft shaker and heartbeat kick, no fills.
import { describe, expect, it } from 'vitest';
import { CHILDREN_KINDS, startingMix, timeSignatureOf, TIME_SIGNATURES, type Song, type TimeSignature } from '@casperaki/song-schema';

import { freshGenerateParams, laneFamilyOf, orchestrate } from '../src/index.js';

const SONGS = 300;
const KEYS = ['C', 'G', 'D', 'A', 'F', 'Bb', 'Eb', 'E'];
const QUIET = new Set(['childrenListening', 'childrenWindDown']);
const KICK = 36, SHAKER = 70;

// Fresh children's songs over seeds: each draws its kind and its metre (half 4/4, 3 in 10 3/4, 2 in 10 6/8).
const songs: Song[] = [];
for (let i = 0; i < SONGS; i++) {
  songs.push(orchestrate(freshGenerateParams({ genre: 'children', key: KEYS[i % KEYS.length]!, bpm: 60 + ((i * 7) % 67), seed: `chl-${i}` })));
}
const label = (song: Song, where = '') => `${String(song.generator?.seed)} ${song.genre} ${timeSignatureOf(song)}${where ? ` ${where}` : ''}`;

type Ev = { type?: string; event?: string; strings?: number[]; note?: unknown };
type Bar = { notes?: Record<string, Ev[]> };
const barsOf = (song: Song, section: string, track: string): Bar[] => (song.arrangement[section]!.overrides[track] as { bars?: Bar[] } | undefined)?.bars ?? [];
/** A recorded whole-chord strum (the Virtual Guitarist's chord samples), or a strum event on two strings or more. */
const isStrum = (e: Ev) => (e.type === 'virtualGuitarist' && String(e.event).startsWith('chord')) || (e.type === 'strum' && (e.strings ?? []).length > 1);
/** Note starts in a bar: beats where a note or strum starts (an effect sample alone is no note). */
const startsIn = (bar: Bar) => Object.values(bar.notes ?? {}).filter((evs) => (evs ?? []).some((e) => !(e.type === 'virtualGuitarist' && !String(e.event).startsWith('chord')))).length;
/** The note starts a moving part makes in every bar: one per beat in 4/4 and 3/4, one per pulse (two) or more in 6/8. */
const NEED: Record<TimeSignature, number> = { '4/4': 4, '3/4': 3, '6/8': 2 };
const lanesOf = (song: Song, family: string) => song.instrumentDefinitions.map((d) => d.name).filter((n) => laneFamilyOf(n) === family);
const guitarOf = (song: Song) => lanesOf(song, 'guitar')[0];

describe("children's songs move (never plain held chords)", () => {
  it('every kind is drawn in every metre', () => {
    for (const kind of CHILDREN_KINDS) for (const ts of TIME_SIGNATURES) expect(songs.filter((s) => s.genre === kind && timeSignatureOf(s) === ts).length, `${kind} ${ts}`).toBeGreaterThanOrEqual(8);
  });

  it('every section, sung or not, has a harmony part that moves: keys or a finger-picked guitar with a start on every beat of every bar (action: a strummed guitar too)', () => {
    let sections = 0;
    for (const song of songs) {
      const ts = timeSignatureOf(song);
      const need = NEED[ts];
      for (const s of song.songStructure) {
        const playing = (lane: string) => song.arrangement[s.name]!.instruments[lane] === true;
        const moves = (lane: string) => {
          const played = barsOf(song, s.name, lane).filter((bar) => startsIn(bar) > 0);
          return played.length > 0 && played.every((bar) => startsIn(bar) >= need);
        };
        const keys = lanesOf(song, 'keys').filter(playing);
        const guitars = lanesOf(song, 'guitar').filter(playing);
        const strums = (lane: string) => barsOf(song, s.name, lane).some((bar) => Object.values(bar.notes ?? {}).some((evs) => (evs ?? []).some(isStrum)));
        const ok = keys.some(moves) || guitars.some(moves) || (song.genre === 'childrenAction' && guitars.some(strums));
        sections++;
        const what = [...keys, ...guitars].map((l) => `${l}: ${barsOf(song, s.name, l).map(startsIn).join(',')}`).join('; ');
        expect(ok, `${label(song, s.name)}: no moving harmony part (${what || 'no keys or guitar'})`).toBe(true);
      }
    }
    expect(sections).toBeGreaterThan(SONGS * 4);
  });

  it('listening and wind-down songs with a guitar play only finger-picked single strings (no strum), beside the keys in the verse', () => {
    let checked = 0;
    for (const song of songs.filter((s) => QUIET.has(s.genre))) {
      const guitar = guitarOf(song);
      if (!guitar) continue;
      checked++;
      let picks = 0;
      for (const s of song.songStructure) {
        for (const bar of barsOf(song, s.name, guitar)) {
          for (const evs of Object.values(bar.notes ?? {})) {
            for (const e of evs ?? []) {
              expect(isStrum(e), `${label(song, s.name)}: the guitar strums (${JSON.stringify(e)})`).toBe(false);
              expect(e.type, `${label(song, s.name)}: a guitar event that is not a picked string`).toBe('strum');
              picks++;
            }
          }
        }
        if (s.name.startsWith('verse')) {
          const arr = song.arrangement[s.name]!.instruments;
          expect(arr[guitar] === true && arr.Keys === true, `${label(song, s.name)}: the guitar plays beside the keys`).toBe(true);
        }
      }
      expect(picks, label(song)).toBeGreaterThan(0);
    }
    expect(checked).toBeGreaterThan(40);
  });

  it('about half the listening and wind-down songs have a guitar; every action song keeps one', () => {
    const quiet = songs.filter((s) => QUIET.has(s.genre));
    expect(quiet.length).toBeGreaterThanOrEqual(180);
    const share = quiet.filter((s) => guitarOf(s) !== undefined).length / quiet.length;
    expect(share, `guitar in ${(share * 100).toFixed(0)}% of ${quiet.length} quiet songs`).toBeGreaterThan(0.35);
    expect(share).toBeLessThan(0.65);
    for (const kind of QUIET) {
      const own = songs.filter((s) => s.genre === kind);
      const kindShare = own.filter((s) => guitarOf(s) !== undefined).length / own.length;
      expect(kindShare, kind).toBeGreaterThan(0.3);
      expect(kindShare, kind).toBeLessThan(0.7);
    }
    for (const song of songs.filter((s) => s.genre === 'childrenAction')) expect(guitarOf(song), label(song)).toBeDefined();
  });

  it('the wind-down guitar starts quieter than the standard mix', () => {
    let checked = 0;
    for (const song of songs.filter((s) => s.genre === 'childrenWindDown')) {
      const guitar = guitarOf(song);
      if (!guitar) continue;
      checked++;
      const mix = startingMix(song.genre, song.instrumentDefinitions.map((d) => d.name));
      expect(mix?.lanes[guitar]?.volumeDb, label(song)).toBeLessThan(0);
    }
    expect(checked).toBeGreaterThan(15);
  });

  it('wind-down songs keep a soft shaker and a heartbeat kick only, no fills, in every metre', () => {
    for (const song of songs.filter((s) => s.genre === 'childrenWindDown')) {
      const midis = new Set<number>();
      for (const s of song.songStructure) for (const bar of barsOf(song, s.name, 'Drums')) for (const evs of Object.values(bar.notes ?? {})) for (const e of evs ?? []) midis.add(e.note as number);
      expect(midis.has(SHAKER), label(song)).toBe(true);
      expect([...midis].filter((m) => m !== KICK && m !== SHAKER), label(song)).toEqual([]);
      expect(song.songStructure.reduce((n, s) => n + Object.keys(song.arrangement[s.name]!.fills ?? {}).length, 0), label(song)).toBe(0);
    }
  });
});
