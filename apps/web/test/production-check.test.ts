import { describe, expect, it } from 'vitest';
import { checkStep, settingsInWords } from '../src/schools/production/check';
import type { MixSettings, PracticeStep } from '../src/schools/production/lesson';

const mix = (m: Partial<MixSettings> = {}): MixSettings => ({ trims: {}, muted: [], solo: [], ...m });
const step = (over: Partial<PracticeStep> = {}): PracticeStep => ({
  label: 'Verse', task: 'Balance it', section: 'verse1', start: mix(),
  controls: [{ kind: 'fader', lane: 'bass' }],
  rules: [{ kind: 'fader', lane: 'bass', min: -6, max: -2, tooLow: 'Too low', tooHigh: 'Too high' }],
  ...over,
});

describe('checkStep', () => {
  it('passes inside the range and at both ends', () => {
    for (const v of [-4, -6, -2]) expect(checkStep(step(), mix({ trims: { bass: v } }))).toEqual({ ok: true });
  });
  it('reports tooLow and tooHigh outside the range', () => {
    expect(checkStep(step(), mix({ trims: { bass: -7 } }))).toEqual({ ok: false, message: 'Too low' });
    expect(checkStep(step(), mix({ trims: { bass: 0 } }))).toEqual({ ok: false, message: 'Too high' });
  });
  it('counts a lane absent from trims as 0', () => {
    expect(checkStep(step({ rules: [{ kind: 'fader', lane: 'bass', min: -1, max: 1, tooLow: 'L', tooHigh: 'H' }] }), mix())).toEqual({ ok: true });
  });
  it('reports a muted rule wrong', () => {
    const s = step({ rules: [{ kind: 'muted', lane: 'drums', want: true, wrong: 'Mute the drums' }] });
    expect(checkStep(s, mix())).toEqual({ ok: false, message: 'Mute the drums' });
    expect(checkStep(s, mix({ muted: ['drums'] }))).toEqual({ ok: true });
  });
  it('does not pass while a part is soloed, if the step offers Solo', () => {
    const withSolo = step({ controls: [{ kind: 'fader', lane: 'bass' }, { kind: 'solo', lane: 'bass' }] });
    expect(checkStep(withSolo, mix({ trims: { bass: -4 }, solo: ['bass'] }))).toEqual({ ok: false, message: 'Switch Solo off and listen to the whole song first.' });
    expect(checkStep(withSolo, mix({ trims: { bass: -4 } }))).toEqual({ ok: true });
    expect(checkStep(step(), mix({ trims: { bass: -4 }, solo: ['bass'] }))).toEqual({ ok: true });
  });
  it('reports the first failing rule in order', () => {
    const s = step({ rules: [
      { kind: 'muted', lane: 'drums', want: true, wrong: 'first' },
      { kind: 'fader', lane: 'bass', min: -6, max: -2, tooLow: 'second', tooHigh: 'second' },
    ] });
    expect(checkStep(s, mix())).toEqual({ ok: false, message: 'first' });
  });
});

describe('settingsInWords', () => {
  const s = step({ start: mix({ trims: { bass: -3 } }) });
  const words = (v: number) => settingsInWords(s, mix({ trims: { bass: v } }));
  it('gives each scale band, without digits', () => {
    expect(words(-3)).toEqual(['Bass: as it started.']);
    expect(words(-2)).toEqual(['Bass: a little higher than it started.']);
    expect(words(-5)).toEqual(['Bass: a little lower than it started.']);
    expect(words(0)).toEqual(['Bass: clearly higher than it started.']);
    expect(words(-9)).toEqual(['Bass: clearly lower than it started.']);
    expect(words(5)).toEqual(['Bass: much higher than it started.']);
    expect(words(-12)).toEqual(['Bass: much lower than it started.']);
    for (const v of [-3, -2, -5, 0, -9, 5, -12]) expect(words(v).join(' ')).not.toMatch(/\d/);
  });
  it('treats a missing trim as 0 on either side', () => {
    expect(settingsInWords(step(), mix())).toEqual(['Bass: as it started.']);
    expect(settingsInWords(step({ start: mix({ trims: { bass: -3 } }) }), mix())).toEqual(['Bass: clearly higher than it started.']);
  });
  it('says muted and soloed, once per lane in controls order, combined in one line', () => {
    const t = step({ controls: [
      { kind: 'fader', lane: 'bass' }, { kind: 'mute', lane: 'drums' }, { kind: 'solo', lane: 'vocal' }, { kind: 'mute', lane: 'bass' },
    ] });
    expect(settingsInWords(t, mix({ trims: { bass: -2 }, muted: ['drums', 'bass'], solo: ['vocal'] }))).toEqual([
      'Bass: a little lower than it started, muted.',
      'Drums: muted.',
      'Vocal: soloed (heard alone).',
    ]);
    expect(settingsInWords(t, mix())).toEqual(['Bass: as it started.', 'Drums: as it started.', 'Vocal: as it started.']);
  });
});
