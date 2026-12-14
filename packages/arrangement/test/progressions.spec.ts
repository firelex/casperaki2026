// The labelled chord progressions, and songs that keep them under their sung sections
// (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md).
import { parseChord, parseKey } from '@casperaki/music-theory';
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { loadChordsVocab } from '../src/chords/data.js';
import { loadProgressions, PROGRESSIONS_PARAM, songProgressions, type SongProgressions } from '../src/chords/progressions.js';
import { freshGenerateParams, generatorContext } from '../src/context.js';
import { generatorParams } from '../src/edits/track-edits.js';
import { orchestrate } from '../src/orchestrate/index.js';
import { SUNG_TYPES } from '../src/vocals/catchy/habits.js';
import { CATCHY_PARAM } from '../src/vocals/catchy/params.js';
import { strategiesFor } from '../src/vocals/catchy/strategy.js';

const fresh = (genre: string, seed = 'p1', key = 'C') => freshGenerateParams({ genre, key, bpm: 120, seed });
const recorded = (song: Song) => (song.generator!.params as { params: Record<string, unknown> }).params[PROGRESSIONS_PARAM] as SongProgressions | undefined;
const bars = (song: Song, name: string) => song.songStructure.find((s) => s.name === name)!.bars.map((b) => [...new Set(b.chords)].join(' '));
const PITCHES: Readonly<Record<string, string>> = { I: 'C', ii: 'Dm', iii: 'Em', III: 'E', IV: 'F', V: 'G', vi: 'Am' };

describe('the progression bank', () => {
  it('holds at least 300 different progressions', () => {
    const all = loadProgressions();
    expect(new Set(all.map((p) => p.bars.join('|'))).size).toBeGreaterThanOrEqual(300);
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
  });

  it('offers at least 12 for every genre, section type and strategy in use, and 20 Dance loops', () => {
    const all = loadProgressions();
    for (const genre of ['brightPop', 'casperakiPop', 'schlager', 'ballad', 'organicVibes', 'latin', 'rock', 'urban']) {
      for (const strategy of strategiesFor(genre)) for (const type of SUNG_TYPES) {
        const n = all.filter((p) => p.genres.includes(genre) && p.sections.includes(type) && p.strategies.includes(strategy)).length;
        expect(n, `${genre} ${strategy} ${type}`).toBeGreaterThanOrEqual(12);
      }
    }
    const loops = all.filter((p) => p.loop && p.genres.includes('edm'));
    expect(loops.length).toBeGreaterThanOrEqual(20);
    for (const l of loops) for (const bar of l.bars) expect(bar).not.toContain(' ');
  });

  it('every numeral is in the vocabulary and every progression has 4 or 8 bars', () => {
    const vocab = loadChordsVocab();
    for (const p of loadProgressions()) {
      expect([4, 8], p.id).toContain(p.bars.length);
      for (const bar of p.bars) {
        expect([1, 2, 4], p.id).toContain(bar.split(' ').length);
        for (const numeral of bar.split(' ')) expect(vocab.romanNumerals[numeral], `${p.id} ${numeral}`).toBeDefined();
      }
    }
  });
});

describe('songs', () => {
  it('sung sections of a fresh song play the progression drawn for them, and regenerate with it', () => {
    let checked = 0;
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const song = orchestrate(fresh('brightPop', seed));
      // Bright pop becomes Bubblegum by chance (2026-12-07), which keeps its own loop (tested below) and draws none.
      if (song.genre === 'casperakiPopBubblegum') continue;
      const p = recorded(song) as Record<string, readonly string[]>;
      if (!p['chorus']!.every((b) => b in PITCHES)) continue;
      checked++;
      const chorus = bars(song, 'chorus1');
      expect(chorus.slice(0, 4)).toEqual(p['chorus']!.slice(0, 4).map((n) => PITCHES[n]));
      expect(orchestrate(generatorParams(song)).songStructure).toEqual(song.songStructure);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('a minor song plays its relative major\'s chords', () => {
    const song = orchestrate(fresh('casperakiPop', 'minor', 'Am'));
    const scale = new Set([0, 2, 4, 5, 7, 9, 11]);
    const roots = song.songStructure.filter((s) => /^(verse|chorus)/.test(s.name)).flatMap((s) => s.bars.flatMap((b) => b.chords.map((c) => parseChord(c).root)));
    expect(roots.filter((r) => scale.has(r)).length / roots.length).toBeGreaterThan(0.8);
    expect(parseKey('Am').mode).toBe('minor');
  });

  it('a fresh Dance song plays one loop in every section', () => {
    const song = orchestrate(fresh('edm'));
    const loop = (recorded(song) as { loop: readonly string[] }).loop;
    expect(loop.length).toBeGreaterThanOrEqual(4);
    const first = bars(song, 'verse1').slice(0, 4);
    for (const s of song.songStructure.filter((s) => s.bars.length >= 4)) expect(bars(song, s.name).slice(0, 4), s.name).toEqual(first);
  });

  it.each(['casperakiPopBubblegum', 'casperakiPopCandidate', 'casperakiTechno'])('%s keeps its own loop', (genre) => {
    expect(songProgressions(generatorContext(fresh(genre)))).toBeUndefined();
  });

  it('a song without the mark draws none', () => {
    const { [CATCHY_PARAM]: _, ...rest } = fresh('brightPop').params as Record<string, unknown>;
    const params = { ...fresh('brightPop'), params: rest };
    expect(songProgressions(generatorContext(params))).toBeUndefined();
    expect(recorded(orchestrate(params))).toBeUndefined();
  });
});
