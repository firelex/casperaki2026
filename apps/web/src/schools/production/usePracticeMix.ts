// The pupil's settings for one practice step: they start from the step's `start` (the mix that is wrong) and go back
// to it on Reset, on another step and on another lesson. What is heard is applied to the player by LessonAudio
// (lessonAudio.ts): the examples and the practice share one loaded song, and only the part playing sets its mix.

import { useState } from 'react';

import { knobOf } from './check';
import { KNOBS, type KnobKind } from './knobs';
import type { MixSettings, PracticeStep } from './lesson';

export interface PracticeMixState {
  readonly key: string;
  readonly step: PracticeStep;
  readonly settings: MixSettings;
}

/** The state for `key` and `step`: kept while both are the same, else the step's start. */
export function practiceMixFor(prev: PracticeMixState | undefined, key: string, step: PracticeStep): PracticeMixState {
  return prev && prev.key === key && prev.step === step ? prev : { key, step, settings: step.start };
}

/** Reset: the step's start again, for the same key and step. */
export function practiceMixReset(st: PracticeMixState): PracticeMixState {
  return { key: st.key, step: st.step, settings: st.step.start };
}

/** The settings with one lane's fader at `db` (dB from the song's standard mix). */
export function withTrim(s: MixSettings, lane: string, db: number): MixSettings {
  if (!Number.isFinite(db)) throw new Error(`withTrim: the level of "${lane}" must be a number of dB, got ${db}`);
  return { ...s, trims: { ...s.trims, [lane]: db } };
}

/** Where a lane's fader sits on its slider: the movement from the step's start (0 = where the step started it). */
export function faderPosition(step: PracticeStep, s: MixSettings, lane: string): number {
  return (s.trims[lane] ?? 0) - (step.start.trims[lane] ?? 0); // a lane missing from trims is at the standard mix (0)
}

/** The settings with one lane's fader moved to `position` on its slider: its trim is the start's plus the position. */
export function withFaderAt(step: PracticeStep, s: MixSettings, lane: string, position: number): MixSettings {
  return withTrim(s, lane, (step.start.trims[lane] ?? 0) + position);
}

/** The settings with one knob at `steps` from the standard mix. */
export function withKnob(s: MixSettings, lane: string, knob: KnobKind, steps: number): MixSettings {
  if (!Number.isInteger(steps)) throw new Error(`withKnob: the ${knob} knob of "${lane}" must be a whole number of steps, got ${steps}`);
  const def = KNOBS[knob];
  if (steps < def.min || steps > def.max) throw new Error(`withKnob: the ${knob} knob of "${lane}" goes from ${def.min} to ${def.max}, not ${steps}`);
  return { ...s, knobs: { ...s.knobs, [lane]: { ...s.knobs?.[lane], [knob]: steps } } };
}

/** How far a knob's slider runs each way from where the step started it: its whole travel, so either end stop can be
 *  reached from any start. Like a fader, the slider is centred on the start and shows only the movement from it. */
export const knobTravel = (knob: KnobKind): number => KNOBS[knob].max - KNOBS[knob].min;

/** Where a knob sits on its slider: the movement from the step's start (0 = where the step started it). */
export function knobPosition(step: PracticeStep, s: MixSettings, lane: string, knob: KnobKind): number {
  return knobOf(s, lane, knob) - knobOf(step.start, lane, knob);
}

/** The settings with one knob moved to `position` on its slider: the start's setting plus the position, held at the
 *  knob's end stops (a knob turned past its end stays there, as a real one does). */
export function withKnobAt(step: PracticeStep, s: MixSettings, lane: string, knob: KnobKind, position: number): MixSettings {
  const def = KNOBS[knob];
  return withKnob(s, lane, knob, Math.min(def.max, Math.max(def.min, knobOf(step.start, lane, knob) + Math.round(position))));
}

/** The settings with one lane muted or not. */
export function withMuted(s: MixSettings, lane: string, on: boolean): MixSettings {
  const muted = s.muted.filter((l) => l !== lane);
  return { ...s, muted: on ? [...muted, lane] : muted };
}

/** The settings with one lane soloed or not. */
export function withSolo(s: MixSettings, lane: string, on: boolean): MixSettings {
  const solo = s.solo.filter((l) => l !== lane);
  return { ...s, solo: on ? [...solo, lane] : solo };
}

/** The practice settings of `step` on the song played under `key`; a new key or step starts again from its start. */
export function usePracticeMix(key: string, step: PracticeStep): { settings: MixSettings; set(next: MixSettings): void; reset(): void } {
  const [stored, setStored] = useState<PracticeMixState>(() => practiceMixFor(undefined, key, step));
  const current = practiceMixFor(stored, key, step);
  if (current !== stored) setStored(current);
  return {
    settings: current.settings,
    set: (next) => setStored({ key, step, settings: next }),
    reset: () => setStored(practiceMixReset(current)),
  };
}
