// Casperaki Pop's drum generators (owner 2026-12-02), measured from two reference songs: docs/69-casperaki-pop-drums.md.
import { describe, expect, it } from 'vitest';

import { createRng } from '@casperaki/music-theory';
import { AUTHORED_DRUM_ALGOS } from '../src/patterns/drums-authored.js';

const noLibrary = () => {
  throw new Error('the Casperaki Pop generators use no library blueprints');
};
const gen = (name: string, seed: string) => AUTHORED_DRUM_ALGOS[name]!(createRng(seed), noLibrary) as Record<string, number[]>;
const inBar = (beats: number[] | undefined, bar: number) => (beats ?? []).filter((b) => b >= bar * 4 && b < bar * 4 + 4).map((b) => b - bar * 4);
const onFineGrid = (b: number) => Math.abs(b * 48 - Math.round(b * 48)) < 1e-9;
const on32nd = (b: number) => Math.abs(b * 8 - Math.round(b * 8)) < 1e-9;

/** Trap flavour = snare on 3 in the first bar (the pop flavour's snare is on 2 and 4). */
const isTrap = (bp: Record<string, number[]>) => !inBar(bp.snareDrum1, 0).includes(1);

describe('Casperaki Pop drums', () => {
  it('both generators write a 4-bar cycle on the fine grid (48 steps a beat), with kick, snare, clap and closed hats', () => {
    for (const name of ['casperakiPopVerse', 'casperakiPopSection']) {
      for (let i = 0; i < 40; i++) {
        const bp = gen(name, `${name}-${i}`);
        expect(Object.keys(bp).sort()).toEqual(['bassDrum1', 'clap', 'hiHatClosed1', 'snareDrum1']);
        for (const beats of Object.values(bp)) {
          for (const b of beats) {
            expect(onFineGrid(b), `${name} ${i} ${b}`).toBe(true);
            expect(b).toBeGreaterThanOrEqual(0);
            expect(b).toBeLessThan(16);
          }
        }
        for (let bar = 0; bar < 4; bar++) expect(inBar(bp.hiHatClosed1, bar).length, `${name} ${i} bar ${bar}`).toBeGreaterThan(0);
      }
    }
  });

  it('pop flavour (Need For Speed): kick off-beats, snare and clap on 2 and 4, 8th hats, a 32nd roll into the 4-bar phrase\'s end', () => {
    for (let i = 0; i < 40; i++) {
      const bp = gen('casperakiPopSection', `pop-${i}`);
      for (let bar = 0; bar < 4; bar++) {
        expect(inBar(bp.clap, bar)).toEqual([1, 3]);
        expect(inBar(bp.snareDrum1, bar)).toEqual(expect.arrayContaining([1, 3]));
        const kicks = inBar(bp.bassDrum1, bar);
        expect(kicks.filter((k) => k > 0).length).toBe(2);
        for (const h of [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]) expect(inBar(bp.hiHatClosed1, bar)).toContain(h);
        for (const h of inBar(bp.hiHatClosed1, bar)) expect(on32nd(h)).toBe(true);
      }
      expect(inBar(bp.bassDrum1, 0)).toContain(0);
      // the roll: straight 32nds up to the end of bar 4
      expect(inBar(bp.hiHatClosed1, 3)).toEqual(expect.arrayContaining([3.5, 3.625, 3.75, 3.875]));
    }
  });

  it('trap flavour (Would You): a lone kick on 1, snare on 3 then mostly 4, the 3+3+2 hat cell, a roll off the 32nd grid every second bar', () => {
    let offGrid = 0;
    let trap = 0;
    for (let i = 0; i < 80; i++) {
      const bp = gen('casperakiPopVerse', `verse-${i}`);
      if (!isTrap(bp)) continue;
      trap++;
      for (let bar = 0; bar < 4; bar++) {
        const second = bar % 2 === 1;
        expect(inBar(bp.hiHatClosed1, bar)).toEqual(expect.arrayContaining([0, 0.75, 1.5, 2.5]));
        expect(inBar(bp.hiHatClosed1, bar)).not.toContain(0.25);
        if (!second) {
          expect(inBar(bp.bassDrum1, bar)).toContain(0);
          expect(inBar(bp.snareDrum1, bar)).toEqual([2]);
          expect(inBar(bp.hiHatClosed1, bar)).toEqual(expect.arrayContaining([3, 3.125, 3.5]));
        } else {
          expect(inBar(bp.bassDrum1, bar).every((k) => k === 2)).toBe(true);
          if (bar === 3) expect(inBar(bp.bassDrum1, bar), 'bar 4: no kick').toEqual([]);
          expect([[2], [3]]).toContainEqual(inBar(bp.snareDrum1, bar));
          // the roll: from 4& to the bar's end, at least five hits
          expect(inBar(bp.hiHatClosed1, bar).filter((h) => h >= 3.5).length).toBeGreaterThanOrEqual(5);
          if (inBar(bp.hiHatClosed1, bar).some((h) => !on32nd(h))) offGrid++;
        }
      }
    }
    expect(trap).toBeGreaterThan(40);
    expect(offGrid, 'triplet or 64th rolls').toBeGreaterThan(trap);
  });

  it('verses are mostly the trap flavour, now and then the pop flavour (owner: "we can also randomize it a bit")', () => {
    let trap = 0;
    for (let i = 0; i < 200; i++) if (isTrap(gen('casperakiPopVerse', `mix-${i}`))) trap++;
    expect(trap).toBeGreaterThan(120);
    expect(trap).toBeLessThan(180);
  });

  it('is deterministic for a seed', () => {
    expect(gen('casperakiPopVerse', 'same')).toEqual(gen('casperakiPopVerse', 'same'));
  });
});
