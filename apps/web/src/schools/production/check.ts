import { partName } from './partName';
import type { MixSettings, PracticeStep } from './lesson';

// A lane missing from `trims` counts as 0 (the standard mix); this is the specified rule.
const trimOf = (m: MixSettings, lane: string): number => m.trims[lane] ?? 0;

export function checkStep(step: PracticeStep, s: MixSettings): { ok: true } | { ok: false; message: string } {
  if (step.controls.some((c) => c.kind === 'solo') && s.solo.length > 0) {
    return { ok: false, message: 'Switch Solo off and listen to the whole song first.' };
  }
  for (const rule of step.rules) {
    if (rule.kind === 'fader') {
      const v = trimOf(s, rule.lane);
      if (v < rule.min) return { ok: false, message: rule.tooLow };
      if (v > rule.max) return { ok: false, message: rule.tooHigh };
    } else if (s.muted.includes(rule.lane) !== rule.want) {
      return { ok: false, message: rule.wrong };
    }
  }
  return { ok: true };
}

function faderWords(delta: number): string {
  const size = Math.round(Math.abs(delta));
  if (size === 0) return 'as it started';
  const dir = delta > 0 ? 'higher' : 'lower';
  if (size <= 2) return `a little ${dir} than it started`;
  if (size <= 6) return `clearly ${dir} than it started`;
  return `much ${dir} than it started`;
}

/** The pupil's settings for the tutor, in words relative to the step's start; never a number. */
export function settingsInWords(step: PracticeStep, s: MixSettings): string[] {
  const lanes: string[] = [];
  for (const c of step.controls) if (!lanes.includes(c.lane)) lanes.push(c.lane);
  return lanes.map((lane) => {
    const mine = step.controls.filter((c) => c.lane === lane);
    const facts: string[] = [];
    let fader: string | undefined;
    if (mine.some((c) => c.kind === 'fader')) fader = faderWords(trimOf(s, lane) - trimOf(step.start, lane));
    if (fader !== undefined && fader !== 'as it started') facts.push(fader);
    if (mine.some((c) => c.kind === 'mute') && s.muted.includes(lane)) facts.push('muted');
    if (mine.some((c) => c.kind === 'solo') && s.solo.includes(lane)) facts.push('soloed (heard alone)');
    if (facts.length === 0) facts.push('as it started');
    return `${partName(lane)}: ${facts.join(', ')}.`;
  });
}

/** The controls the step offers, in words for the tutor (for example "Pad fader", "Bass mute", "Bass solo"). */
export function controlsInWords(step: PracticeStep): string[] {
  return step.controls.map((c) => `${partName(c.lane)} ${c.kind}`);
}

/** What the last Check said for the step's current settings, in words for the tutor (never the rule's message or a range). */
export type CheckResult = 'not checked yet' | 'the last check passed' | 'the last check did not pass yet';
