import { useMemo } from 'react';

import { playbackApi } from '../../api/playback';
import { schoolsApi } from '../../api/schools';
import { HandModeToggle, Keyboard } from '../../editor/sequencer/LearnView';
import { PianoHand } from '../../editor/sequencer/PianoHand';
import { Score } from '../../editor/sequencer/Score';
import { exerciseBeats, exerciseTimeSignature, type School } from '../school';
import type { Exercise } from './exercise';
import { liveNotes } from './liveHands';
import { speakIntro } from './intro';
import { pianoPayload } from './pianoSound';
import { LessonPanel } from './LessonPanel';
import { pianoVoice } from '../../audio/pianoVoice';
import { readSchoolMode } from './settings';
import { PianoSettings } from './PianoSettings';
import { exerciseRequest, schoolScoreNotes, staffOfHand } from './playback';
import { usePianoListen } from './usePianoListen';
import { PIECES } from './pieces';
import { PIANO_SCHOOL } from './volumes';

/** The key the tutor shows, and the keys a Learn page points at. */
const SHOWN = '#f59e0b';
/** The keys the child holds down. */
const HELD = '#ff0000';
/** The lowest and highest keys the computer keys play, and middle C: always on the keyboard. */
const TYPED_RANGE = [53, 60, 70];
const NO_KEYS: readonly number[] = [];
const NO_FINGERS: ReadonlyMap<number, { hand: 'right' | 'left'; finger: number }> = new Map();
/** The index keyboard's range: the computer keys' lowest and highest keys (zero-length notes never sound). */
const TYPED_INDEX = [53, 70].map((pitch) => ({ pitch, start: 0, length: 0 }));

/** The piano school: the score on two staves (the right hand's notes on the treble staff, the left hand's on the bass
 *  staff, the fingers above the notes, the words under them) and the keyboard with the hands playing (3D, or the flat
 *  keys with the finger numbers), middle C in the centre. */
export const PIANO: School<Exercise> = {
  id: 'piano',
  title: 'Piano school',
  intro:
    "For a child from the age of 3, built on Ferdinand Beyer's Vorschule im Klavierspiel (Op. 101): finger numbers and black keys first, then middle C, the staff and Beyer's own exercises. A parent reads the notes out; with a MIDI keyboard plugged in, Casperaki listens and follows along.",
  itemName: 'exercise',
  cardNote: (e) => `${e.meter}/4 · ${e.bars} bars`,
  volumes: PIANO_SCHOOL,
  sections: [
    {
      to: '/schools/piano/pieces',
      title: 'Pieces',
      topic: 'Pieces for both hands: the Anna Magdalena Bach notebook, Handel, Mozart, Schumann, Tchaikovsky and Burgmüller, and Schubert\'s Impromptus.',
      note: `${PIECES.length} pieces`,
    },
  ],
  request: exerciseRequest,
  song: async (body, signal) => {
    const out = await schoolsApi.pianoExercise(body as ReturnType<typeof exerciseRequest>, signal);
    return { song: out.song, soundName: `Piano: ${out.pianoName}` };
  },
  lineUnits: 175,
  instrumentName: 'Hands',
  // Owner 2026-12-07: full screen shows the score and the keys/hands together.
  instrumentInFullScreen: true,
  // Owner 2026-12-07: the same side-column layout out of full screen too.
  sideColumn: true,
  Settings: PianoSettings,
  beforeFirstPlay: async (exercise) => void (await speakIntro(exercise, readSchoolMode(), pianoVoice)),
  Lesson: ({ exercise, listen, column }) => <LessonPanel exercise={exercise} column={column === true} {...(listen?.ticks ? { heard: listen.ticks } : {})} />,
  // Every item with notes has a score, Learn pages too (their try-it notes; owner 2026-12-07).
  itemView: (e) => ({ play: e.notes.length > 0, score: e.notes.length > 0 }),
  useListen: (exercise, opts) => usePianoListen(exercise, opts, pianoPayload),
  Score: function PianoScore({ exercise, beat, layout }) {
    const notes = useMemo(() => schoolScoreNotes(exercise), [exercise]);
    return (
      <Score
        notes={notes}
        beats={exerciseBeats(exercise)}
        songKey="C"
        bpm={exercise.bpm}
        beat={beat}
        timeSignature={exerciseTimeSignature(exercise)}
        grandStaff
        staffOf={staffOfHand}
        keepCase
        caption={layout ? '' : 'The numbers above the notes are the fingers: 1 is the thumb, 5 the little finger.'}
        {...layout}
      />
    );
  },
  Instrument: function PianoHands({ exercise, beat, bpm, threeD, listen }) {
    const notes = useMemo(() => schoolScoreNotes(exercise), [exercise]);
    // What the child plays shows as they play it (owner 2026-12-07), whenever the piece is not playing back: listening,
    // or a key held down. The hands then play the held keys, never the next note (that would give it away).
    const live = listen?.live === true;
    const held = live ? listen!.held : NO_KEYS;
    const fingerOf = (pitch: number) => {
      const f = listen!.heldFingers.get(pitch);
      if (f === undefined) throw new Error(`PianoHands: the key ${pitch} is held but has no finger`);
      return f.finger;
    };
    const lit = live
      ? [
          ...held.map((pitch) => ({ pitch, color: HELD, finger: fingerOf(pitch) })),
          ...(listen!.highlight !== undefined && !held.includes(listen!.highlight) ? [{ pitch: listen!.highlight, color: SHOWN }] : []),
        ]
      : exercise.keys && beat === undefined
        ? exercise.keys.map((pitch) => ({ pitch, color: SHOWN }))
        : undefined;
    // The range: the item's notes and keys, and every key the computer keys play (zero-length notes never sound).
    const range = [...notes, ...[...(exercise.keys ?? []), ...TYPED_RANGE].map((pitch) => ({ pitch, start: 0, length: 0 }))];
    const tap = listen ? { onPress: listen.press, keyLabels: listen.keyLabels } : {};
    const flat = (scale: number) => <Keyboard notes={range} beat={beat} bpm={bpm} scale={scale} middleC fill {...(lit ? { lit } : {})} {...tap} />;
    // The index above the 3D hands: only the keys the computer keys play, large enough to read their letters.
    const index = <Keyboard notes={TYPED_INDEX} beat={beat} bpm={bpm} scale={0.95} {...(lit ? { lit } : {})} {...tap} />;
    const heldFingers = live ? listen!.heldFingers : NO_FINGERS;
    const liveNotesNow = useMemo(() => liveNotes(heldFingers), [heldFingers]);
    // 2D: the flat keyboard filling the space (as wide or as tall as it allows), from the top.
    if (!threeD) return <div className="h-full px-4 pb-2 pt-2">{flat(1.8)}</div>;
    // 3D: the hands, with a slim flat keyboard above them showing which computer key plays which piano key.
    return (
      <div className="flex h-full flex-col px-2 pb-2">
        <div className="flex shrink-0 justify-center overflow-x-auto pt-1" aria-label="Computer keys">
          {index}
        </div>
        <div className="min-h-0 flex-1">
          {live ? <PianoHand notes={liveNotesNow} beat={0.5} bpm={bpm} middleC /> : <PianoHand notes={notes} beat={beat} bpm={bpm} middleC />}
        </div>
      </div>
    );
  },
  ViewToggle: ({ exercise, threeD, onChange }) => (
    <HandModeToggle threeD={threeD} onChange={onChange} hands={new Set(exercise.notes.map((n) => n.hand)).size === 2 ? 'hands' : 'hand'} size="touch" />
  ),
};
