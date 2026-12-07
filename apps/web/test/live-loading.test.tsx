// Real-time casting: what the loading card says while the show gets ready.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LoadingCard, loadingSteps } from '../src/talent/LoadingCard';

const states = (steps: ReturnType<typeof loadingSteps>) => steps.map((s) => `${s.label}: ${s.state}`);

describe('the loading card', () => {
  it('starts with the show being prepared', () => {
    expect(states(loadingSteps({ manifest: false, sound: false, pending: [], warm: null }))).toEqual([
      'Preparing the show: active',
      'Loading the soundtrack: waiting',
      'Building the singers and judges: waiting',
      'Setting the stage: waiting',
      'Warming up the lights: waiting',
    ]);
  });

  it('follows what the scene still waits for', () => {
    const steps = loadingSteps({ manifest: true, sound: false, pending: ['building the avatars', 'loading the casting sets', 'the 3D canvas'], warm: null });
    expect(states(steps)).toEqual([
      'Preparing the show: done',
      'Loading the soundtrack: active',
      'Building the singers and judges: active',
      'Setting the stage: active',
      'Warming up the lights: waiting',
    ]);
    const later = loadingSteps({ manifest: true, sound: true, pending: ['loading the audience'], warm: null });
    expect(states(later).slice(1, 4)).toEqual(['Loading the soundtrack: done', 'Building the singers and judges: done', 'Setting the stage: active']);
  });

  it('counts the warm-up, then everything is done', () => {
    const steps = loadingSteps({ manifest: true, sound: true, pending: [], warm: { done: 3, total: 9 } });
    expect(steps.at(-1)).toEqual({ label: 'Warming up the lights', state: 'active', detail: '3 of 9' });
    expect(steps.slice(0, 4).every((s) => s.state === 'done')).toBe(true);
  });

  it('draws each step with its state', () => {
    const html = renderToStaticMarkup(createElement(LoadingCard, { steps: loadingSteps({ manifest: true, sound: true, pending: [], warm: { done: 1, total: 4 } }), percent: 50 }));
    expect(html).toContain('Warming up the lights');
    expect(html).toContain('1 of 4');
    expect(html.match(/data-state="done"/gu)).toHaveLength(4);
  });
});

describe('the loading percentage', () => {
  it('moves forward through the steps: the show, the soundtrack, the scene, the warm-up', async () => {
    const { loadingPercent } = await import('../src/talent/LoadingCard');
    const base = { manifest: false, sound: false, soundFraction: 0, pending: [] as string[], scene: { done: 0, seen: 0 }, warm: null };
    expect(loadingPercent(base)).toBe(0);
    const shown = loadingPercent({ ...base, manifest: true });
    expect(shown).toBe(10);
    const halfSound = loadingPercent({ ...base, manifest: true, soundFraction: 0.5 });
    expect(halfSound).toBeGreaterThan(shown);
    const scene = loadingPercent({ ...base, manifest: true, sound: true, soundFraction: 1, scene: { done: 3, seen: 6 } });
    expect(scene).toBeGreaterThan(halfSound);
    const warm = loadingPercent({ ...base, manifest: true, sound: true, soundFraction: 1, scene: { done: 6, seen: 6 }, warm: { done: 5, total: 10 } });
    expect(warm).toBeGreaterThan(scene);
    expect(loadingPercent({ ...base, manifest: true, sound: true, soundFraction: 1, scene: { done: 6, seen: 6 }, warm: { done: 10, total: 10 } })).toBe(100);
  });

  it('shows a bar with its percentage', async () => {
    const html = renderToStaticMarkup(createElement(LoadingCard, { steps: loadingSteps({ manifest: true, sound: true, pending: [], warm: { done: 1, total: 4 } }), percent: 42 }));
    expect(html).toContain('42%');
    expect(html).toContain('width:42%');
  });
});

describe('playing at once (the casting page)', () => {
  it('says "Preparing the stage…" while the brain makes the performance, and asks again until the manifest answers', async () => {
    const { manifestPollMs, PreparingStage, MANIFEST_POLL_MS } = await import('../src/talent/LiveCastingPage');
    const html = renderToStaticMarkup(createElement(PreparingStage));
    expect(html).toContain('Preparing the stage…');
    expect(manifestPollMs({ state: 'pending' })).toBe(MANIFEST_POLL_MS);
    expect(manifestPollMs(undefined)).toBe(false);
    expect(manifestPollMs({ key: 'k' } as never)).toBe(false);
  });

  it('a failed judges’ part shows the task’s own message in words', async () => {
    const { judgesFailure } = await import('../src/talent/LiveCastingPage');
    const { BrainError } = await import('../src/api/client');
    expect(judgesFailure(new BrainError(409, { error: 'judges_failed', message: 'The script could not be written: the model timed out' } as never, 'The script could not be written: the model timed out'))).toBe(
      'The judges’ part could not be made: The script could not be written: the model timed out',
    );
    expect(judgesFailure(null)).toBeNull();
  });

  it('the player passes the scene the final timeline and refuses one that is not judges-pending', async () => {
    const { finalTimelineProps } = await import('../src/talent/judgesTiming');
    const props = { input: { timeline: { judgesPending: true, durationSeconds: 134, scriptTaskId: 'script-2' }, title: 't' }, packs: {} };
    const verdict = { outcome: 'fourYes', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'yes' } } as const;
    const next = finalTimelineProps(props, { timeline: { durationSeconds: 177, lines: [], scriptTaskId: 'script-2' }, verdict });
    // The verdict comes with the judges' part: the waiting scene's was a stand-in.
    expect(next).toEqual({ input: { timeline: { durationSeconds: 177, lines: [], scriptTaskId: 'script-2' }, title: 't', ...verdict }, packs: {} });
    expect(() => finalTimelineProps({ input: { timeline: { durationSeconds: 1 } } }, { timeline: {}, verdict })).toThrow(/judges-pending/u);
  });

  it('the player refuses the judges’ part of another casting of the song (another script)', async () => {
    const { finalTimelineProps } = await import('../src/talent/judgesTiming');
    const props = { input: { timeline: { judgesPending: true, durationSeconds: 134, scriptTaskId: 'script-2' } } };
    const verdict = { outcome: 'fourYes', votes: { ice: 'yes', nicky: 'yes', love: 'yes', bob: 'yes' } } as const;
    expect(() => finalTimelineProps(props, { timeline: { durationSeconds: 177, scriptTaskId: 'script-1' }, verdict })).toThrow('The live player: the judges’ part is another casting’s (script script-1), not this one’s (script script-2). Open the casting again.');
    expect(() => finalTimelineProps(props, { timeline: { durationSeconds: 177 }, verdict })).toThrow(/another casting/u);
  });
});
