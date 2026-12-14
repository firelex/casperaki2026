import { describe, expect, it } from 'vitest';

import { cursorPath, submenuPath, type Point } from './cursor.js';

/** A seeded generator, so each case is the same every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const cases: [Point, Point][] = [
  [{ x: 10, y: 10 }, { x: 900, y: 600 }],
  [{ x: 1500, y: 900 }, { x: 200, y: 120 }],
  [{ x: 960, y: 540 }, { x: 980, y: 560 }],
];

describe('cursorPath', () => {
  it('starts at from and ends at to', () => {
    for (const [i, [from, to]] of cases.entries()) {
      const path = cursorPath(from, to, rng(i + 1));
      expect(path[0]).toEqual(from);
      expect(path.at(-1)).toEqual(to);
    }
  });

  it('20 to 45 points', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const n = cursorPath({ x: 0, y: 0 }, { x: 800, y: 300 }, rng(seed)).length;
      expect(n).toBeGreaterThanOrEqual(20);
      expect(n).toBeLessThanOrEqual(45);
    }
  });

  it('the last steps are shorter than the first', () => {
    for (let seed = 1; seed <= 50; seed++) {
      for (const [from, to] of cases) {
        const path = cursorPath(from, to, rng(seed));
        const steps = path.slice(1).map((p, i) => dist(path[i]!, p));
        const first = steps.slice(0, 3).reduce((a, b) => a + b, 0);
        const last = steps.slice(-3).reduce((a, b) => a + b, 0);
        expect(last).toBeLessThan(first);
      }
    }
  });

  it('curves: the path leaves the straight line between the two points', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 1000, y: 0 };
    const path = cursorPath(from, to, rng(7));
    expect(Math.max(...path.map((p) => Math.abs(p.y)))).toBeGreaterThan(5);
  });
});

describe('submenuPath', () => {
  const from = { x: 300, y: 680 };
  const to = { x: 520, y: 720 };
  it('stays in the trigger\'s row until it is over the submenu item\'s column, then goes straight down to it', () => {
    const path = submenuPath(from, to);
    expect(path[0]).toEqual(from);
    expect(path[path.length - 1]).toEqual(to);
    const turn = path.findIndex((p) => p.y !== from.y);
    expect(turn).toBeGreaterThan(0);
    // Before the turn: the trigger's row, moving towards the item; from the turn on: the item's column.
    expect(path.slice(0, turn).every((p) => p.y === from.y && p.x >= from.x && p.x <= to.x)).toBe(true);
    expect(path.slice(turn).every((p) => p.x === to.x)).toBe(true);
  });
  it('goes left as well, for a submenu that opens to the left', () => {
    const path = submenuPath({ x: 900, y: 400 }, { x: 700, y: 380 });
    expect(path.filter((p) => p.y === 400).every((p) => p.x <= 900 && p.x >= 700)).toBe(true);
    expect(path[path.length - 1]).toEqual({ x: 700, y: 380 });
  });
});
