// The dress rehearsal's guards (review round 3 of Plan 2 Task 6): it runs only on the test brain, deletes only projects
// it made itself, and compares the song of its own project, never the finished one.
import { describe, expect, it } from 'vitest';

import { checkRehearsedProject, projectsToClear, requireTestBrain, TEST_BRAIN_SONGS_DB } from './rehearse.js';

describe('the rehearsal guards', () => {
  it('runs only on a brain that writes the test brain\'s songs database', () => {
    expect(() => requireTestBrain(TEST_BRAIN_SONGS_DB)).not.toThrow();
    expect(() => requireTestBrain('/home/roli79/casperaki-data/songs.sqlite')).toThrow(/writes \/home\/roli79\/casperaki-data\/songs\.sqlite, not the test brain's copy/u);
  });

  it('clears only the check\'s template and the projects earlier rehearsals recorded, never the finished song', () => {
    const existing = ['tmpl', 'old-rehearsal', 'old-start', 'finished', 'other-same-seed'];
    expect(projectsToClear({ ledger: ['old-rehearsal', 'old-start', 'gone-already'], template: 'tmpl', finished: 'finished', existing })).toEqual(['old-rehearsal', 'old-start', 'tmpl']);
    expect(() => projectsToClear({ ledger: ['finished'], template: 'tmpl', finished: 'finished', existing })).toThrow(/finished song's project finished/u);
    expect(() => projectsToClear({ ledger: [], template: 'finished', finished: 'finished', existing })).toThrow(/finished song's project finished/u);
  });

  it('compares the project New song opened, and refuses the finished one', () => {
    expect(() => checkRehearsedProject({ page: 'p1', opened: 'p1', finished: 'f' })).not.toThrow();
    expect(() => checkRehearsedProject({ page: 'f', opened: 'f', finished: 'f' })).toThrow(/the finished song's own project f/u);
    expect(() => checkRehearsedProject({ page: 'p2', opened: 'p1', finished: 'f' })).toThrow(/p2, not the project New song opened \(p1\)/u);
  });
});
