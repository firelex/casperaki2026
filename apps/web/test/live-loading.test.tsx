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
    const html = renderToStaticMarkup(createElement(LoadingCard, { steps: loadingSteps({ manifest: true, sound: true, pending: [], warm: { done: 1, total: 4 } }) }));
    expect(html).toContain('Warming up the lights');
    expect(html).toContain('1 of 4');
    expect(html.match(/data-state="done"/gu)).toHaveLength(4);
  });
});
