// The dropout (docs/superpowers/plans/2026-12-01-rap-fx.md, Task R4): a vocal-fx artifact of mode band, lowered by the
// adapter as volume automation (signalProcessors.<instrument>.volume[], dB offsets the engine multiplies into the lane
// before its mute, solo and Pro-mode trim) on every instrument that is not a vocal lane, from the word to the next
// section, with 10 ms fades; combined with the fades a lane already has, never above them.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isVocalLane, SongSchema, sectionStartSec, vocalTakeFingerprint, type Sha256, type Song } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import { DROPOUT_FADE_SEC, ENGINE_BLOCK_FRAMES, ENGINE_BLOCK_SEC, ENGINE_SAMPLE_RATE, evalVolumeDb, SILENT_DB } from '../src/dropouts.js';
import { toEngineFixture } from '../src/index.js';

const GOLDEN = resolve(dirname(fileURLToPath(import.meta.url)), '../../arrangement/test/fixtures/golden/orchestrate/brightPop/brightPop-vertical-slice.song.json');
const base = (): Song => SongSchema.parse(JSON.parse(readFileSync(GOLDEN, 'utf8')));
const SONG = base();
const PRE = 'preChorus1';
const NEXT = 'chorus1';
const fp = (segment: string, track = 'Vocal') => vocalTakeFingerprint(SONG, segment, track);
const take = (segment: string, track = 'Vocal', kind: 'soulx-vocal' | 'ace-step-conditioned' = 'soulx-vocal') => ({
  id: `take-${segment}-${track}`, kind, modelId: 'soulx-singer', modelVersion: 'steps-32', seed: 1,
  conditioning: { hashes: [fp(segment, track) as Sha256] }, output: { uri: `vocal-take:${fp(segment, track)}.ogg`, sha256: fp(segment, track), durationSeconds: 18 },
  attachedTo: { scope: 'segment' as const, segment, instrument: track },
});
const S = sectionStartSec(SONG, PRE);
const E = sectionStartSec(SONG, NEXT);
const WORD = 14.006; // seconds from PRE's start
const dropout = (over: Record<string, unknown> = {}) => ({
  id: `vocal-fx:${PRE}:dropout:x`, kind: 'vocal-fx', modelId: 'casperaki-vocal-fx', modelVersion: '1',
  conditioning: { hashes: [fp(PRE) as Sha256] },
  attachedTo: { scope: 'segment' as const, segment: PRE, instrument: 'Vocal' },
  vocalFx: { effect: 'dropout' as const, mode: 'band' as const, startSec: WORD, endSec: E - S, words: 'home', reason: 'r' },
  ...over,
});
const withArtifacts = (song: Song, artifacts: unknown[]): Song => SongSchema.parse({ ...song, aiArtifacts: artifacts });
const lower = (song: Song) => toEngineFixture(song, { brainHash: 'x', generatorParams: {}, vocalTakesDir: '/t' });
type Fixture = ReturnType<typeof lower>;
const instruments = (f: Fixture) => f.instruments.map((i) => i.json as { name: string; type: string });
/** A lane's volume automation as absolute song points, in the order the engine reads them (segment by segment). */
const curveOf = (song: Song, f: Fixture, name: string) =>
  song.songStructure.flatMap((seg) => {
    const block = (f.songJson.arrangement as Record<string, { signalProcessors: Record<string, { volume?: { pointInSeconds: number; value: number; pointIn32ndNotes: number }[] }> }>)[seg.name]!.signalProcessors[name];
    return (block?.volume ?? []).map((p) => ({ t: sectionStartSec(song, seg.name) + p.pointInSeconds, db: p.value, n32: p.pointIn32ndNotes }));
  });
const NOT_REACHED = new Set(['transitionSample']);

describe('a playing dropout', () => {
  const song = withArtifacts(SONG, [take(PRE), take(PRE, 'Backing vocals 1'), dropout()]);
  const f = lower(song);
  const band = instruments(f).filter((j) => !NOT_REACHED.has(j.type) && !isVocalLane(song, j.name));

  it('lowers every instrument that is not a vocal lane: silent over the span, 10 ms fades, full again one engine block before the next section', () => {
    expect(DROPOUT_FADE_SEC).toBe(0.01);
    // the engine holds a lane's gain per 128-frame block, evaluated at the block's start (Render.h blockSize,
    // sampleRate): full one block before the downbeat, the downbeat's block plays at full level
    expect([ENGINE_BLOCK_FRAMES, ENGINE_SAMPLE_RATE]).toEqual([128, 44100]);
    expect(ENGINE_BLOCK_SEC).toBeCloseTo(128 / 44100, 12);
    const B = ENGINE_BLOCK_SEC;
    expect(band.length).toBeGreaterThan(3);
    expect(band.map((j) => j.name)).toContain('Drums');
    const s = S + WORD;
    for (const j of band) {
      const c = curveOf(song, f, j.name);
      expect(c.map((p) => p.db), j.name).toEqual([0, SILENT_DB, SILENT_DB, 0]);
      const ts = c.map((p) => p.t);
      [s - 0.01, s, E - B - 0.01, E - B].forEach((t, i) => expect(ts[i]).toBeCloseTo(t, 9));
      // pointIn32ndNotes matches pointInSeconds at the song's tempo (all four in the section before the chorus)
      for (const p of c) expect(p.n32).toBeCloseTo(((p.t - S) * song.bpm * 8) / 60, 6);
      expect(evalVolumeDb(c, E - B)).toBe(0);
      expect(evalVolumeDb(c, s + 0.5)).toBe(SILENT_DB);
      expect(evalVolumeDb(c, s - 0.5)).toBe(0);
      expect(evalVolumeDb(c, E + 0.5)).toBe(0);
    }
  });

  it('leaves the vocal lanes (the lead, its wet lane, the backings) alone, and the transition instruments it cannot reach', () => {
    const vocal = instruments(f).filter((j) => isVocalLane(song, j.name));
    expect(vocal.map((j) => j.name).sort()).toEqual(['Backing vocals 1 wet', 'Vocal wet']);
    for (const j of [...vocal, ...instruments(f).filter((j) => NOT_REACHED.has(j.type))]) expect(curveOf(song, f, j.name), j.name).toEqual([]);
    expect(f.diagnostics.some((d) => /dropout/iu.test(d.message) && /transition/iu.test(d.message))).toBe(true);
  });

  it('a dropout that does not play (unticked, its take muted or re-sung) lowers nothing', () => {
    const plain = lower(withArtifacts(SONG, [take(PRE), take(PRE, 'Backing vocals 1')]));
    const unticked = lower(withArtifacts(SONG, [take(PRE), take(PRE, 'Backing vocals 1'), dropout({ muted: true })]));
    expect(unticked.songJson.arrangement).toEqual(plain.songJson.arrangement);
    const resung = lower(withArtifacts(SONG, [take(PRE), take(PRE, 'Backing vocals 1'), dropout({ conditioning: { hashes: ['e'.repeat(64)] } })]));
    expect(resung.songJson.arrangement).toEqual(plain.songJson.arrangement);
    const mutedTake = lower(withArtifacts(SONG, [{ ...take(PRE), muted: true }, dropout()]));
    expect(curveOf(SONG, mutedTake, 'Drums')).toEqual([]);
  });

  it('a dropout on the rap leaves the rap lane alone too', () => {
    const rapSong = withArtifacts(SONG, [take(PRE, 'Rap', 'ace-step-conditioned'), dropout({ attachedTo: { scope: 'segment', segment: PRE, instrument: 'Rap' }, conditioning: { hashes: [fp(PRE, 'Rap') as Sha256] } })]);
    const rf = lower(rapSong);
    expect(instruments(rf).map((j) => j.name)).toContain('Rap');
    expect(curveOf(rapSong, rf, 'Rap')).toEqual([]);
    expect(curveOf(rapSong, rf, 'Drums').map((p) => p.db)).toEqual([0, SILENT_DB, SILENT_DB, 0]);
  });
});

describe('a dropout combined with the fades a lane already has: it only lowers', () => {
  const withSp = (sp: Record<string, Record<string, { type: string }>>): Song => {
    const s = base();
    const arrangement = structuredClone(s.arrangement) as Record<string, { signalProcessors: Record<string, unknown> }>;
    for (const [seg, blocks] of Object.entries(sp)) arrangement[seg]!.signalProcessors = { ...arrangement[seg]!.signalProcessors, ...blocks };
    return SongSchema.parse({ ...s, arrangement });
  };

  it('a fade-out held from an earlier section stays at its level: the dropout is added onto it, never raising it', () => {
    const faded = withSp({ verse2: { Drums: { type: 'fadeOut' } } });
    const before = curveOf(faded, lower(withArtifacts(faded, [take(PRE)])), 'Drums');
    expect(before.map((p) => p.db)).toEqual([0, -25]);
    const c = curveOf(faded, lower(withArtifacts(faded, [take(PRE), dropout()])), 'Drums');
    expect(c.map((p) => p.db)).toEqual([0, -25, -25, SILENT_DB, SILENT_DB, -25]);
    // after the dropout the held -25 dB holds on, as before it
    expect(evalVolumeDb(c, E + 30)).toBe(-25);
  });

  it('a fade in the same section: equal outside the span and its fades, silent inside, never above the fade', () => {
    const faded = withSp({ [PRE]: { Drums: { type: 'fadeOut' } } });
    const fade = curveOf(faded, lower(withArtifacts(faded, [take(PRE)])), 'Drums');
    const c = curveOf(faded, lower(withArtifacts(faded, [take(PRE), dropout()])), 'Drums');
    const s = S + WORD;
    for (let t = S - 1; t <= E + 1; t += 0.001) {
      const was = evalVolumeDb(fade, t);
      const now = evalVolumeDb(c, t);
      expect(now).toBeLessThanOrEqual(was + 1e-9);
      if (t < s - 0.01 - 1e-9 || t > E + 1e-9) expect(now).toBeCloseTo(was, 6);
      if (t > s + 1e-9 && t < E - ENGINE_BLOCK_SEC - 0.01 - 1e-9) expect(now).toBe(SILENT_DB);
    }
  });

  it('a section\'s low-pass block keeps its filter beside the dropout\'s volume', () => {
    const lp = withSp({ [PRE]: { Drums: { type: 'lowPassFilter1000SweepUp' } } });
    const f = lower(withArtifacts(lp, [take(PRE), dropout()]));
    const block = (f.songJson.arrangement as Record<string, { signalProcessors: Record<string, { type: string; lowPassFilter?: unknown[]; volume?: unknown[] }> }>)[PRE]!.signalProcessors.Drums!;
    expect(block.type).toBe('lowPassFilter1000SweepUp');
    expect(block.lowPassFilter).toHaveLength(2);
    expect(block.volume).toHaveLength(4);
  });

  // The engine side (Mixer.h: lane automation first, then the group's mute, solo and trim ramp) is proved by
  // scripts/vocal-fx-dropout-check.mjs: drums muted in Pro mode stay at -120 dBFS with a dropout over them.
  it('writes no Pro-mode lane override (mute, solo and trim stay the engine\'s own gain, applied after the automation)', () => {
    const f = lower(withArtifacts(SONG, [take(PRE), dropout()]));
    expect(JSON.stringify(f.songJson)).not.toMatch(/laneOverrides/u);
  });
});
