import { describe, expect, it } from 'vitest';

import { BUDGET, systemPrompt } from './persona.js';

const STEPS = [
  { tool: 'new_song', args: { genre: 'edm' }, show: 'full', why: 'I start from New song with the seed of the finished song.', how: 'Click New song and type the seed.' },
  { tool: 'new_melody', args: { section: 'verse1' }, show: 'full', why: 'The first tune for the verses does not catch me yet.', how: 'Right-click the Vocal clip and choose Change melody.' },
  { tool: 'new_melody', args: { section: 'verse1' }, show: 'batch', why: 'Still not the one for the verses: another try.', how: 'Right-click the Vocal clip and choose Change melody.' },
  { tool: 'bring_in_from_song', args: { project: 'p' }, show: 'full', why: 'The singing was already made, so I bring it in.', how: 'Click + Add track and choose Bring in from another song.' },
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
    expect(text).toMatch(/the tools write_lyrics and sing\) happen live/);
    expect(text).toMatch(/called "unheard"/);
    // sound is judged only after a listen the viewers heard, never from a check
    expect(text).toMatch(/Say how something sounds only right after a listen the viewers just heard/);
    expect(text).toMatch(/never mention the checks or the listening model/);
    expect(text).toMatch(/put back or settled/);
    expect(BUDGET).toEqual({ words: 1100, listens: 60 });
    // the length: the cap, the projected length in the status and the warning past 840 s
    expect(text).toMatch(/at most 30 minutes \(1800 seconds\)/);
    expect(text).toMatch(/"projectedCutS"/);
    expect(text).toMatch(/passes 1740 seconds, every answer from the session carries a warning/);
    // only the tries that can be put back, and what cannot be taken back
    expect(text).toMatch(/change it back to the first/);
    expect(text).toMatch(/parts that the plan has already drawn or that you wrote out note by note yourself/);
    expect(text).toMatch(/instead of asking for a new melody one more time/);
    expect(text).toMatch(/an extra click on New melody makes a different melody that cannot be brought back/);
    expect(text).toMatch(/moving notes in any other part changes notes that cannot be put back/);
    expect(text).toMatch(/"offRoute"/);
    // each step says how a viewer does it, and the producer is told to use only those control names
    for (const s of STEPS) expect(text).toContain(`How: ${s.how}`);
    expect(text).toMatch(/never name a button, menu or window that is not in it/);
    expect(text).not.toMatch(/ask the session for it at the start \("route"\)/);
    // an off-plan change stays in the song
    expect(text).toMatch(/stays in the song/);
  });

  it('has no plan section without a route', () => {
    expect(systemPrompt('Make a happy dance song.', BUDGET)).not.toMatch(/Your plan for this session/);
  });
});
