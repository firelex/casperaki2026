import { KNOBS, MASTER, type KnobKind } from './knobs';
import { partName } from './partName';
import type { MixSettings, PracticeStep } from './lesson';

// A lane missing from `trims` counts as 0 (the standard mix); this is the specified rule.
const trimOf = (m: MixSettings, lane: string): number => m.trims[lane] ?? 0;

/** A knob's setting (steps from the standard mix); a knob the settings do not name is at the standard mix (0), the
 *  specified rule, as for a trim. */
export const knobOf = (m: MixSettings, lane: string, knob: KnobKind): number => m.knobs?.[lane]?.[knob] ?? 0;

/** The name of a control's part for the pupil and the tutor: "Whole song" for a knob on the master bus. */
export const controlPartName = (lane: string): string => (lane === MASTER ? 'Whole song' : partName(lane));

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
  for (const rule of step.knobRules ?? []) {
    const v = knobOf(s, rule.lane, rule.knob);
    if (v < rule.min) return { ok: false, message: rule.tooLow };
    if (v > rule.max) return { ok: false, message: rule.tooHigh };
  }
  return { ok: true };
}

function faderWords(delta: number, up = 'higher', down = 'lower'): string {
  const size = Math.round(Math.abs(delta));
  if (size === 0) return 'as it started';
  const dir = delta > 0 ? up : down;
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
    for (const c of mine) {
      if (c.kind !== 'knob') continue;
      const words = faderWords(knobOf(s, lane, c.knob) - knobOf(step.start, lane, c.knob), 'more', 'less');
      if (words !== 'as it started') facts.push(`${KNOBS[c.knob].label.toLowerCase()} knob ${words}`);
    }
    if (facts.length === 0) facts.push('as it started');
    return `${controlPartName(lane)}: ${facts.join(', ')}.`;
  });
}

/** The controls the step offers, in words for the tutor (for example "Pad fader", "Bass mute", "Bass solo"). */
export function controlsInWords(step: PracticeStep): string[] {
  return step.controls.map((c) => (c.kind === 'knob' ? `${controlPartName(c.lane)} ${KNOBS[c.knob].label.toLowerCase()} knob` : `${partName(c.lane)} ${c.kind}`));
}

/** What the last Check said for the step's current settings, in words for the tutor (never the rule's message or a range). */
export type CheckResult = 'not checked yet' | 'the last check passed' | 'the last check did not pass yet';
