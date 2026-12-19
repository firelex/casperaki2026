import { describe, expect, it } from 'vitest';

import type { EngineEvents } from '../src/audio/resolveNotes';
import { mixSnapshot } from '../src/editor/mixSnapshot';
import { levelsBySection, partsOf } from '../src/editor/songFacts';

// 120 bpm: a bar is 2 s; bins of 1 s, so two bins a bar.
const sections = [
  { name: 'verse1', startBar: 0, bars: 1 },
  { name: 'chorus1', startBar: 1, bars: 1 },
];
const unmoved = { measured: {}, now: {} };
const meters = (rms: number[][], peaks = rms) => ({
  names: ['Bass', 'Vocal', 'Vocal wet'],
  binSec: 1,
  done: true,
  peaks: peaks.map((p) => new Float32Array(p)),
  rms: rms.map((p) => new Float32Array(p)),
});

describe('levelsBySection', () => {
  it('gives each track its average and peak level per section, silent sections as null', () => {
    const levels = levelsBySection(meters([[0.1, 0.1, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], [[0.5, 0.2, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]), sections, 120, 4, unmoved);
    expect(levels.find((t) => t.track === 'Bass')!.sections).toEqual([
      { section: 'verse1', rmsDb: -20, peakDb: -6 },
      { section: 'chorus1', rmsDb: null, peakDb: null },
    ]);
  });

  it("adds a vocal track's dry and wet lanes up as one track", () => {
    const levels = levelsBySection(meters([[0, 0, 0, 0], [0, 0, 0.3, 0.3], [0, 0, 0.4, 0.4]]), sections, 120, 4, unmoved);
    expect(levels.map((t) => t.track)).toEqual(['Bass', 'Vocal']);
    expect(levels[1]!.sections[1]!.rmsDb).toBe(-6); // sqrt(0.3² + 0.4²) = 0.5
  });

  it('moves each lane by what its fader moved since the measurement', () => {
    const m = meters([[0.1, 0.1, 0, 0], [0.1, 0.1, 0, 0], [0, 0, 0.1, 0.1]]);
    const levels = levelsBySection(m, sections, 120, 4, { measured: { Bass: { volumeDb: -2 } }, now: { Bass: { volumeDb: 1 }, 'Vocal wet': { volumeDb: -6 } } });
    expect(levels.map((t) => t.sections.map((s) => s.rmsDb))).toEqual([[-17, null], [-20, -26]]);
  });

  it('refuses levels that are still being measured', () => {
    expect(() => levelsBySection({ ...meters([[0], [0], [0]]), done: false }, sections, 120, 4, unmoved)).toThrow(/not finished/u);
  });
});

describe('partsOf', () => {
  it("puts the engine's tracks together per song track, and leaves out empty ones", () => {
    const note = (track: string, start: number) => ({ track, pitch: 40, start, length: 0.5, velocity: 90 });
    const events: EngineEvents = {
      tempo: 120,
      tracks: [
        { name: 'Bass-long', notes: [note('Bass-long', 4)], hits: [] },
        { name: 'Bass-short', notes: [note('Bass-short', 0)], hits: [] },
        { name: 'Drums', notes: [], hits: [{ drum: 'bassDrum1', start: 0, velocity: 100 }] },
      ],
    };
    expect(partsOf(events, ['Bass', 'Drums', 'Pad'])).toEqual([
      { track: 'Bass', notes: [[0, 0.5, 40], [4, 0.5, 40]], hits: [] },
      { track: 'Drums', notes: [], hits: [['bassDrum1', 0]] },
    ]);
  });
});

describe('strummed guitars', () => {
  it('are sent as strokes: their engine notes are sample numbers, not pitches', () => {
    const n = (track: string, pitch: number) => ({ track, pitch, start: 0, length: 1, velocity: 90 });
    const events: EngineEvents = { tempo: 120, tracks: [
      { name: 'Guitar(strums)', notes: [n('Guitar(strums)', 54)], hits: [] },
      { name: 'Guitar(fret noises)', notes: [n('Guitar(fret noises)', 48)], hits: [] },
    ] };
    expect(partsOf(events, ['Guitar'])).toEqual([{ track: 'Guitar', notes: [], hits: [['chord strum', 0]] }]);
  });
});

describe('mixSnapshot', () => {
  const plugin = (factory: string, params: number[]) => ({ factory, params });
  const standard = [{ bus: 'synths', plugins: [plugin('makeHuge', [0.5, 0.2])] }];
  const mix = (extra: { factory: string; params: number[] }[]) => ({
    mixEnabled: true,
    genre: 'organicVibes',
    lanes: [],
    config: { constants: { masterVolumeDb: 0 }, rackChains: [{ bus: 'synths', plugins: [...standard[0]!.plugins, ...extra] }], typeToFxGroup: {} },
  });

  it("shows a plugin the song's style adds to a bus, which Pro mode cannot change", () => {
    const s = mixSnapshot(mix([plugin('makeBeatFlanger', [0.45, 0.5, 0.5, 0.55, 0.25])]), { lanes: {}, buses: {} }, standard);
    const added = s.buses[0]!.plugins[1]!;
    expect(added).toMatchObject({ slot: 1, name: 'Beat Flanger', addedByStyle: true });
    expect(added.role).toMatch(/flanger/iu);
    expect(added.params.every((p) => p.readOnly)).toBe(true);
    expect(added.params[1]).toMatchObject({ name: 'Cycle', shown: '4 beats' });
  });

  it('says what each plugin does', () => {
    expect(mixSnapshot(mix([]), { lanes: {}, buses: {} }, standard).buses[0]!.plugins[0]!.role).toMatch(/saturation/iu);
  });
});
