// The hooks written for the three strategies (docs/superpowers/specs/2026-12-04-catchier-melodies-design.md, "The banks").
import { describe, expect, it } from 'vitest';

import { loadPrecedentBank } from '../src/vocals/precedents.js';
import { copiedSong } from '../src/vocals/catchy/copy-check.js';
import { hookStrategy, loadCatchyHooks } from '../src/vocals/catchy/hooks.js';
import { precedentNotes } from '../src/vocals/catchy/measure.js';
import { STRATEGIES } from '../src/vocals/catchy/strategy.js';

describe('the catchy hooks', () => {
  const hooks = loadCatchyHooks();
  it('520 hooks: 10 per group and section type, with the three groups of the formula', () => {
    const counts = new Map<string, number>();
    for (const h of hooks) {
      const k = `${h.properties['style']}/${h.properties['strategy']}/${h.properties.type}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    expect(counts.size).toBe(52);
    expect([...counts].filter(([, n]) => n !== 10)).toEqual([]);
  });
  it('no hook copies a transcribed song', () => {
    expect(hooks.filter((h) => copiedSong(precedentNotes(h).notes) !== undefined).map((h) => h.id)).toEqual([]);
  });
  it('no two hooks share a melody or a name, the old bank included', () => {
    const all = [...loadPrecedentBank('hooks'), ...hooks];
    expect(new Set(all.map((h) => JSON.stringify(h.melody))).size).toBe(all.length);
    expect(new Set(all.map((h) => h.properties.name)).size).toBe(all.length);
    expect(new Set(all.map((h) => String(h.id))).size).toBe(all.length);
  });
  it('every hook has a strategy, old and new', () => {
    for (const h of [...loadPrecedentBank('hooks'), ...hooks]) expect(STRATEGIES).toContain(hookStrategy(String(h.id)));
    expect(() => hookStrategy('nope')).toThrow(/nope/u);
  });
});
