import type { SchoolItem } from '../school';

/** The pupil's changes from the song's standard mix: dB per lane (0 = standard), muted and soloed lanes. */
export interface MixSettings { readonly trims: Readonly<Record<string, number>>; readonly muted: readonly string[]; readonly solo: readonly string[] }
export type Control = { kind: 'fader'; lane: string } | { kind: 'mute'; lane: string } | { kind: 'solo'; lane: string };
export type Rule =
  | { kind: 'fader'; lane: string; min: number; max: number; tooLow: string; tooHigh: string }
  | { kind: 'muted'; lane: string; want: boolean; wrong: string };
export interface PracticeStep {
  readonly label: string;          // "Verse", "Chorus", or the lesson's title for a one-step lesson
  readonly task: string;           // what the pupil is asked to do, in their words
  readonly section: string;        // the song section looped, e.g. "chorus1"
  readonly start: MixSettings;     // the starting changes that make it wrong
  readonly controls: readonly Control[];
  readonly rules: readonly Rule[]; // all must hold; the first that fails is reported
  readonly listeningVolume?: true; // lesson 8: the page's own volume slider
}
export interface Example { readonly label: string; readonly section: string; readonly a: { readonly label: string; readonly mix: MixSettings }; readonly b: { readonly label: string; readonly mix: MixSettings } }
export interface ProductionLesson extends SchoolItem {
  readonly song: string;                 // a lesson song id (Task 4)
  readonly theory: readonly string[];    // paragraphs, plain text
  readonly examples: readonly Example[];
  readonly practice: readonly PracticeStep[];
}
/** A fader shows only the movement from where the step started it: its slider runs ±FADER_TRAVEL_DB around the start
 *  (centred there), and the lane's trim is the start's trim plus the slider's value. */
export const FADER_TRAVEL_DB = 24; export const FADER_STEP_DB = 1;
