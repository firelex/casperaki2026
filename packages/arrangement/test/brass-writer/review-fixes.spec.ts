// Findings of the brass writer's final review (2026-12-09), each pinned.
import type { Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { underHeldNote } from './helpers.js';

import { BRASS_WRITER_PARAM } from '../../src/arrangement-polish/brass-writer/index.js';
import { freshParamsOfGenre } from '../../src/context.js';
import { editTrack, generatorParams } from '../../src/edits/track-edits.js';
import { writeMelody } from '../../src/edits/vocal-edits.js';
import { orchestrate } from '../../src/index.js';

/** Brass notes sounding while the lead vocal does, across the whole song (beats from the song's start). */
function overlaps(song: Song): number {
  const spans = (track: string) => {
    let at = 0;
    const out: [number, number][] = [];
    for (const seg of song.songStructure) {
      const arr = song.arrangement[seg.name]!;
      if (arr.instruments[track] !== false && arr.overrides[track]) {
        (arr.overrides[track]!.bars ?? []).forEach((b, i) => {
          for (const [k, evs] of Object.entries(b.notes ?? {})) for (const e of evs as { duration?: number }[]) out.push([at + i * 4 + Number(k), at + i * 4 + Number(k) + (e.duration ?? 0)]);
        });
      }
      at += seg.bars.length * 4;
    }
    return out;
  };
  const vocal = spans('Vocal');
  let n = 0;
  for (const t of ['PopBrass', 'PopBrass Long']) for (const [s, e] of spans(t)) for (const [vs, ve] of vocal) if (vs < e - 1e-9 && ve > s + 1e-9 && !underHeldNote(t, s, vs, ve)) n++;
  return n;
}

describe('brass writer review fixes', () => {
  it('a Latin song whose first chorus groove has no snare, rim, clap or snap still generates, with brass', () => {
    const song = orchestrate(freshParamsOfGenre({ genre: 'latin', key: 'C', bpm: 100, seed: 'rv-3' }));
    expect(song.instrumentDefinitions.some((d) => d.name === 'PopBrass')).toBe(true);
  }, 60_000);

  it('brass added to an older song (no follow-melody mark) is re-written when the melody changes', () => {
    const fresh = freshParamsOfGenre({ genre: 'brightPop', key: 'C', bpm: 118, seed: 'rf-1' });
    const inner = { ...(fresh.params ?? {}) } as Record<string, unknown>;
    delete inner['followMelody'];
    const song = orchestrate({ ...fresh, params: inner });
    const sections = song.songStructure.map((s) => s.name);
    const withBrass = editTrack(song, { kind: 'addTrack', family: 'popBrass', segments: sections }).song;
    expect(overlaps(withBrass)).toBe(0);
    expect(overlaps(writeMelody(withBrass))).toBe(0);
  }, 120_000);

  it('brass can be added again to an older song whose earlier single brass track was removed', () => {
    const song = orchestrate(freshParamsOfGenre({ genre: 'brightPop', key: 'C', bpm: 118, seed: 'rf-2' }));
    const params = generatorParams(song);
    const old = orchestrate({ ...params, params: { ...(params.params ?? {}), trackEdits: [{ kind: 'addTrack', track: 'PopBrass', family: 'popBrass', soundId: '1daa495acf694801', segments: ['chorus1'] }] } });
    // the user removed the track: the song no longer has it, its recorded edit stays
    const removed = {
      ...old,
      instrumentDefinitions: old.instrumentDefinitions.filter((d) => d.name !== 'PopBrass'),
      arrangement: Object.fromEntries(Object.entries(old.arrangement).map(([k, a]) => [k, { ...a, instruments: Object.fromEntries(Object.entries(a.instruments).filter(([t]) => t !== 'PopBrass')), overrides: Object.fromEntries(Object.entries(a.overrides).filter(([t]) => t !== 'PopBrass')) }])),
    } as Song;
    const { song: again } = editTrack(removed, { kind: 'addTrack', family: 'popBrass', segments: ['chorus1'] });
    expect(again.instrumentDefinitions.some((d) => d.instrumentGroup === 'popBrass')).toBe(true);
    expect(() => orchestrate(generatorParams(again))).not.toThrow();
    expect(generatorParams(again).params?.[BRASS_WRITER_PARAM]).toBeUndefined();
  }, 120_000);
});

describe('the parts written before the brass writer', () => {
  it("leave out a marked song's brass lanes (the writer fills them later), so thin sections never pick empty brass", async () => {
    const { createRng } = await import('@casperaki/music-theory');
    const { generateChords, generatePatterns, generateSongStructure, selectInstruments } = await import('../../src/index.js');
    const params = { genre: 'latin', key: 'C', bpm: 100, seed: 'pw-1', params: { brassWriter: true } };
    const ctx = { rng: createRng(params.seed), params, timeSignature: '4/4' };
    const structure = generateChords(ctx, generateSongStructure(ctx));
    const selection = selectInstruments(ctx, structure);
    expect(selection.instruments.some((i) => i.family === 'popBrass')).toBe(true);
    const withBrass = { ...selection, segments: selection.segments.map((s) => ({ ...s, activeLanes: [...s.activeLanes, 'PopBrass', 'PopBrass Long'] })) };
    for (const seg of generatePatterns(ctx, structure, withBrass).segments) {
      expect(Object.keys(seg.lanes)).not.toContain('PopBrass');
      expect(Object.keys(seg.lanes)).not.toContain('PopBrass Long');
    }
  });
});
