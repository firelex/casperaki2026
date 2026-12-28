import type { SchoolItem } from '../school';
import type { KnobKind } from './knobs';

/**
 * The pupil's changes from the song's standard mix: dB per lane (0 = standard), muted and soloed lanes, and the knobs
 * of volumes 2 to 8 (knobs.ts): steps from the standard mix per part (MASTER for the whole song) and knob. A lane
 * missing from `trims`, and a knob missing from `knobs` (or no `knobs` at all), is at the standard mix (0): the
 * specified rule.
 */
export interface MixSettings {
  readonly trims: Readonly<Record<string, number>>;
  readonly muted: readonly string[];
  readonly solo: readonly string[];
  readonly knobs?: Readonly<Record<string, Readonly<Partial<Record<KnobKind, number>>>>>;
}
/** A control the step offers. A knob's `lane` is its part, or MASTER (knobs.ts) for a knob on the whole song. */
export type Control = { kind: 'fader'; lane: string } | { kind: 'mute'; lane: string } | { kind: 'solo'; lane: string } | { kind: 'knob'; lane: string; knob: KnobKind };
export type Rule =
  | { kind: 'fader'; lane: string; min: number; max: number; tooLow: string; tooHigh: string }
  | { kind: 'muted'; lane: string; want: boolean; wrong: string };
/** A knob's setting must be within min..max (steps from the standard mix), as a fader rule. */
export interface KnobRule { readonly kind: 'knob'; readonly lane: string; readonly knob: KnobKind; readonly min: number; readonly max: number; readonly tooLow: string; readonly tooHigh: string }
export interface PracticeStep {
  readonly label: string;          // "Verse", "Chorus", or the lesson's title for a one-step lesson
  readonly task: string;           // what the pupil is asked to do, in their words
  readonly section: string;        // the song section looped, e.g. "chorus1"
  /** The loop runs on from `section` to the end of this later section (a pre-chorus into its chorus, say). */
  readonly through?: string;
  readonly start: MixSettings;     // the starting changes that make it wrong
  readonly controls: readonly Control[];
  readonly rules: readonly Rule[]; // all must hold; the first that fails is reported
  /** The knob rules, checked after `rules` in the same way. */
  readonly knobRules?: readonly KnobRule[];
  readonly listeningVolume?: true; // the page's own volume slider (never part of the mix)
}
export interface Example {
  readonly label: string;
  readonly section: string;
  /** As PracticeStep.through. */
  readonly through?: string;
  readonly a: { readonly label: string; readonly mix: MixSettings };
  readonly b: { readonly label: string; readonly mix: MixSettings };
}
export interface ProductionLesson extends SchoolItem {
  readonly song: string;                 // a lesson song id (Task 4)
  readonly theory: readonly string[];    // paragraphs, plain text
  readonly examples: readonly Example[];
  readonly practice: readonly PracticeStep[];
}
/** A fader shows only the movement from where the step started it: its slider runs ±FADER_TRAVEL_DB around the start
 *  (centred there), and the lane's trim is the start's trim plus the slider's value. */
export const FADER_TRAVEL_DB = 24; export const FADER_STEP_DB = 1;
