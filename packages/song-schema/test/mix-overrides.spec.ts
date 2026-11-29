import { describe, expect, it } from 'vitest';

import { applyMixOverrides, groupBusesOf, MixOverridesSchema, pruneMixOverrides, withVocalTrackLanes } from '../src/schemas/mix-overrides.js';

const BASE = JSON.stringify({
  constants: { masterVolumeDb: -1 },
  rackChains: [{ bus: 'bass', plugins: [{ factory: 'makeConsole8SubIn', params: [] }, { factory: 'makeLogical4', params: [0.1, 0.2, 0.3, 0.4, 1] }] }],
});

describe('mix overrides', () => {
  it('no changes = the standard config, untouched', () => {
    expect(applyMixOverrides(BASE, MixOverridesSchema.parse({}))).toBe(BASE);
  });

  it('writes lane overrides and replaces a plugin\'s parameters', () => {
    const o = MixOverridesSchema.parse({ lanes: { Bass: { volumeDb: -3, reverb: -20 } }, buses: { bass: { '1': [0.5, 0.2, 0.3, 0.4, 1] } } });
    const cfg = JSON.parse(applyMixOverrides(BASE, o));
    expect(cfg.laneOverrides).toEqual({ Bass: { volumeDb: -3, reverb: -20 } });
    expect(cfg.rackChains[0].plugins[1].params).toEqual([0.5, 0.2, 0.3, 0.4, 1]);
    expect(cfg.constants).toEqual({ masterVolumeDb: -1 });
  });

  it('refuses changes for a mix the config does not have', () => {
    const p = (buses: unknown) => applyMixOverrides(BASE, MixOverridesSchema.parse({ buses }));
    expect(() => p({ keys: { '1': [0.5] } })).toThrow(/no bus "keys"/);
    expect(() => p({ bass: { '5': [0.5] } })).toThrow(/no plugin at slot 5/);
    expect(() => p({ bass: { '1': [0.5] } })).toThrow(/has 5 parameters, not 1/);
    expect(() => MixOverridesSchema.parse({ lanes: { Bass: { pan: 0 } } })).toThrow();
    expect(() => MixOverridesSchema.parse({ lanes: { Bass: {} } })).toThrow();
  });

  it('routes a lane to another group bus, and only to a group bus', () => {
    const base = JSON.stringify({
      rackChains: ['master', 'fxPlateReverb', 'fxStereoDelay', 'fxChorus', 'keys', 'synths'].map((bus) => ({ bus, plugins: [] })),
    });
    expect(groupBusesOf(base)).toEqual(['keys', 'synths']);
    const route = (fxGroup: string) => applyMixOverrides(base, MixOverridesSchema.parse({ lanes: { Keys: { fxGroup } } }));
    expect(JSON.parse(route('synths')).laneOverrides).toEqual({ Keys: { fxGroup: 'synths' } });
    for (const bad of ['master', 'fxPlateReverb', 'fxChorus', 'bass']) {
      expect(() => route(bad)).toThrow(/not a group bus/);
    }
  });

  it('drops lanes a song no longer has', () => {
    const o = MixOverridesSchema.parse({ lanes: { Bass: { volumeDb: -3 }, 'Keys 2': { delay: -10 } } });
    expect(Object.keys(pruneMixOverrides(o, ['Bass', 'Drums']).lanes)).toEqual(['Bass']);
  });
});

describe("a vocal track's Pro change reaches all its wet lanes (the wetter chorus)", () => {
  const lifted = ['Vocal wet+intro', 'Vocal wet+verse', 'Vocal wet+preChorus', 'Vocal wet+chorus', 'Vocal wet+bridge', 'Vocal wet+break', 'Vocal wet+outro'];
  it('a change saved for "Vocal wet" applies to every lifted wet lane of the track', () => {
    const got = withVocalTrackLanes({ 'Vocal wet': { volumeDb: -3 }, Drums: { volumeDb: 2 } });
    expect(got['Vocal wet']).toEqual({ volumeDb: -3 });
    for (const l of lifted) expect(got[l]).toEqual({ volumeDb: -3 });
    expect(got.Drums).toEqual({ volumeDb: 2 });
    expect(got.Vocal).toBeUndefined();
    expect(Object.keys(got)).toHaveLength(2 + lifted.length);
  });
  it("a lane's own change wins; the track's own name's entry is the track's change", () => {
    const got = withVocalTrackLanes({ Vocal: { volumeDb: -1 }, 'Vocal wet': { volumeDb: -3 }, 'Vocal wet+chorus': { volumeDb: -6 } });
    expect(got['Vocal wet+chorus']).toEqual({ volumeDb: -6 });
    expect(got['Vocal wet']).toEqual({ volumeDb: -3 });
    expect(got['Vocal wet+verse']).toEqual({ volumeDb: -1 });
  });
  it('a change saved only on a lifted lane reaches the wet lane a take moves to (a genre change)', () => {
    const got = withVocalTrackLanes({ 'Backing vocals 1 wet+preChorus': { volumeDb: -4 } });
    expect(got['Backing vocals 1 wet']).toEqual({ volumeDb: -4 });
    expect(got['Backing vocals 1 wet+chorus']).toEqual({ volumeDb: -4 });
  });
  it('lanes of no vocal track are left as they are', () => {
    expect(withVocalTrackLanes({ Bass: { volumeDb: -3 } })).toEqual({ Bass: { volumeDb: -3 } });
  });
  it('applyMixOverrides writes the resolved changes into the config', () => {
    const cfg = JSON.parse(applyMixOverrides(BASE, MixOverridesSchema.parse({ lanes: { 'Vocal wet': { volumeDb: -3 } } })));
    expect(cfg.laneOverrides['Vocal wet+chorus']).toEqual({ volumeDb: -3 });
  });
  it("a Pro send for a vocal track is the same absolute level on its lifted lanes (the engine adds each lane's lift)", () => {
    const cfg = JSON.parse(applyMixOverrides(BASE, MixOverridesSchema.parse({ lanes: { 'Vocal wet': { reverb: -8, delay: -100 } } })));
    expect(cfg.laneOverrides['Vocal wet']).toEqual({ reverb: -8, delay: -100 });
    expect(cfg.laneOverrides['Vocal wet+chorus']).toEqual({ reverb: -8, delay: -100 });
    expect(cfg.laneOverrides['Vocal wet+preChorus']).toEqual({ reverb: -8, delay: -100 });
  });
});
