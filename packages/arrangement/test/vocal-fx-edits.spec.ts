// Add vocal FX (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, section 2): patches applied to a song, ticked on
// and off by hand, and left alone when a take is muted.
import { VOCAL_FX_KIND, vocalFxOf } from '@casperaki/song-schema';
import { describe, expect, it } from 'vitest';

import {
  applySungVocals,
  applyVocalFx,
  orchestrate,
  setTakesMuted,
  setVocalFxOn,
  sungSections,
  type SungTake,
  type VocalFxResult,
} from '../src/index.js';

const base = orchestrate({ genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' });
const [s1, s2] = sungSections(base).map((s) => s.name) as [string, string];
const sha = (c: string) => c.repeat(64);
const take = (segment: string, n: string): SungTake => ({
  segment, track: 'Vocal', kind: 'soulx-vocal', sha256: sha(n), durationSeconds: 8, modelId: 'soulx', modelVersion: 'v1', seed: 1,
});
const sung = applySungVocals(base, { melody: {}, takes: [take(s1, 'a'), take(s2, 'b')] });
const patch = (segment: string, takeN: string, n: string, on: boolean) => ({
  segment, sha256: sha(n), durationSeconds: 1.5, takeSha256: sha(takeN), on,
  fx: { effect: 'hardTune' as const, mode: 'replace' as const, startSec: 1, endSec: 2, words: 'la', reason: 'because' },
});
const result = (...patches: ReturnType<typeof patch>[]): VocalFxResult => ({ patches, dropped: [] });

describe('applyVocalFx', () => {
  it('replaces earlier vocal-fx artifacts', () => {
    const once = applyVocalFx(sung, result(patch(s1, 'a', 'c', true)));
    expect(vocalFxOf(once).map((a) => a.id)).toEqual([`vocal-fx:${s1}:hardTune:cccccccc`]);
    const twice = applyVocalFx(once, result(patch(s2, 'b', 'd', true)));
    expect(vocalFxOf(twice).map((a) => a.id)).toEqual([`vocal-fx:${s2}:hardTune:dddddddd`]);
    const a = vocalFxOf(twice)[0]!;
    expect(a).toMatchObject({
      kind: VOCAL_FX_KIND, modelId: 'casperaki-vocal-fx', modelVersion: '1',
      output: { uri: `vocal-take:${sha('d')}.ogg`, sha256: sha('d'), durationSeconds: 1.5 },
      conditioning: { hashes: [sha('b')] },
    });
    expect(a.muted).toBeUndefined();
    expect(twice.aiArtifacts.filter((x) => x.kind !== VOCAL_FX_KIND)).toEqual(sung.aiArtifacts);
  });

  it('mutes patches with on:false', () => {
    const out = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const [x, y] = vocalFxOf(out);
    expect(x!.muted).toBeUndefined();
    expect(y!.muted).toBe(true);
  });
});

describe('setVocalFxOn', () => {
  const fx = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
  const [idA, idB] = vocalFxOf(fx).map((a) => a.id) as [string, string];

  it('ticks exactly the given ids', () => {
    const out = setVocalFxOn(fx, [idB]);
    expect(vocalFxOf(out).map((a) => [a.id, a.muted === true])).toEqual([[idA, true], [idB, false]]);
    expect(vocalFxOf(setVocalFxOn(out, [])).every((a) => a.muted === true)).toBe(true);
  });

  it('throws on an unknown id', () => {
    expect(() => setVocalFxOn(fx, ['vocal-fx:nope'])).toThrow(/vocal-fx:nope/u);
    const takeId = sung.aiArtifacts.find((a) => a.kind === 'soulx-vocal')!.id;
    expect(() => setVocalFxOn(fx, [takeId])).toThrow(takeId);
  });
});

describe('setTakesMuted', () => {
  it('leaves vocal-fx muted flags as they were', () => {
    const fx = applyVocalFx(sung, result(patch(s1, 'a', 'c', true), patch(s2, 'b', 'd', false)));
    const before = vocalFxOf(fx);
    const muted = setTakesMuted(fx, 'Vocal', s1, true);
    expect(vocalFxOf(muted)).toEqual(before);
    expect(muted.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === s1)!.muted).toBe(true);
    expect(vocalFxOf(setTakesMuted(muted, 'Vocal', s1, false))).toEqual(before);
  });
});
