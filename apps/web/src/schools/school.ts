// What the schools (piano, drums, production) have in common: volumes of exercises, found by the page's address. The pages
// (src/pages/School*.tsx) show any school; what differs (the score, the instrument, the sound) comes with the school.

import type { ComponentType, ReactNode } from 'react';

import type { Song } from '@casperaki/song-schema';
import type { TimeSignature } from '@casperaki/song-schema/time-signature';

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
  /** The school's own settings, shown on its page (the piano school: who does the talking, the keyboard's sound). */
  readonly Settings?: ComponentType;
  /** Sections beside the volumes, shown after them as cards (the piano school: Pieces). */
  readonly sections?: readonly SchoolSection[];
}

/** A section of a school beside its volumes: a card on the school's page linking to its own pages. */
export interface SchoolSection {
  readonly to: string;
  readonly title: string;
  readonly topic: string;
  /** The small print at the card's foot, e.g. "27 pieces". */
  readonly note: string;
}

/** A school that listens to the child (the piano school with a MIDI keyboard): while `following`, the score and the
 *  instrument go by `beat` (the next note to play) instead of the play clock. */
export interface ListenState {
  /** Start listening was pressed: the instrument takes taps, and the child's keys are followed. */
  readonly listening: boolean;
  /** The piece is playing back (Play): the instrument shows it, not the keys pressed. */
  readonly playing: boolean;
  /** The instrument shows the keys the child plays (listening, or a key played since the piece last played back). */
  readonly live: boolean;
  /** Naming notes (playing, not following the piece): the beat of the note the key played, lit in the score. */
  readonly namedBeat?: number;
  readonly following: boolean;
  /** A key tapped or clicked on the instrument. */
  readonly press: (pitch: number, on: boolean) => void;
  /** The computer key printed on each piano key. */
  readonly keyLabels: ReadonlyMap<number, string>;
  readonly beat: number | undefined;
  /** The keys held down now, and the key the tutor lights. */
  readonly held: readonly number[];
  /** The hand and finger each held key was played with (the hands move when a key is out of reach). */
  readonly heldFingers: ReadonlyMap<number, { readonly hand: 'right' | 'left'; readonly finger: number }>;
  readonly highlight?: number;
  /** A check-up's tasks heard so far. */
  readonly ticks?: readonly boolean[];
  /** Shown above the score: the keyboard's status, the tutor's words, the end of the piece. */
  readonly bar: ReactNode;
}

/** What an item's page shows: the Play controls (something to hear) and the score (something to read). */
export interface ItemView {
  readonly play: boolean;
  readonly score: boolean;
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
  readonly Instrument: ComponentType<{ exercise: E; beat: number | undefined; bpm: number; threeD: boolean; listen?: ListenState }>;
  /** The page's layout in and out of full screen: the controls and the lesson in a column on the left, the score and
   *  the instrument filling the right (the piano school); else bars above the score. */
  readonly sideColumn?: boolean;
  /** Full screen starts with the instrument shown under the score (else hidden until its button is pressed). */
  readonly instrumentInFullScreen?: boolean;
  /** The full-screen button that shows the instrument. */
  readonly instrumentName: string;
  /** The switch between the 3D instrument and a flat one, for a school that has both. */
  readonly ViewToggle?: ComponentType<{ exercise: E; threeD: boolean; onChange(threeD: boolean): void }>;
  /** What goes with the item between its heading and its score (the piano school: drawing, parent's note, Learn text). */
  /** `column`: in the full-screen column on the left (stacked, narrow). */
  readonly Lesson?: ComponentType<{ exercise: E; listen?: ListenState; column?: boolean }>;
  /** Run on the first Play of a visit to the item, before the music (the piano school: Casperaki's opening line). */
  readonly beforeFirstPlay?: (exercise: E) => Promise<void>;
  /** What the item's page shows; every item has Play and a score when absent. */
  readonly itemView?: (exercise: E) => ItemView;
  /** Listening to the child (a hook, called on every render of the item's page). */
  readonly useListen?: (exercise: E, opts: { playing: boolean; nextHref: string | undefined }) => ListenState | undefined;
}

/** The exercise's metre: its quarter notes a bar as three-four or common time (the schools have no six-eight). */
export function exerciseTimeSignature(ex: Pick<SchoolExercise, 'meter'>): TimeSignature {
  if (ex.meter === 3) return '3/4';
  if (ex.meter === 4) return '4/4';
  throw new Error(`exerciseTimeSignature: meter ${String(ex.meter)} is not 3 or 4`);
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
