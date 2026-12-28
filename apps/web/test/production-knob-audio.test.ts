// A lesson with knobs (volumes 2 to 8): preparing it plans the knobs from the mix the engine resolves for the song, and
// every change of the mix heard sends each knob's send level or plugin parameters to the player. A fake player stands in
// for the audio.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MixForKnobs } from '../src/schools/production/knobs';
import type { ProductionLesson } from '../src/schools/production/lesson';

const fake = vi.hoisted(() => {
  type St = { key: string | undefined; status: string; laneNames: string[]; muted: string[] };
  const calls: { name: string; args: unknown[] }[] = [];
  let state: St = { key: undefined, status: 'idle', laneNames: [], muted: [] };
  let mix: unknown;
  const patternPlayer = {
    getState: () => state,
    subscribe: () => () => undefined,
    isLoaded: (key: string) => state.key === key && state.status === 'paused',
    prepareAndWait: () => Promise.resolve(),
    mixOf: () => Promise.resolve(mix),
    proMix: (...args: unknown[]) => calls.push({ name: 'proMix', args }),
    setMuted: () => undefined,
    setSoloLanes: () => undefined,
    pause: () => {
      calls.push({ name: 'pause', args: [] });
      return Promise.resolve();
    },
  };
  return {
    calls,
    patternPlayer,
    setMix: (m: unknown) => (mix = m),
    load: (key: string, laneNames: string[]) => (state = { key, status: 'paused', laneNames, muted: [] }),
    reset: () => {
      calls.length = 0;
      state = { key: undefined, status: 'idle', laneNames: [], muted: [] };
    },
  };
});

vi.mock('../src/audio/livePlayer', () => ({ livePlayer: { pause: () => Promise.resolve() }, patternPlayer: fake.patternPlayer }));

const { LessonAudio, lessonKnobs, lessonLanes } = await import('../src/schools/production/lessonAudio');

const MIX: MixForKnobs = {
  lanes: [
    { lane: 'Drums', fxGroup: 'drums', sendsDb: { reverb: -25, delay: null, chorus: null } },
    { lane: 'Keys', fxGroup: 'keys', sendsDb: { reverb: -14, delay: -10, chorus: -25 } },
  ],
  config: { rackChains: [{ bus: 'keys', plugins: [{ factory: 'makeConsole8SubIn', params: [] }, { factory: 'makeEQ', params: [0.5, 0.5, 0.5, 1, 0.6, 0.4, 0.33, 0.5] }] }] },
};

const LESSON: ProductionLesson = {
  number: 1,
  title: 'Piano tone and room',
  teaches: 'Tone and reverb.',
  song: 'test-song',
  theory: ['One.', 'Two.'],
  examples: [],
  practice: [
    {
      label: 'Tone',
      task: 'Fix it.',
      section: 'verse1',
      start: { trims: {}, muted: [], solo: [], knobs: { Keys: { treble: -8, reverb: -30 } } },
      controls: [{ kind: 'knob', lane: 'Keys', knob: 'treble' }, { kind: 'knob', lane: 'Keys', knob: 'reverb' }],
      rules: [],
    },
  ],
};
const KEY = 'production:test-song';

beforeEach(() => {
  fake.reset();
  fake.setMix(MIX);
});

describe('a lesson with knobs', () => {
  it('names its knobs, and no master lane among its lanes', () => {
    expect(lessonKnobs(LESSON)).toEqual([{ lane: 'Keys', knob: 'treble' }, { lane: 'Keys', knob: 'reverb' }]);
    expect(lessonLanes(LESSON)).toEqual(['Keys']);
  });

  it('sends each knob to the player once prepared and loaded: the EQ on the part’s bus and its send', async () => {
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), () => Promise.reject(new Error('not fetched')), LESSON.practice[0]!.start, lessonKnobs(LESSON));
    fake.load(KEY, ['Drums', 'Keys']);
    await audio.prepare(() => undefined);
    expect(audio.sharedWith('Keys', 'treble')).toEqual([]);
    const sent = fake.calls.filter((c) => c.name === 'proMix').map((c) => c.args[1]);
    expect(sent).toContainEqual({ busParam: { bus: 'keys', slot: 1, index: 0, value: 0.5 - 8 / 24 } });
    expect(sent).toContainEqual({ laneSend: { lane: 'Keys', bus: 0, db: -100 } });
    fake.calls.length = 0;
    audio.hear({ trims: {}, muted: [], solo: [], knobs: { Keys: { treble: 0, reverb: 2 } } });
    const again = fake.calls.filter((c) => c.name === 'proMix').map((c) => c.args[1]);
    expect(again).toContainEqual({ busParam: { bus: 'keys', slot: 1, index: 0, value: 0.5 } });
    expect(again).toContainEqual({ laneSend: { lane: 'Keys', bus: 0, db: -12 } });
  });

  it('fails to prepare, naming the problem, when the mix cannot give a knob', async () => {
    fake.setMix({ ...MIX, config: { rackChains: [] } });
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), () => Promise.reject(new Error('not fetched')), LESSON.practice[0]!.start, lessonKnobs(LESSON));
    await expect(audio.prepare(() => undefined)).rejects.toThrow(/no bus "keys"/u);
  });
});
