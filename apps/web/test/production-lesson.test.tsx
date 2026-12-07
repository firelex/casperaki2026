// The production school's lesson page (Task 6): the lesson's song plays on the detail player with the mix of the part
// playing; the pupil's settings start from the step's start, Reset goes back to it, Check answers with the rule's message
// or "Well done!", and each step starts from its own start. A fake player stands in for the audio (no sound runs); the
// page itself is rendered to HTML (this suite has no DOM), so the clicks are tested through the functions they call.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The pages carry the site's header: a visitor who is not signed in.
vi.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import type { Song } from '@casperaki/song-schema';

import type { ProductionLesson } from '../src/schools/production/lesson';

const fake = vi.hoisted(() => {
  type St = { key: string | undefined; status: string; laneNames: string[]; muted: string[]; solo: string[] };
  const calls: { name: string; args: unknown[] }[] = [];
  let state: St = { key: undefined, status: 'idle', laneNames: [], muted: [], solo: [] };
  const listeners = new Set<(s: St) => void>();
  const set = (patch: Partial<St>) => {
    state = { ...state, ...patch };
    for (const fn of [...listeners]) fn(state);
  };
  const rec = (name: string) => (...args: unknown[]) => {
    calls.push({ name, args });
  };
  const patternPlayer = {
    getState: () => state,
    subscribe: (fn: (s: St) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    isLoaded: (key: string) => state.key === key && !['loading', 'idle', 'error'].includes(state.status),
    proMix: rec('proMix'),
    setMuted: (lane: string, on: boolean) => {
      calls.push({ name: 'setMuted', args: [lane, on] });
      set({ muted: on ? [...state.muted.filter((l) => l !== lane), lane] : state.muted.filter((l) => l !== lane) });
    },
    setSoloLanes: (lanes: string[]) => {
      calls.push({ name: 'setSoloLanes', args: [lanes] });
      set({ solo: [...lanes] });
    },
    setLoopRange: rec('setLoopRange'),
    setLooping: rec('setLooping'),
    play: (...args: unknown[]) => {
      calls.push({ name: 'play', args });
      return Promise.resolve();
    },
    pause: () => {
      calls.push({ name: 'pattern.pause', args: [] });
      return Promise.resolve();
    },
    stop: rec('stop'),
    clearMixState: rec('clearMixState'),
    setOutputGainDb: rec('setOutputGainDb'),
  };
  const livePlayer = {
    pause: () => {
      calls.push({ name: 'live.pause', args: [] });
      return Promise.resolve();
    },
  };
  return {
    calls,
    set,
    reset: () => {
      calls.length = 0;
      listeners.clear();
      state = { key: undefined, status: 'idle', laneNames: [], muted: [], solo: [] };
    },
    patternPlayer,
    livePlayer,
  };
});

// The chat thread cannot be rendered to HTML in this suite; the tutor panel has its own test.
vi.mock('../src/schools/production/TutorPanel', () => ({ TutorPanel: () => null }));
vi.mock('../src/audio/livePlayer', () => ({ livePlayer: fake.livePlayer, patternPlayer: fake.patternPlayer }));
vi.mock('../src/audio/useLivePlayer', () => ({
  useLiveState: () => ({ status: 'idle', key: undefined, durationSec: 0, step: '', error: undefined, laneNames: [], muted: [], solo: [], looping: false, loopRange: undefined }),
  useLivePosition: () => 0,
}));

const { LessonAudio, lessonKey, lessonLanes, lessonSongProblems, laneTrim, missingLanes, sectionLoop } = await import('../src/schools/production/lessonAudio');
const { faderPosition, practiceMixFor, practiceMixReset, withFaderAt, withTrim, withMuted } = await import('../src/schools/production/usePracticeMix');
const { checkLine, LessonPractice, WELL_DONE } = await import('../src/pages/ProductionLessonPage');
const { SchoolRoutes } = await import('../src/pages/SchoolRoutes');

const LESSON: ProductionLesson = {
  number: 1,
  title: 'The bass level',
  teaches: 'Balancing the bass against the drums.',
  song: 'test-song',
  theory: ['The bass holds the song up.', 'Too loud, it covers the kick.'],
  examples: [
    {
      label: 'The same chorus with two bass levels',
      section: 'chorus1',
      a: { label: 'Bass too loud', mix: { trims: { Bass: 8 }, muted: [], solo: [] } },
      b: { label: 'Bass in balance', mix: { trims: {}, muted: [], solo: [] } },
    },
  ],
  practice: [
    {
      label: 'Verse',
      task: 'The bass is far too loud. Bring it down until the drums come through.',
      section: 'verse1',
      start: { trims: { Bass: 10 }, muted: [], solo: [] },
      controls: [{ kind: 'fader', lane: 'Bass' }, { kind: 'mute', lane: 'Drums' }],
      rules: [{ kind: 'fader', lane: 'Bass', min: -3, max: 2, tooLow: 'Now the bass is hard to hear.', tooHigh: 'The bass still covers the drums.' }],
    },
    {
      label: 'Chorus',
      task: 'Now the bass is too quiet.',
      section: 'chorus1',
      start: { trims: { Bass: -12 }, muted: [], solo: [] },
      controls: [{ kind: 'fader', lane: 'Bass' }],
      rules: [{ kind: 'fader', lane: 'Bass', min: -3, max: 2, tooLow: 'The bass is still too quiet.', tooHigh: 'Now it is too loud.' }],
    },
  ],
};

/** A small song: two sections of 4 and 2 bars at 120 BPM (2 s a bar). */
const SONG = {
  bpm: 120,
  songStructure: [
    { name: 'verse1', bars: [{}, {}, {}, {}] },
    { name: 'chorus1', bars: [{}, {}] },
  ],
} as unknown as Song;

const KEY = lessonKey('test-song');
const fetchPayload = () => Promise.reject(new Error('not fetched in this test'));
const LANES = ['Drums', 'Bass', 'Vocal', 'Vocal wet'];

/** The fake player loads the song: loading, then paused with its lanes. */
function load(laneNames = LANES) {
  fake.set({ key: KEY, status: 'loading', laneNames: [] });
  fake.set({ key: KEY, status: 'paused', laneNames });
}
const trimsSent = () =>
  Object.fromEntries(
    fake.calls.filter((c) => c.name === 'proMix').map((c) => {
      const t = (c.args[1] as { laneTrim: { lane: string; db: number } }).laneTrim;
      expect(c.args[0]).toBe(KEY);
      return [t.lane, t.db];
    }),
  );

beforeEach(() => fake.reset());

describe('the lesson audio', () => {
  it('opening a lesson pauses the song player; closing stops the lesson song and leaves the player clean', () => {
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), fetchPayload, LESSON.practice[0]!.start);
    const close = audio.open();
    expect(fake.calls.map((c) => c.name)).toEqual(['live.pause']);
    load();
    close();
    expect(fake.calls.map((c) => c.name)).toEqual(expect.arrayContaining(['stop', 'clearMixState', 'setOutputGainDb']));
    expect(fake.calls.find((c) => c.name === 'setOutputGainDb')!.args).toEqual([0]);
  });

  it('a fader moved before the song loaded is applied when the player reports it loaded', () => {
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), fetchPayload, LESSON.practice[0]!.start);
    audio.open();
    const step = LESSON.practice[0]!;
    audio.play(sectionLoop(SONG, step.section), step.start);
    audio.hear(withTrim(step.start, 'Bass', -1));
    expect(fake.calls.filter((c) => c.name === 'proMix')).toHaveLength(0);
    load();
    expect(trimsSent()).toEqual({ Drums: 0, Bass: -1, Vocal: 0, 'Vocal wet': 0 });
    expect(fake.calls.find((c) => c.name === 'setLoopRange')!.args).toEqual([{ start: 0, end: 8 }]);
    expect(fake.calls.find((c) => c.name === 'play')!.args[0]).toBe(KEY);
  });

  it('applies every change live once loaded: mutes, solos, and the switch from an example to the practice', () => {
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), fetchPayload, LESSON.practice[0]!.start);
    audio.open();
    const ex = LESSON.examples[0]!;
    audio.play(sectionLoop(SONG, ex.section), ex.a.mix);
    load();
    expect(trimsSent().Bass).toBe(8);
    fake.calls.length = 0;
    audio.hear(withMuted(LESSON.practice[0]!.start, 'Drums', true));
    expect(trimsSent().Bass).toBe(10);
    expect(fake.patternPlayer.getState().muted).toEqual(['Drums']);
    audio.hear(LESSON.practice[0]!.start);
    expect(fake.patternPlayer.getState().muted).toEqual([]);
    expect(fake.calls.filter((c) => c.name === 'setSoloLanes').at(-1)!.args).toEqual([[]]);
  });

  it('Reset returns to the step’s start and applies it again', () => {
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), fetchPayload, LESSON.practice[0]!.start);
    audio.open();
    const step = LESSON.practice[0]!;
    let st = practiceMixFor(undefined, KEY, step);
    audio.play(sectionLoop(SONG, step.section), st.settings);
    load();
    st = { ...st, settings: withTrim(st.settings, 'Bass', 0) };
    audio.hear(st.settings);
    expect(trimsSent().Bass).toBe(0);
    fake.calls.length = 0;
    st = practiceMixReset(st);
    audio.hear(st.settings);
    expect(st.settings).toBe(step.start);
    expect(st.step).toBe(step);
    expect(trimsSent().Bass).toBe(10);
  });

  it('a lane the song does not have is an error naming it, and nothing is applied', () => {
    const audio = new LessonAudio(KEY, lessonLanes(LESSON), fetchPayload, LESSON.practice[0]!.start);
    audio.open();
    audio.play(sectionLoop(SONG, 'verse1'), LESSON.practice[0]!.start);
    load(['Drums', 'Vocal']);
    expect(audio.problem()).toContain('"Bass"');
    expect(fake.calls.filter((c) => c.name === 'proMix')).toHaveLength(0);
  });

  it('a vocal track’s wet lane follows its track’s fader; a lane not named stays at the standard mix', () => {
    const mix = { trims: { Vocal: -4 }, muted: [], solo: [] };
    expect(laneTrim(mix, 'Vocal wet')).toBe(-4);
    expect(laneTrim(mix, 'Vocal wet+chorus')).toBe(-4);
    expect(laneTrim(mix, 'Drums')).toBe(0);
  });

  it('names a section the song does not have', () => {
    const bad = { ...LESSON, practice: [{ ...LESSON.practice[0]!, section: 'bridge1' }] };
    expect(lessonSongProblems(bad, SONG)).toEqual(['The lesson song has no section "bridge1" (its sections: verse1, chorus1).']);
    expect(lessonSongProblems(LESSON, SONG)).toEqual([]);
    expect(sectionLoop(SONG, 'chorus1')).toEqual({ start: 8, end: 12 });
  });
});

describe('the practice settings and Check', () => {
  it('Check shows the rule’s message, then "Well done!" after the fader is moved into range', () => {
    const step = LESSON.practice[0]!;
    const st = practiceMixFor(undefined, KEY, step);
    expect(checkLine(step, st.settings)).toBe('The bass still covers the drums.');
    expect(checkLine(step, withTrim(st.settings, 'Bass', -10))).toBe('Now the bass is hard to hear.');
    expect(checkLine(step, withTrim(st.settings, 'Bass', 0))).toBe(WELL_DONE);
  });

  it('a fader sits at the centre of its slider where the step started it; its trim is the start plus the slider', () => {
    const step = LESSON.practice[0]!; // Bass starts 10 above the standard mix
    expect(faderPosition(step, step.start, 'Bass')).toBe(0);
    const moved = withFaderAt(step, step.start, 'Bass', -10);
    expect(moved.trims['Bass']).toBe(0);
    expect(faderPosition(step, moved, 'Bass')).toBe(-10);
    expect(checkLine(step, moved)).toBe(WELL_DONE);
    expect(faderPosition(step, step.start, 'Drums')).toBe(0); // a lane the start does not name is at the standard mix
  });

  it('a second step’s tab starts from its own start; the same step keeps the pupil’s settings', () => {
    const [verse, chorus] = LESSON.practice as [ProductionLesson['practice'][0], ProductionLesson['practice'][0]];
    const moved = { ...practiceMixFor(undefined, KEY, verse), settings: withTrim(verse.start, 'Bass', 0) };
    expect(practiceMixFor(moved, KEY, verse)).toBe(moved);
    expect(practiceMixFor(moved, KEY, chorus).settings).toBe(chorus.start);
    expect(practiceMixFor(moved, lessonKey('another-song'), verse).settings).toBe(verse.start);
  });
});

describe('the lesson page', () => {
  const html = renderToStaticMarkup(createElement(LessonPractice, { lesson: LESSON, song: SONG }));
  const text = html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ');

  it('shows each example as a pair of Play buttons, the steps as tabs, the task, a fader, Mute, Reset and Check', () => {
    expect(text).toContain('Play: Bass too loud');
    expect(text).toContain('Play: Bass in balance');
    expect(html.match(/role="tab"/gu)).toHaveLength(2);
    expect(text).toContain(LESSON.practice[0]!.task);
    expect(html).toMatch(/<input[^>]*type="range"[^>]*min="-24"[^>]*max="24"[^>]*step="1"[^>]*data-fader="Bass"[^>]*value="0"/u);
    expect(text).toContain('Mute');
    expect(text).toContain('Reset');
    expect(text).toContain('Check');
    expect(html).toContain('data-tutor-slot');
    expect(html).not.toContain('data-listening-volume');
  });

  it('shows readable part names, never PopStrings or PluckedSynths', () => {
    const step = {
      ...LESSON.practice[0]!,
      controls: [{ kind: 'fader', lane: 'PopStrings' }, { kind: 'mute', lane: 'PopStrings' }, { kind: 'fader', lane: 'PluckedSynths' }],
    } as ProductionLesson['practice'][0];
    const out = renderToStaticMarkup(createElement(LessonPractice, { lesson: { ...LESSON, practice: [step] }, song: SONG }));
    const visible = out.replace(/<[^>]+>/gu, ' ') + [...out.matchAll(/(?:aria-label|title|aria-valuetext)="([^"]*)"/gu)].map((m) => m[1]).join(' ');
    expect(visible).toContain('Strings');
    expect(visible).toContain('Plucked synths');
    expect(visible).not.toMatch(/PopStrings|PluckedSynths/u);
  });

  it('shows no dB number for the fader, only its position', () => {
    expect(text).not.toMatch(/dB|\+?10\b/u);
    expect(html).toContain('aria-valuetext="Bass level"');
  });

  it('shows the listening-volume slider on a step that asks for it', () => {
    const lesson = { ...LESSON, practice: [{ ...LESSON.practice[0]!, listeningVolume: true as const }] };
    expect(renderToStaticMarkup(createElement(LessonPractice, { lesson, song: SONG }))).toContain('data-listening-volume');
  });

  it('shows the three parts and a progress line with nothing done yet; Listen is left out when there are no examples', () => {
    expect(html).toContain('aria-label="Theory"');
    expect(html).toContain('aria-label="Listen"');
    expect(html).toContain('aria-label="Practice"');
    expect(text).toContain(LESSON.teaches);
    expect(text).toMatch(/Learn ?: not done yet .*Listen ?: not done yet .*Your turn ?: not done yet .*Done ?: not done yet/u);
    const out = renderToStaticMarkup(createElement(LessonPractice, { lesson: { ...LESSON, examples: [] }, song: SONG }));
    expect(out).not.toContain('aria-label="Listen"');
    expect(out.replace(/<[^>]+>/gu, ' ')).not.toMatch(/Listen ?: not done yet/u);
  });

  it('shows each fader upright, with no numbers', () => {
    expect(html).toMatch(/<input[^>]*type="range"[^>]*aria-orientation="vertical"[^>]*data-fader="Bass"/u);
  });

  it('names a section the song lacks instead of showing the practice', () => {
    const bad = { ...LESSON, examples: [{ ...LESSON.examples[0]!, section: 'outro9' }] };
    const out = renderToStaticMarkup(createElement(LessonPractice, { lesson: bad, song: SONG }));
    expect(out).toContain('role="alert"');
    expect(out).toContain('no section &quot;outro9&quot;');
  });

  it('is at /schools/production/:volume/:lesson, naming a lesson that is not there', () => {
    const out = renderToStaticMarkup(
      createElement(MemoryRouter, { initialEntries: ['/schools/production/1/13'] }, createElement(Routes, null, createElement(Route, { path: '/schools/*', element: createElement(SchoolRoutes) }))),
    );
    expect(out).toContain('role="alert"');
    expect(out).toContain('Volume 1 of the music production school has no lesson &quot;13&quot;');
  });
});

describe('missingLanes', () => {
  // The live engine's lanes for the Bright Pop lesson song: the sung tracks play only on their wet lanes.
  const LIVE = ['Drums', 'Bass', 'Pad', 'Guitar', 'Synths', 'PopStrings', 'edmSnareDrumRoll__bridge1', 'Vocal wet', 'Backing vocals 1 wet', 'Backing vocals 2 wet', 'Sample Transitions FX'];
  it('finds a sung track by its wet lanes', () => {
    expect(missingLanes(['Vocal', 'Backing vocals 1', 'Bass'], LIVE)).toEqual([]);
  });
  it('finds a sung track by a section-lifted wet lane', () => {
    expect(missingLanes(['Vocal'], ['Drums', 'Vocal wet+chorus'])).toEqual([]);
  });
  it('names a part the song has no lane for', () => {
    expect(missingLanes(['Loop', 'Vocal'], LIVE)).toEqual(['Loop']);
  });
});

describe('preparing the lesson', () => {
  it('opens behind an overlay that says the lesson is being prepared', () => {
    const out = renderToStaticMarkup(createElement(LessonPractice, { lesson: LESSON, song: SONG }));
    expect(out).toContain('data-preparing');
    expect(out).toContain('Preparing the lesson…');
  });
});
