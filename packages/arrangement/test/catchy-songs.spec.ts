// Whole songs with catchy melodies: the lift, singability, variety, and songs that stay as they were made
// (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).
import { readFileSync } from 'node:fs';

import { parseChord } from '@casperaki/music-theory';
import type { Song } from '@casperaki/song-schema';
import { afterEach, describe, expect, it } from 'vitest';

import { addSection } from '../src/edits/add-section.js';
import { generatorParams } from '../src/edits/track-edits.js';
import { lyricsFirstParts } from '../src/edits/vocal-edits.js';
import { freshGenerateParams, type GenerateParams } from '../src/context.js';
import { orchestrate } from '../src/orchestrate/index.js';
import { CHOSEN_MELODIES_PARAM, chosenMelodiesOf } from '../src/vocals/catchy/choose.js';
import { notesByLine, type MelodyNote } from '../src/vocals/catchy/measure.js';
import { CATCHY_PARAM } from '../src/vocals/catchy/params.js';
import { loadBankIndex, setPrecedentDataForTests } from '../src/vocals/precedents.js';
import { PROFILE_PARAM } from '../src/vocals/catchy/melody-profile.js';

const GENRES = ['casperakiPop', 'brightPop', 'edm', 'organicVibes', 'ballad', 'schlager', 'latin', 'rock', 'urban', 'casperakiPopBubblegum'];
const BPM: Readonly<Record<string, number>> = { ballad: 76, organicVibes: 100, urban: 92, latin: 100 };
const KEYS = ['C', 'Am', 'F#', 'Ebm', 'G'];
const fresh = (genre: string, seed: string, key = 'C', params: Record<string, unknown> = {}): GenerateParams =>
  freshGenerateParams({ genre, key, bpm: BPM[genre] ?? 122, seed, params });

function sung(song: Song, name: string): MelodyNote[] {
  return (song.arrangement[name]?.overrides?.['Vocal']?.bars ?? [])
    .flatMap((bar, b) => Object.entries(bar.notes).map(([at, n]) => ({ start: b * 4 + Number(at), duration: n![0]!.duration, midi: (n![0] as { note: number }).note })))
    .sort((a, b) => a.start - b.start);
}
const first = (song: Song, type: string) => song.songStructure.find((s) => s.name.startsWith(type) && sung(song, s.name).length > 0)!.name;
const mean = (notes: readonly MelodyNote[]) => notes.reduce((a, n) => a + n.midi, 0) / notes.length;
const peak = (notes: readonly MelodyNote[]) => Math.max(...notes.map((n) => n.midi));
/** Songs of a genre with a melody profile (Schlager) draw their lift and leaps from its real songs (profile-rules.ts). */
const varied = (song: Song) => (generatorParams(song).params as Record<string, unknown> | undefined)?.[PROFILE_PARAM] === true;

let songs: Song[] | undefined;
const forty = () => (songs ??= Array.from({ length: 40 }, (_, i) => orchestrate(fresh(GENRES[i % GENRES.length]!, `song${i}`, KEYS[i % KEYS.length]))));

describe('catchy songs', () => {
  afterEach(() => setPrecedentDataForTests(undefined));

  it('the chorus sits 2 to 6 semitones above the verse, with the song\'s top note, in at least 80% of 40 songs across genres (Schlager: as its bank)', () => {
    const lift = (song: Song) => mean(sung(song, first(song, 'chorus'))) - mean(sung(song, first(song, 'verse')));
    // The Schlager bank's songs lift their chorus anywhere from 5 under to 12 over the verse; ours, as far as our singers'
    // range allows (-4 to +10, and a chorus drifting from its drawn pitch a little).
    for (const song of forty().filter(varied)) {
      expect(lift(song)).toBeGreaterThanOrEqual(-6);
      expect(lift(song)).toBeLessThanOrEqual(12);
    }
    const lifts = forty().filter((song) => !varied(song)).map((song) => {
      const chorus = sung(song, first(song, 'chorus'));
      const others = song.songStructure.filter((s) => !s.name.startsWith('chorus')).flatMap((s) => sung(song, s.name));
      return { genre: song.genre, lift: mean(chorus) - mean(sung(song, first(song, 'verse'))), top: peak(chorus) >= peak(others) };
    });
    const good = lifts.filter((l) => l.lift >= 2 && l.lift <= 6 && l.top);
    expect(good.length, JSON.stringify(lifts.filter((l) => !good.includes(l)))).toBeGreaterThanOrEqual(Math.ceil(0.8 * lifts.length));
  });

  it('no step over 9 semitones inside a line, over 40 songs (Schlager: an octave, as its bank leaps)', () => {
    for (const song of forty()) for (const s of song.songStructure) {
      for (const line of notesByLine(sung(song, s.name), s.bars.length)) {
        for (let i = 1; i < line.length; i++) expect(Math.abs(line[i]!.midi - line[i - 1]!.midi), `${song.genre} ${s.name}`).toBeLessThanOrEqual(varied(song) ? 12 : 9);
      }
    }
  });

  it('a song regenerates the same from its recorded params', () => {
    const song = forty()[1]!;
    expect(orchestrate(generatorParams(song))).toEqual(song);
  });

  it('a song keeps its melody when the banks change', () => {
    const song = forty()[0]!;
    const index = loadBankIndex();
    const read = (file: string) => JSON.parse(readFileSync(new URL(`../data/vocals/precedents/${file}`, import.meta.url), 'utf8')) as unknown[];
    const files = Object.fromEntries(Object.values(index.banks).map(({ file }) => [file, file.includes('hooks') ? read(file).filter((_, i) => i % 3 === 0) : read(file)]));
    setPrecedentDataForTests({ index: read('bank-index.json'), files });
    const again = orchestrate(generatorParams(song));
    for (const s of song.songStructure) expect(sung(again, s.name)).toEqual(sung(song, s.name));
  });

  it('40 Bright Pop songs have at least 30 different choruses', () => {
    const choruses = new Set(Array.from({ length: 40 }, (_, i) => {
      const song = orchestrate(fresh('brightPop', `v${i}`));
      return JSON.stringify(sung(song, first(song, 'chorus')).map((n) => [n.start, n.midi]));
    }));
    expect(choruses.size).toBeGreaterThanOrEqual(30);
  });

  it.each([4, 8, 12, 16])('a %i-bar verse has as many lyric lines as today', (bars) => {
    const structure = [{ name: 'verse1', bars }, { name: 'chorus1', bars: 8 }];
    const params = fresh('brightPop', 'lines', 'C', { structure });
    const { [CATCHY_PARAM]: _, ...before } = params.params as Record<string, unknown>;
    const lines = (p: GenerateParams) => lyricsFirstParts(p).map((x) => [x.part, x.lines]);
    expect(lines({ ...params, params: { ...params.params } })).toEqual(lines({ ...params, params: before }));
  });

  it('a bridge added later gets a melody and records it', () => {
    const params = fresh('brightPop', 'bridge', 'C', { structure: [{ name: 'verse1', bars: 8 }, { name: 'chorus1', bars: 8 }] });
    const added = addSection(orchestrate(params), 'bridge', 1, 8);
    expect(sung(added.song, added.name).length).toBeGreaterThan(4);
    expect(Object.keys(chosenMelodiesOf(generatorParams(added.song).params))).toContain('bridge');
  });

  const hum = { melody: Array.from({ length: 16 }, (_, i) => ({ beat: i * 2, midi: [67, 69, 71, 72][i % 4]!, duration: 1.5 })), chords: Array.from({ length: 16 }, (_, i) => ['C', 'Am', 'F', 'G'][Math.floor(i / 2) % 4]!) };
  it('a hummed 8-bar chorus in a 4-bar chorus sings and plays its first 4 bars (final fix wave 2026-12-20: was a 500)', () => {
    for (const genre of ['brightPop', 'ballad']) {
      const song = orchestrate(fresh(genre, 'hum-short', 'C', { userChorus: hum, structure: [{ name: 'verse1', bars: 8 }, { name: 'chorus1', bars: 4 }] }));
      const chorus = song.songStructure.find((s) => s.name === 'chorus1')!;
      expect(chorus.bars).toHaveLength(4);
      const whole = orchestrate(fresh(genre, 'hum-short', 'C', { userChorus: hum, structure: [{ name: 'verse1', bars: 8 }, { name: 'chorus1', bars: 8 }] }));
      expect(chorus.bars.map((b) => b.chords)).toEqual(whole.songStructure.find((s) => s.name === 'chorus1')!.bars.slice(0, 4).map((b) => b.chords));
      const notes = sung(song, 'chorus1');
      expect(notes.slice(0, 4).map((n) => n.midi % 12)).toEqual([7, 9, 11, 0]);
      expect(notes.every((n) => n.start < 16)).toBe(true);
    }
  });
  it('a hummed chorus keeps its notes and chords; the verse lies under it', () => {
    const song = orchestrate(fresh('brightPop', 'hum', 'C', { userChorus: hum }));
    const chorus = first(song, 'chorus');
    expect(sung(song, chorus).slice(0, 4).map((n) => n.midi % 12)).toEqual([7, 9, 11, 0]);
    expect(song.songStructure.find((s) => s.name === chorus)!.bars[1]!.chords[0]).toBe('Am');
    expect(mean(sung(song, first(song, 'verse')))).toBeLessThan(mean(sung(song, chorus)));
  });

  it('choruses with different given chords: no held note clashes with its chord', () => {
    const structure = [{ name: 'verse1', bars: 8 }, { name: 'chorus1', bars: 8 }, { name: 'chorus2', bars: 8 }];
    const chords = { chorus2: Array.from({ length: 8 }, (_, i) => Array(4).fill(['F#', 'B', 'C#', 'G#m'][i % 4])) };
    const song = orchestrate(fresh('brightPop', 'given', 'C', { structure, chords }));
    for (const name of ['chorus1', 'chorus2']) {
      const bars = song.songStructure.find((s) => s.name === name)!.bars;
      for (const n of sung(song, name).filter((n) => n.duration >= 1)) {
        const c = parseChord(bars[Math.floor(n.start / 4)]!.chords[Math.floor(n.start % 4)]!);
        const tones = c.intervals.map((iv) => (c.root + iv) % 12);
        // A 9th or a 4th may be held in a hook; a note a semitone above a chord note may not.
        if (!tones.includes(n.midi % 12)) expect(tones, `${name} beat ${n.start}`).not.toContain((n.midi - 1) % 12);
      }
    }
  });

  it('a second chorus on other chords of the key: its long notes belong to them', () => {
    const structure = [{ name: 'verse1', bars: 8 }, { name: 'chorus1', bars: 8 }, { name: 'chorus2', bars: 8 }];
    let long = 0;
    for (let i = 0; i < 12; i++) {
      const chords = { chorus1: Array.from({ length: 8 }, (_, b) => Array(4).fill(['C', 'G', 'Am', 'F'][b % 4])), chorus2: Array.from({ length: 8 }, (_, b) => Array(4).fill(['F', 'Am', 'Dm', 'G'][b % 4])) };
      const song = orchestrate(fresh('brightPop', `other${i}`, 'C', { structure, chords }));
      const bars = song.songStructure.find((s) => s.name === 'chorus2')!.bars;
      for (const n of sung(song, 'chorus2').filter((x) => x.duration >= 2)) {
        long++;
        const c = parseChord(bars[Math.floor(n.start / 4)]!.chords[Math.floor(n.start % 4)]!);
        expect(c.intervals.map((iv) => (c.root + iv) % 12), `song ${i} beat ${n.start}`).toContain(n.midi % 12);
      }
    }
    expect(long).toBeGreaterThan(5);
  });

  it('choosing melodies adds at most 2 seconds to a song', () => {
    for (const genre of GENRES) {
      const time = (p: GenerateParams) => { const t = performance.now(); const song = orchestrate(p); return { ms: performance.now() - t, song }; };
      const made = time(fresh(genre, 'time'));
      expect(made.ms - time(generatorParams(made.song)).ms, genre).toBeLessThan(2000);
      expect(Object.keys((generatorParams(made.song).params as Record<string, object>)[CHOSEN_MELODIES_PARAM]!)).toContain('chorus');
    }
  });
});
