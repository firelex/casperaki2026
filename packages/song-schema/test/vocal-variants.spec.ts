import { describe, expect, it } from 'vitest';

import { dryVocals, isTighteningOn, parseSong, takeOutputAsHeard, vocalSwitchesAvailable, type AIArtifact, type Song } from '../src/index.js';

// docs/superpowers/specs/2026-12-05-vocal-render-design.md: a sung take's dry and loose versions, the saved
// Tightening switch and the listening-only Dry switch.
const base = {
  key: 'C major',
  bpm: 118,
  songStructure: [{ name: 'verse1', bars: [{ chords: ['C'] }, { chords: ['F'] }] }],
  arrangement: {},
};

const out = (c: string) => ({ uri: `vocal-take:${c.repeat(64)}.ogg`, sha256: c.repeat(64), durationSeconds: 4.4 });

const take = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'soulx:verse1:Vocal',
  kind: 'soulx-vocal',
  modelId: 'soulx-singer',
  modelVersion: '1',
  conditioning: { hashes: ['f'.repeat(64)] },
  output: out('a'),
  attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' },
  ...over,
});

const ALL = { dry: out('b'), loose: out('c'), looseDry: out('d') };
const songWith = (extra: Record<string, unknown>, ...artifacts: unknown[]): Song => parseSong({ ...base, ...extra, aiArtifacts: artifacts });
const art = (s: Song): AIArtifact => s.aiArtifacts[0]!;

describe('vocal take variants', () => {
  it('old songs parse and have tightening on', () => {
    const s = songWith({}, take());
    expect(isTighteningOn(s)).toBe(true);
    expect(s.vocals).toBeUndefined();
    expect(isTighteningOn(songWith({ vocals: { tightening: false } }))).toBe(false);
  });

  it('a take with versions has its dry one, and loose and looseDry come together', () => {
    expect(() => songWith({}, take({ variants: { loose: out('c'), looseDry: out('d') } }))).toThrow(/dry/u);
    expect(() => songWith({}, take({ variants: { dry: out('b'), loose: out('c') } }))).toThrow(/loose/u);
    expect(() => songWith({}, take({ variants: { dry: out('b'), looseDry: out('d') } }))).toThrow(/loose/u);
  });

  it('variants on a non-soulx artifact are refused', () => {
    expect(() => songWith({}, take({ kind: 'yue2-vocal', variants: ALL }))).toThrow(/variants/u);
    expect(() => songWith({}, take({ variants: { wet: out('e') } }))).toThrow();
  });

  const rows: [string, boolean, boolean, Record<string, unknown> | undefined, string][] = [
    ['tight wet', true, false, ALL, 'a'],
    ['tight dry', true, true, ALL, 'b'],
    ['loose wet', false, false, ALL, 'c'],
    ['loose dry', false, true, ALL, 'd'],
    ['old take, tight wet', true, false, undefined, 'a'],
    ['old take, tight dry', true, true, undefined, 'a'],
    ['old take, loose wet', false, false, undefined, 'a'],
    ['old take, loose dry', false, true, undefined, 'a'],
  ];
  for (const [name, tightening, dry, variants, want] of rows) {
    it(`takeOutputAsHeard: ${name}`, () => {
      const s = songWith({ vocals: { tightening } }, take(variants ? { variants } : {}));
      expect(takeOutputAsHeard(s, art(s), { dry }).sha256).toBe(want.repeat(64));
    });
  }

  it('an untightened genre take (only dry) plays dry with tightening off', () => {
    const s = songWith({ vocals: { tightening: false } }, take({ variants: { dry: out('b') } }));
    expect(takeOutputAsHeard(s, art(s), { dry: true }).sha256).toBe('b'.repeat(64));
    expect(takeOutputAsHeard(s, art(s), { dry: false }).sha256).toBe('a'.repeat(64));
  });

  it('switches unavailable on old takes', () => {
    expect(vocalSwitchesAvailable(songWith({}, take()))).toEqual({ tightening: false, dry: false });
  });

  it('switches available when one lead take has variants', () => {
    const second = take({ id: 'soulx:chorus1:Vocal', variants: { dry: out('b') } });
    expect(vocalSwitchesAvailable(songWith({}, take(), second))).toEqual({ tightening: false, dry: true });
    expect(vocalSwitchesAvailable(songWith({}, take(), take({ id: 'x', variants: ALL })))).toEqual({ tightening: true, dry: true });
    // A muted take or a backing take does not count.
    expect(vocalSwitchesAvailable(songWith({}, take({ variants: ALL, muted: true })))).toEqual({ tightening: false, dry: false });
    const backing = take({ attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Backing vocals 1' }, variants: ALL });
    expect(vocalSwitchesAvailable(songWith({}, backing))).toEqual({ tightening: false, dry: false });
  });

  it('dryVocals: the takes their dry version, without variants; vocal FX artifacts gone; other artifacts kept', () => {
    const fxArt = {
      id: 'vocal-fx:verse1:x', kind: 'vocal-fx', modelId: 'fx', modelVersion: '1', conditioning: { hashes: ['a'.repeat(64)] },
      output: out('e'), attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' },
      vocalFx: { effect: 'hardTune', mode: 'replace', startSec: 1, endSec: 2, words: 'w', reason: 'r' },
    };
    const s = songWith({}, take({ variants: ALL }), take({ id: 'old' }), fxArt);
    const d = dryVocals(s);
    expect(d.aiArtifacts.map((a) => a.id)).toEqual(['soulx:verse1:Vocal', 'old']);
    expect(d.aiArtifacts[0]!.output.sha256).toBe('b'.repeat(64));
    expect(d.aiArtifacts[0]!.variants).toBeUndefined();
    expect(d.aiArtifacts[1]!.output.sha256).toBe('a'.repeat(64));
    expect(dryVocals({ ...s, vocals: { tightening: false } }).aiArtifacts[0]!.output.sha256).toBe('d'.repeat(64));
  });
});
