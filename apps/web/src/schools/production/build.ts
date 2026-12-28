// How the lessons of volumes 2 to 8 are written: the same small helpers as volume 1 (volume1.ts keeps its own), plus the
// knobs (knobs.ts). Every target centres on the song's standard mix (0); a starting change is big enough to hear and to
// fail the check; what the pupil reads never holds a dB number; every step keeps a part that plays as the song has it,
// with no control, for the ear to judge against (test/production-volumes.test.ts).

import type { KnobKind } from './knobs';
import type { Control, KnobRule, MixSettings, Rule } from './lesson';

/** The song's standard mix: nothing changed. */
export const STANDARD: MixSettings = { trims: {}, muted: [], solo: [] };
export const mix = (m: Partial<MixSettings>): MixSettings => ({ ...STANDARD, ...m });

export const fader = (lane: string): Control => ({ kind: 'fader', lane });
export const mute = (lane: string): Control => ({ kind: 'mute', lane });
export const solo = (lane: string): Control => ({ kind: 'solo', lane });
export const knob = (lane: string, k: KnobKind): Control => ({ kind: 'knob', lane, knob: k });

export const level = (lane: string, min: number, max: number, tooLow: string, tooHigh: string): Rule => ({ kind: 'fader', lane, min, max, tooLow, tooHigh });
/** The lane must be playing (not muted). */
export const playing = (lane: string, wrong: string): Rule => ({ kind: 'muted', lane, want: false, wrong });
/** The lane must be muted. */
export const silenced = (lane: string, wrong: string): Rule => ({ kind: 'muted', lane, want: true, wrong });
/** A knob must be within min..max steps of the standard mix. */
export const turned = (lane: string, k: KnobKind, min: number, max: number, tooLow: string, tooHigh: string): KnobRule => ({ kind: 'knob', lane, knob: k, min, max, tooLow, tooHigh });
