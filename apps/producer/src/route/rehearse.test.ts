// The dress rehearsal's guards (review round 3 of Plan 2 Task 6): it runs only on the test brain, deletes only projects
// it made itself, and compares the song of its own project, never the finished one.
import { describe, expect, it } from 'vitest';

import { fixtureSong } from './fixtures.js';
import { checkRehearsedProject, closeJobWindows, pageJobDeps, projectsToClear, requireTestBrain, TEST_BRAIN_SONGS_DB, waitForPageJobs } from './rehearse.js';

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

describe('waitForPageJobs (a job step in the rehearsal)', () => {
  /** A Studio whose snapshots come from `snaps` in turn (the last repeated); the brain answers GET /api/tasks and the
   *  project's song. */
  function fakeStudio(snaps: { jobs: { id: string; label: string; state: string }[]; song: unknown }[], projectSong: unknown) {
    let i = 0;
    const paths: string[] = [];
    return {
      paths,
      studio: {
        snapshot: async () => snaps[Math.min(i++, snaps.length - 1)],
        waitSettled: async () => undefined,
        page: {
          evaluate: async (_fn: unknown, method: string, path: string) => {
            paths.push(`${method} ${path}`);
            if (path === '/api/tasks') return { status: 200, text: JSON.stringify({ tasks: [{ id: 'w', message: 'The lyric writer is down' }] }) };
            if (path === '/api/projects/p1') return { status: 200, text: JSON.stringify({ song: projectSong }) };
            throw new Error(`unexpected ${path}`);
          },
        },
      } as never,
    };
  }
  const old = { id: 'old', label: 'sing: S', state: 'failed' };

  it('waits for the step\'s jobs and until the page shows the project\'s song', async () => {
    const before = fixtureSong();
    const after = fixtureSong() as any;
    after.bpm = 120;
    const { studio, paths } = fakeStudio(
      [
        { jobs: [old, { id: 'w', label: 'writeLyrics: S', state: 'done' }], song: before },
        { jobs: [old, { id: 'w', label: 'writeLyrics: S', state: 'done' }], song: before },
        { jobs: [old, { id: 'w', label: 'writeLyrics: S', state: 'done' }], song: after },
      ],
      after,
    );
    await waitForPageJobs(pageJobDeps(studio, 'p1'), { step: 'write_lyrics', known: new Set(['old']) });
    expect(paths).toEqual(['GET /api/projects/p1', 'GET /api/projects/p1']);
  }, 10_000);

  it('throws with the brain\'s message when a job of the step failed', async () => {
    const { studio } = fakeStudio([{ jobs: [old, { id: 'w', label: 'writeLyrics: S', state: 'failed' }], song: fixtureSong() }], fixtureSong());
    await expect(waitForPageJobs(pageJobDeps(studio, 'p1'), { step: 'write_lyrics', known: new Set(['old']) })).rejects.toThrow(/write_lyrics: the job writeLyrics: S \(w\) failed: The lyric writer is down/u);
  });
});

describe('closeJobWindows', () => {
  it("closes the Vocal FX list Add vocal FX opens when its result goes in (it covers the page), and nothing for Write lyrics or Sing", async () => {
    const played: unknown[] = [];
    await closeJobWindows([{ label: 'sing: Say It Right' }, { label: 'vocalFx: Say It Right' }], async (steps) => void played.push(steps));
    expect(played).toEqual([[{ do: 'click', target: { label: 'vocal-fx-done' } }]]);
    played.length = 0;
    await closeJobWindows([{ label: 'writeLyrics: Say It Right' }], async (steps) => void played.push(steps));
    expect(played).toEqual([]);
  });
});
