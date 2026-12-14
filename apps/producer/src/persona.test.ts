import { describe, expect, it } from 'vitest';

import { BUDGET, systemPrompt } from './persona.js';

const STEPS = [
  { tool: 'new_song', args: { genre: 'edm' }, show: 'full', why: 'I start from New song with the seed of the finished song.' },
  { tool: 'new_melody', args: { section: 'verse1' }, show: 'full', why: 'The first tune for the verses does not catch me yet.' },
  { tool: 'new_melody', args: { section: 'verse1' }, show: 'batch', why: 'Still not the one for the verses: another try.' },
  { tool: 'bring_in_from_song', args: { project: 'p' }, show: 'full', why: 'The singing was already made, so I bring it in.' },
] as const;

describe('the persona', () => {
  it('lists every step of the plan with its reason, in order, saying which are shown in full and which are quick repeats', () => {
    const text = systemPrompt('Show how I made a dance track.', BUDGET, STEPS);
    expect(text).toMatch(/Your plan for this session/);
    let at = 0;
    for (const s of STEPS) {
      const i = text.indexOf(s.why, at);
      expect(i, s.why).toBeGreaterThan(at);
      at = i;
    }
    expect(text).toMatch(/1\. \(show in full\) .*New song/);
    expect(text).toMatch(/3\. \(quick repeat\) Still not the one/);
    expect(text).toMatch(/I did the same in the other sections/);
    expect(text).toMatch(/how a viewer would do it/);
    expect(text).toMatch(/takes you recorded and kept earlier/);
  });

  it('has no plan section without a route', () => {
    expect(systemPrompt('Make a happy dance song.', BUDGET)).not.toMatch(/Your plan for this session/);
  });
});
