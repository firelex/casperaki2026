import { describe, expect, it } from 'vitest';

import { applyMixOverrides, groupBusesOf, MixOverridesSchema, pruneMixOverrides, withVocalTrackLanes } from '../src/schemas/mix-overrides.js';

const NO_TAKES = { aiArtifacts: [] };
const BASE = JSON.stringify({
  constants: { masterVolumeDb: -1 },
  rackChains: [{ bus: 'bass', plugins: [{ factory: 'makeConsole8SubIn', params: [] }, { factory: 'makeLogical4', params: [0.1, 0.2, 0.3, 0.4, 1] }] }],
});

describe('mix overrides', () => {
  it('no changes = the standard config, untouched', () => {
    expect(applyMixOverrides(BASE, MixOverridesSchema.parse({}), NO_TAKES)).toBe(BASE);
  });

  it('writes lane overrides and replaces a plugin\'s parameters', () => {
    const o = MixOverridesSchema.parse({ lanes: { Bass: { volumeDb: -3, reverb: -20 } }, buses: { bass: { '1': [0.5, 0.2, 0.3, 0.4, 1] } } });
    const cfg = JSON.parse(applyMixOverrides(BASE, o, NO_TAKES));
    expect(cfg.laneOverrides).toEqual({ Bass: { volumeDb: -3, reverb: -20 } });
    expect(cfg.rackChains[0].plugins[1].params).toEqual([0.5, 0.2, 0.3, 0.4, 1]);
    expect(cfg.constants).toEqual({ masterVolumeDb: -1 });
  });

  it('refuses changes for a mix the config does not have', () => {
    const p = (buses: unknown) => applyMixOverrides(BASE, MixOverridesSchema.parse({ buses }), NO_TAKES);
    expect(() => p({ keys: { '1': [0.5] } })).toThrow(/no bus "keys"/);
    expect(() => p({ bass: { '5': [0.5] } })).toThrow(/no plugin at slot 5/);
    expect(() => p({ bass: { '1': [0.5] } })).toThrow(/has 5 parameters, not 1/);
    expect(() => p({ bass: { '1': [5.7, 0.2, 0.3, 0.4, 1] } })).toThrow(/outside 0 to 1/);
    expect(() => MixOverridesSchema.parse({ lanes: { Bass: { pan: 0 } } })).toThrow();
    expect(() => MixOverridesSchema.parse({ lanes: { Bass: {} } })).toThrow();
  });

  it("the pump's curve may go beyond 1", () => {
    const base = JSON.stringify({ rackChains: [{ bus: 'synths', plugins: [{ factory: 'makeSimpleSide', params: [0.5, 1, 0, 0, 5.7] }] }] });
    const o = MixOverridesSchema.parse({ buses: { synths: { '0': [0.3, 0, 0, 0, 5.7] } } });
    expect(JSON.parse(applyMixOverrides(base, o, NO_TAKES)).rackChains[0].plugins[0].params).toEqual([0.3, 0, 0, 0, 5.7]);
  });

  it('routes a lane to another group bus, and only to a group bus', () => {
    const base = JSON.stringify({
      rackChains: ['master', 'fxPlateReverb', 'fxStereoDelay', 'fxChorus', 'keys', 'synths'].map((bus) => ({ bus, plugins: [] })),
    });
    expect(groupBusesOf(base)).toEqual(['keys', 'synths']);
    const route = (fxGroup: string) => applyMixOverrides(base, MixOverridesSchema.parse({ lanes: { Keys: { fxGroup } } }), NO_TAKES);
    expect(JSON.parse(route('synths')).laneOverrides).toEqual({ Keys: { fxGroup: 'synths' } });
    for (const bad of ['master', 'fxPlateReverb', 'fxChorus', 'bass']) {
      expect(() => route(bad)).toThrow(/not a group bus/);
    }
  });

  it('drops lanes a song no longer has', () => {
    const o = MixOverridesSchema.parse({ lanes: { Bass: { volumeDb: -3 }, 'Keys 2': { delay: -10 } } });
    expect(Object.keys(pruneMixOverrides(o, ['Bass', 'Drums']).lanes)).toEqual(['Bass']);
  });

  it('a change for a lane the song does not have does not apply: it rides along in laneOverrides, matching no lane, and pruneMixOverrides leaves it out', () => {
    const o = MixOverridesSchema.parse({ lanes: { Bass: { volumeDb: -2 }, 'Removed track': { delay: -12 } } });
    const cfg = JSON.parse(applyMixOverrides(BASE, o, NO_TAKES)) as { laneOverrides: Record<string, unknown> };
    expect(cfg.laneOverrides).toEqual({ Bass: { volumeDb: -2 }, 'Removed track': { delay: -12 } });
    expect(pruneMixOverrides(o, ['Bass'])).toEqual({ lanes: { Bass: { volumeDb: -2 } }, buses: {} });
    // the project's own mix is not changed by it
    expect(Object.keys(o.lanes)).toEqual(['Bass', 'Removed track']);
  });
});

describe("a vocal track's Pro change reaches all its wet lanes (the wetter chorus)", () => {
  const lifted = ['Vocal wet+intro', 'Vocal wet+verse', 'Vocal wet+preChorus', 'Vocal wet+chorus', 'Vocal wet+bridge', 'Vocal wet+break', 'Vocal wet+outro'];
  it('a change saved for "Vocal wet" applies to every lifted wet lane of the track', () => {
    const got = withVocalTrackLanes({ 'Vocal wet': { volumeDb: -3 }, Drums: { volumeDb: 2 } }, NO_TAKES);
    expect(got['Vocal wet']).toEqual({ volumeDb: -3 });
    for (const l of lifted) expect(got[l]).toEqual({ volumeDb: -3 });
    expect(got.Drums).toEqual({ volumeDb: 2 });
    expect(got.Vocal).toBeUndefined();
    expect(Object.keys(got)).toHaveLength(2 + lifted.length);
  });
  it("a lane's own change wins; the track's own name's entry is the track's change", () => {
    const got = withVocalTrackLanes({ Vocal: { volumeDb: -1 }, 'Vocal wet': { volumeDb: -3 }, 'Vocal wet+chorus': { volumeDb: -6 } }, NO_TAKES);
    expect(got['Vocal wet+chorus']).toEqual({ volumeDb: -6 });
    expect(got['Vocal wet']).toEqual({ volumeDb: -3 });
    expect(got['Vocal wet+verse']).toEqual({ volumeDb: -1 });
  });
  it('a change saved only on a lifted lane reaches the wet lane a take moves to (a genre change)', () => {
    const got = withVocalTrackLanes({ 'Backing vocals 1 wet+preChorus': { volumeDb: -4 } }, NO_TAKES);
    expect(got['Backing vocals 1 wet']).toEqual({ volumeDb: -4 });
    expect(got['Backing vocals 1 wet+chorus']).toEqual({ volumeDb: -4 });
  });
  it('lanes of no vocal track are left as they are', () => {
    expect(withVocalTrackLanes({ Bass: { volumeDb: -3 } }, NO_TAKES)).toEqual({ Bass: { volumeDb: -3 } });
    expect(withVocalTrackLanes({ Vocal: { volumeDb: -3 } }, NO_TAKES)).toEqual({ Vocal: { volumeDb: -3 } });
  });
  it('applyMixOverrides writes the resolved changes into the config', () => {
    const cfg = JSON.parse(applyMixOverrides(BASE, MixOverridesSchema.parse({ lanes: { 'Vocal wet': { volumeDb: -3 } } }), NO_TAKES));
    expect(cfg.laneOverrides['Vocal wet+chorus']).toEqual({ volumeDb: -3 });
  });
  it("a Pro send for a vocal track is the same absolute level on its lifted lanes (the engine adds each lane's lift)", () => {
    const cfg = JSON.parse(applyMixOverrides(BASE, MixOverridesSchema.parse({ lanes: { 'Vocal wet': { reverb: -8, delay: -100 } } }), NO_TAKES));
    expect(cfg.laneOverrides['Vocal wet']).toEqual({ reverb: -8, delay: -100 });
    expect(cfg.laneOverrides['Vocal wet+chorus']).toEqual({ reverb: -8, delay: -100 });
    expect(cfg.laneOverrides['Vocal wet+preChorus']).toEqual({ reverb: -8, delay: -100 });
  });
});

describe("a sung vocal track's own-name Pro change (made before any take was sung) reaches its wet lanes", () => {
  const sungOn = (instrument: string) => ({ aiArtifacts: [{ kind: 'soulx-vocal', attachedTo: { scope: 'segment' as const, segment: 'chorus1', instrument } }] });
  it('a Vocal-only entry reaches "Vocal wet" and "Vocal wet+chorus" once the song has sung takes on Vocal', () => {
    const got = withVocalTrackLanes({ Vocal: { reverb: -8, volumeDb: -2 }, Bass: { volumeDb: 1 } }, sungOn('Vocal'));
    expect(got['Vocal wet']).toEqual({ reverb: -8, volumeDb: -2 });
    expect(got['Vocal wet+chorus']).toEqual({ reverb: -8, volumeDb: -2 });
    expect(got.Vocal).toEqual({ reverb: -8, volumeDb: -2 });
    expect(got['Bass wet']).toBeUndefined();
  });
  it("a lane's own entry still wins", () => {
    const got = withVocalTrackLanes({ Vocal: { reverb: -8 }, 'Vocal wet+chorus': { reverb: -20 } }, sungOn('Vocal'));
    expect(got['Vocal wet+chorus']).toEqual({ reverb: -20 });
    expect(got['Vocal wet']).toEqual({ reverb: -8 });
  });
  it('another track\'s takes do not spread it; the engine config carries the spread', () => {
    expect(withVocalTrackLanes({ Vocal: { reverb: -8 } }, sungOn('Backing vocals 1'))).toEqual({ Vocal: { reverb: -8 } });
    const cfg = JSON.parse(applyMixOverrides(BASE, MixOverridesSchema.parse({ lanes: { Vocal: { reverb: -8 } } }), sungOn('Vocal')));
    expect(cfg.laneOverrides['Vocal wet+chorus']).toEqual({ reverb: -8 });
  });
});
