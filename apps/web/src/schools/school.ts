// What the schools (piano, drums, production) have in common: volumes of exercises, found by the page's address. The pages
// (src/pages/School*.tsx) show any school; what differs (the score, the instrument, the sound) comes with the school.

import type { ComponentType } from 'react';

import type { Song } from '@casperaki/song-schema';

/** What every school's item (a piano or drum exercise, a production lesson) has: a number, a title, what it teaches. */
export interface SchoolItem {
  readonly number: number;
  readonly title: string;
  readonly teaches: string;
}

export interface SchoolExercise extends SchoolItem {
  /** Beats a bar. */
  readonly meter: 3 | 4;
  readonly bpm: number;
  readonly bars: number;
  /** Credit for a public-domain melody the exercise uses on purpose, e.g. "Traditional (France)". */
  readonly source?: string;
}

export interface SchoolVolume<I extends SchoolItem> {
  readonly number: number;
  readonly title: string;
  readonly topic: string;
  /** None yet: the volume shows as "Coming soon". */
  readonly exercises: readonly I[];
}

/** The score's lines: how many bars on each, and the staff's width (abcjs units). */
export interface ScoreLayout {
  readonly barsPerLine: number;
  readonly staffWidth: number;
}

/** What every school has, instrument or not: volumes of items, and the small print on an item's card. */
export interface SchoolCatalogue<I extends SchoolItem> {
  readonly id: 'piano' | 'drums' | 'production';
  readonly title: string;
  readonly intro: string;
  readonly volumes: readonly SchoolVolume<I>[];
  /** What the school calls one of its items in its pages and errors: "exercise" or "lesson". */
  readonly itemName: 'exercise' | 'lesson';
  /** The small print at the foot of an item's card, e.g. "4/4 · 8 bars" or "Theory and practice". */
  cardNote(item: I): string;
}

export interface School<E extends SchoolExercise> extends SchoolCatalogue<E> {
  readonly id: 'piano' | 'drums';
  /** What the brain is asked to play for an exercise at a tempo (the same body is the same sound). */
  request(exercise: E, bpm: number): object;
  /** The song for that request, and the name of the sound it plays on when there is one to show. */
  song(body: object, signal: AbortSignal): Promise<{ song: Song; soundName?: string }>;
  /** The exercise's score, following the beat; `layout` in full screen. */
  readonly Score: ComponentType<{ exercise: E; beat: number | undefined; layout?: ScoreLayout }>;
  /** The height of one line of the score (abcjs units), for the full-screen layout. */
  readonly lineUnits: number;
  /** The instrument being played, filling its box. */
  readonly Instrument: ComponentType<{ exercise: E; beat: number | undefined; bpm: number; threeD: boolean }>;
  /** The full-screen button that shows the instrument. */
  readonly instrumentName: string;
  /** The switch between the 3D instrument and a flat one, for a school that has both. */
  readonly ViewToggle?: ComponentType<{ exercise: E; threeD: boolean; onChange(threeD: boolean): void }>;
}

/** The exercise's beats (whole bars of its meter). */
export const exerciseBeats = (ex: SchoolExercise): number => ex.bars * ex.meter;

/** The loop (song seconds at `bpm`): the exercise itself, from its start to its last bar's end. The song around it is in
 *  whole 4/4 bars, so a 3/4 exercise may have silence after its end, which the loop leaves out. */
export function exerciseLoop(ex: SchoolExercise, bpm: number): { start: number; end: number } {
  return { start: 0, end: (exerciseBeats(ex) * 60) / bpm };
}

type Named<I extends SchoolItem> = Pick<SchoolCatalogue<I>, 'title' | 'volumes' | 'itemName'>;

/** The volume an address names ("1"), or an error naming what is not there. */
export function findVolume<I extends SchoolItem>(school: Named<I>, volume: string): { volume: SchoolVolume<I> } | { error: string } {
  const v = /^\d+$/u.test(volume) ? school.volumes.find((x) => x.number === Number(volume)) : undefined;
  return v ? { volume: v } : { error: `The ${school.title.toLowerCase()} has no volume "${volume}".` };
}

/** The exercise an address names (volume "1", exercise "16"), or an error naming what is not there. */
export function findExercise<I extends SchoolItem>(school: Named<I>, volume: string, exercise: string): { volume: SchoolVolume<I>; exercise: I } | { error: string } {
  const found = findVolume(school, volume);
  if ('error' in found) return found;
  const e = /^\d+$/u.test(exercise) ? found.volume.exercises.find((x) => x.number === Number(exercise)) : undefined;
  return e ? { volume: found.volume, exercise: e } : { error: `Volume ${found.volume.number} of the ${school.title.toLowerCase()} has no ${school.itemName} "${exercise}".` };
}
