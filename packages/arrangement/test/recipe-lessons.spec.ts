// Lessons from the owner's feedback, kept in the recipe and the fill vocabulary for songs made since (owner 2026-12-03:
// "make sure that the final fill for the chorus we agreed on is part of the library of fills, and also anything else
// learned from feedback").
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { figureFill } from '../src/arrangement-polish/fill-vocabulary.js';
import { freshGenerateParams, orchestrate, RECIPE_LESSONS_PARAM } from '../src/index.js';

// The chorus fill of "Casper Pop – new arrangement" (reference-songs/casper-pop-new-arrangement-12-no-bridge-claps).
const APPROVED_CHORUS_FILL = { clap: '----------------0000000000000000', snareDrum2: '----------------00x0000000000000' };

const made = (seed: string) => orchestrate(freshGenerateParams({ genre: 'casperakiPop', key: 'E', bpm: 120, seed }));
const named = (song: ReturnType<typeof orchestrate>, type: string) => song.songStructure.map((s) => s.name).filter((n) => n.startsWith(type));

describe('the ghost push figure (the approved chorus fill)', () => {
  it('draws the approved fill, and other off-16ths now and then', () => {
    const fills = Array.from({ length: 40 }, (_, i) => figureFill(createRng(`ghost-${i}`), 'electronic', 'ghostPush', 2));
    expect(fills).toContainEqual(APPROVED_CHORUS_FILL);
    expect(fills.some((f) => f.snareDrum2 === '----------------000000x000000000')).toBe(true);
    for (const f of fills) expect(f.clap).toBe(APPROVED_CHORUS_FILL.clap);
  });

  it('fits a half-beat window', () => {
    expect(figureFill(createRng('short'), 'electronic', 'ghostPush', 0.5)).toEqual({ clap: '-'.repeat(28) + '0000', snareDrum2: '-'.repeat(28) + '00x0' });
  });
});

describe('Casperaki Pop lessons in fresh songs', () => {
  const songs = ['a', 'b', 'c', 'd'].map((s) => made(`lessons-${s}`));

  it('every chorus plays the approved mid fill', () => {
    for (const song of songs) {
      for (const c of named(song, 'chorus')) expect(song.arrangement[c]!.fills?.Drums?.patterns?.patternMiddleOfSegment).toEqual(APPROVED_CHORUS_FILL);
    }
  });

  it('the bridge has no clap fills, and its bass holds a note a bar', () => {
    const withBridge = songs.filter((s) => named(s, 'bridge').length > 0);
    expect(withBridge.length).toBeGreaterThan(0);
    for (const song of withBridge) {
      for (const b of named(song, 'bridge')) {
        const patterns = song.arrangement[b]!.fills?.Drums?.patterns ?? {};
        expect(Object.keys(patterns).filter((k) => k !== 'patternEndOfSegment')).toEqual([]);
        for (const bar of song.arrangement[b]!.overrides.Bass?.bars ?? []) {
          const events = Object.entries(bar.notes).flatMap(([p, es]) => es.map((e) => [Number(p), (e as { duration?: number }).duration] as const));
          if (events.length > 0) expect(events).toEqual([[0, 4]]);
        }
      }
    }
  });

  it('songs made before (no mark) regenerate as they were', () => {
    const params = freshGenerateParams({ genre: 'casperakiPop', key: 'E', bpm: 120, seed: 'lessons-a' });
    const { [RECIPE_LESSONS_PARAM]: _mark, ...before } = params.params!;
    const old = orchestrate({ ...params, params: before });
    const mid = named(old, 'chorus').map((c) => old.arrangement[c]!.fills?.Drums?.patterns?.patternMiddleOfSegment);
    expect(mid.every((m) => JSON.stringify(m) === JSON.stringify(APPROVED_CHORUS_FILL))).toBe(false);
  });
});
