// Casperaki Techno's drums (owner 2026-12-02: "busier drums") and cymbals picked by role.
import { createRng } from '@casperaki/music-theory';
import { describe, expect, it } from 'vitest';

import { drumKit } from '../src/index.js';
import { AUTHORED_DRUM_ALGOS } from '../src/patterns/drums-authored.js';

describe('techno drums', () => {
  it('the groove: a kick on every beat, the clap on 2 and 4, 16th hats, an open hat on every &', () => {
    const g = AUTHORED_DRUM_ALGOS.technoGroove!(createRng('g'), () => ({})) as Record<string, number[]>;
    expect(g.bassDrum1).toEqual(Array.from({ length: 16 }, (_, b) => b));
    for (const b of [1, 3, 5, 7, 9, 11, 13, 15]) expect(g.clap).toContain(b);
    expect(g.hiHatOpen).toEqual(Array.from({ length: 16 }, (_, b) => b + 0.5));
    expect(g.hiHatClosed1!.length).toBe(48); // the three 16ths around each open hat
    expect(g.shaker!.length).toBe(32);
  });

  it('the drop adds a ride on the 8ths; the build rolls the snare faster into its last beats', () => {
    const d = AUTHORED_DRUM_ALGOS.technoDrop!(createRng('d'), () => ({})) as Record<string, number[]>;
    expect(d.ride!.length).toBeGreaterThanOrEqual(31);
    const b = AUTHORED_DRUM_ALGOS.technoBuild!(createRng('b'), () => ({})) as Record<string, number[]>;
    const inBeats = (from: number, to: number) => b.snareDrum1!.filter((x) => x >= from && x < to).length;
    expect(inBeats(14, 16)).toBeGreaterThan(inBeats(12, 14));
    expect(inBeats(12, 14)).toBeGreaterThan(inBeats(8, 10));
  });

  it('every genre takes its crash from crash hits and its ride from rides', () => {
    for (const genre of ['ballad', 'brightPop', 'edm', 'latin', 'rock', 'schlager', 'urban', 'casperakiTechno']) {
      const kit = drumKit(genre);
      expect(kit.find((s) => s.role === 'crash1')!.entry!.lowLevel, genre).toBe('cymbalsCrashHit');
      expect(['cymbalsRideRim', 'cymbalsRideBell'], genre).toContain(kit.find((s) => s.role === 'ride')!.entry!.lowLevel);
    }
    expect(drumKit('casperakiTechno').find((s) => s.role === 'ride')!.entry!.mainStyle).toBe('techno');
  });
});
