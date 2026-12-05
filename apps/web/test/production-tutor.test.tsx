// The production school's tutor panel: what each message carries (the lesson's words, the song id, the settings in
// words as they are now) and the note that the chat is not saved. The chat thread itself is replaced by a recorder.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const thread = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock('@teamsuzie/ui', () => ({
  ChatThread: (props: Record<string, unknown>) => {
    thread.props.push(props);
    return null;
  },
}));

import type { MixSettings, PracticeStep, ProductionLesson } from '../src/schools/production/lesson';
import { controlsInWords, settingsInWords, type CheckResult } from '../src/schools/production/check';

import { partName } from '../src/schools/production/partName';

const { TutorPanel } = await import('../src/schools/production/TutorPanel');

const START: MixSettings = { trims: { Bass: 8 }, muted: [], solo: [] };
const STEP: PracticeStep = {
  label: 'Balance', task: 'Make the bass sit under the kick.', section: 'chorus1', start: START,
  controls: [{ kind: 'fader', lane: 'Bass' }, { kind: 'mute', lane: 'Drums' }],
  rules: [{ kind: 'fader', lane: 'Bass', min: -4, max: 0, tooLow: 'secret too low', tooHigh: 'secret too high' }],
};
const LESSON = {
  id: 'balance', number: 1, title: 'Balance the bass', blurb: 'b', song: 'lesson-1-song', theory: ['The bass carries the low notes.', 'The kick hits.'],
  examples: [], practice: [STEP],
} as unknown as ProductionLesson;

function sent(settings: MixSettings, checkResult: CheckResult = 'not checked yet'): Record<string, unknown> {
  thread.props.length = 0;
  const html = renderToStaticMarkup(createElement(TutorPanel, { lesson: LESSON, step: STEP, settings, checkResult }));
  expect(html).toContain('Your chat is not saved.');
  expect(html).not.toMatch(/dB/u);
  return thread.props.at(-1)!;
}

describe('the tutor panel', () => {
  it('posts to the school route with the lesson, the song id and the current settings in words', () => {
    const now: MixSettings = { trims: { Bass: 5 }, muted: ['Drums'], solo: [] };
    const props = sent(now);
    expect(props.endpoint).toBe('/api/assistant/school-chat');
    expect(props.extraBody).toEqual({
      lesson: { title: 'Balance the bass', theory: LESSON.theory, task: 'Make the bass sit under the kick.' },
      songId: 'lesson-1-song',
      settings: settingsInWords(STEP, now),
      controls: ['Bass fader', 'Drums mute'],
      checkResult: 'not checked yet',
    });
    expect(settingsInWords(STEP, now)).toEqual(['Bass: clearly lower than it started.', 'Drums: muted.']);
  });

  it('sends the result of the last check in words, never the rule\'s message', () => {
    for (const r of ['not checked yet', 'the last check passed', 'the last check did not pass yet'] as const) {
      expect((sent(START, r).extraBody as { checkResult: string }).checkResult).toBe(r);
    }
    expect(JSON.stringify(thread.props.at(-1))).not.toContain('secret');
  });

  it('says the offered controls in words', () => {
    const step = { ...STEP, controls: [{ kind: 'fader', lane: 'PopStrings' }, { kind: 'solo', lane: 'Bass' }] } as PracticeStep;
    expect(controlsInWords(step)).toEqual(['Strings fader', 'Bass solo']);
  });

  it('names parts as the page does', () => {
    const step = { ...STEP, controls: [{ kind: 'fader', lane: 'PopStrings' }, { kind: 'fader', lane: 'PluckedSynths' }] } as PracticeStep;
    expect(settingsInWords(step, { trims: {}, muted: [], solo: [] })).toEqual(['Strings: as it started.', 'Plucked synths: as it started.']);
    // The brain keeps the same two-entry table (READABLE_LANES in schoolRoute.ts); its test checks the same pairs.
    expect(partName('PopStrings')).toBe('Strings');
    expect(partName('PluckedSynths')).toBe('Plucked synths');
  });

  it('sends the settings as they are at each render, and never the check\'s rules', () => {
    const a = sent({ trims: { Bass: 8 }, muted: [], solo: [] }).extraBody as { settings: string[] };
    const b = sent({ trims: { Bass: -5 }, muted: [], solo: [] }).extraBody as { settings: string[] };
    expect(a.settings).not.toEqual(b.settings);
    expect(JSON.stringify([a, b])).not.toMatch(/secret|tooLow|"min"|"max"/u);
  });
});
