// Lessons from the owner's feedback as small random nudges, for songs made since (owner 2026-12-03: "work the rest into
// the automatic, but keeping it random ... I'm just asking for small adjustments").
import { createRng } from '@casperaki/music-theory';
import { FOUR_FOUR } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { figureFill } from '../src/arrangement-polish/fill-vocabulary.js';
import { applyRapLyrics, freshGenerateParams, orchestrate, RECIPE_LESSONS_PARAM } from '../src/index.js';

// The chorus fill of "Casper Pop – new arrangement" (reference-songs/casper-pop-new-arrangement-12-no-bridge-claps).
const APPROVED_CHORUS_FILL = { clap: '----------------0000000000000000', snareDrum2: '----------------00x0000000000000' };

const params = (seed: string) => freshGenerateParams({ genre: 'casperakiPop', key: 'E', bpm: 120, seed });
const named = (song: ReturnType<typeof orchestrate>, type: string) => song.songStructure.map((s) => s.name).filter((n) => n.startsWith(type));
const fillsOf = (song: ReturnType<typeof orchestrate>, sec: string) => (song.arrangement[sec]!.fills?.Drums?.patterns ?? {}) as Record<string, Record<string, string>>;
const heldBass = (song: ReturnType<typeof orchestrate>, sec: string) =>
  (song.arrangement[sec]!.overrides.Bass?.bars ?? []).every((bar) => {
    const events = Object.entries(bar.notes).flatMap(([p, es]) => es.map((e) => [Number(p), (e as { duration?: number }).duration] as const));
    return events.length === 0 || JSON.stringify(events) === JSON.stringify([[0, 4]]);
  });

describe('the ghost push figure (the approved chorus fill) in the fill vocabulary', () => {
  it('draws the approved fill, and other off-16ths now and then', () => {
    const fills = Array.from({ length: 40 }, (_, i) => figureFill(FOUR_FOUR, createRng(`ghost-${i}`), 'electronic', 'ghostPush', 2));
    expect(fills).toContainEqual(APPROVED_CHORUS_FILL);
    expect(fills.some((f) => f.snareDrum2 === '----------------000000x000000000')).toBe(true);
  });

  it('fits a half-beat window', () => {
    expect(figureFill(FOUR_FOUR, createRng('short'), 'electronic', 'ghostPush', 0.5)).toEqual({ clap: '-'.repeat(28) + '0000', snareDrum2: '-'.repeat(28) + '00x0' });
  });
});

describe('Casperaki Pop lessons in fresh songs: nudges, not rules', () => {
  const songs = Array.from({ length: 16 }, (_, i) => orchestrate(params(`lessons-${i}`)));
  const bridges = songs.flatMap((song) => named(song, 'bridge').map((b) => ({ song, b })));

  it('some bridges hold their bass notes, not all', () => {
    const held = bridges.filter(({ song, b }) => heldBass(song, b)).length;
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThan(bridges.length);
  });

  it('bridges have fewer fills, still some', () => {
    const counts = bridges.map(({ song, b }) => Object.keys(fillsOf(song, b)).filter((k) => k !== 'patternEndOfSegment').length);
    expect(counts.some((n) => n === 0)).toBe(true);
    expect(counts.some((n) => n > 0)).toBe(true);
  });

  it('every chorus plays the first chorus\'s fills; songs draw different ones', () => {
    const firsts = new Set<string>();
    for (const song of songs) {
      const [first, ...rest] = named(song, 'chorus').map((c) => fillsOf(song, c));
      if (first?.patternMiddleOfSegment) firsts.add(JSON.stringify(first.patternMiddleOfSegment));
      for (const r of rest) for (const [slot, grids] of Object.entries(r)) if (first?.[slot]) expect(grids).toEqual(first[slot]);
    }
    expect(firsts.size).toBeGreaterThan(3);
  });

  it('songs made before (no mark) regenerate as they were', () => {
    const p = params('lessons-0');
    const { [RECIPE_LESSONS_PARAM]: _mark, ...before } = p.params!;
    const old = orchestrate({ ...p, params: before });
    const fresh = songs[0]!;
    // The mark changes only what the lessons touch: verse drums and the song's sections are the same.
    expect(old.songStructure).toEqual(fresh.songStructure);
    const verse = named(old, 'verse')[0]!;
    expect(old.arrangement[verse]!.overrides.Drums).toEqual(fresh.arrangement[verse]!.overrides.Drums);
  });
});

describe('rap words nudge the section\'s drums now and then', () => {
  it('changes only the rapped section\'s drums and bass, in some songs', () => {
    let changed = 0;
    for (let i = 0; i < 8; i++) {
      const song = orchestrate(params(`rap-${i}`));
      const verse = named(song, 'verse')[1] ?? named(song, 'verse')[0]!;
      const rapped = applyRapLyrics(song, { [verse]: ['line one', 'line two'] });
      for (const s of song.songStructure.map((x) => x.name)) {
        if (s === verse) continue;
        expect(rapped.arrangement[s]).toEqual(song.arrangement[s]);
      }
      if (JSON.stringify(rapped.arrangement[verse]!.overrides.Drums) !== JSON.stringify(song.arrangement[verse]!.overrides.Drums)
        || JSON.stringify(rapped.arrangement[verse]!.fills) !== JSON.stringify(song.arrangement[verse]!.fills)) changed++;
      // Writing the same section's words again changes nothing more.
      expect(applyRapLyrics(rapped, { [verse]: ['line three'] }).arrangement).toEqual(rapped.arrangement);
    }
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(8);
  });
});
