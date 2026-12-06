import { describe, expect, it } from 'vitest';
import { mixOverview, type MixSnapshot } from '../src/assistant/mixTools.js';

const track = (name: string, trimDb: number) => ({ track: name, types: ['snareDrums'], bus: 'drums', standardBus: 'drums', levelDb: -6, trimDb, sends: { reverb: null, delay: null, chorus: null }, linkedWith: [] });

describe('mixOverview', () => {
  // Owner 2026-12-06: every EDM build roll starts 4 dB up; the assistant says that the style did it.
  it('names a build roll lift as the Dance style', () => {
    const mix = { tracks: [track('edmSnareDrumRoll__preChorus1', 4)], buses: [] } as unknown as MixSnapshot;
    expect(mixOverview(mix, 'edm')).toContain('as the Dance style does');
    expect(mixOverview(mix, 'brightPop')).not.toContain('style does');
  });
});
