import { useMemo } from 'react';

import { schoolsApi } from '../../api/schools';
import { HandModeToggle, Keyboard } from '../../editor/sequencer/LearnView';
import { PianoHand } from '../../editor/sequencer/PianoHand';
import { Score } from '../../editor/sequencer/Score';
import { exerciseBeats, type School } from '../school';
import type { Exercise } from './exercise';
import { exerciseRequest, schoolScoreNotes, staffOfHand } from './playback';
import { PIANO_SCHOOL } from './volumes';

/** The piano school: the score on two staves (the right hand's notes on the treble staff, the left hand's on the bass
 *  staff, the fingers above the notes, the words under them) and the keyboard with the hands playing (3D, or the flat
 *  keys with the finger numbers), middle C in the centre. */
export const PIANO: School<Exercise> = {
  id: 'piano',
  title: 'Piano school',
  intro: 'For a young child at the piano: from middle C, one hand at a time, up to a little minuet for both hands. Watch, listen, then play along.',
  itemName: 'exercise',
  cardNote: (e) => `${e.meter}/4 · ${e.bars} bars`,
  volumes: PIANO_SCHOOL,
  request: exerciseRequest,
  song: async (body, signal) => {
    const out = await schoolsApi.pianoExercise(body as ReturnType<typeof exerciseRequest>, signal);
    return { song: out.song, soundName: `Piano: ${out.pianoName}` };
  },
  lineUnits: 175,
  instrumentName: 'Hands',
  Score: function PianoScore({ exercise, beat, layout }) {
    const notes = useMemo(() => schoolScoreNotes(exercise), [exercise]);
    return (
      <Score
        notes={notes}
        beats={exerciseBeats(exercise)}
        songKey="C"
        bpm={exercise.bpm}
        beat={beat}
        meter={exercise.meter}
        grandStaff
        staffOf={staffOfHand}
        keepCase
        caption={layout ? '' : 'The numbers above the notes are the fingers: 1 is the thumb, 5 the little finger.'}
        {...layout}
      />
    );
  },
  Instrument: function PianoHands({ exercise, beat, bpm, threeD }) {
    const notes = useMemo(() => schoolScoreNotes(exercise), [exercise]);
    return threeD ? (
      <div className="h-full px-2 pb-2">
        <PianoHand notes={notes} beat={beat} bpm={bpm} middleC />
      </div>
    ) : (
      <div className="flex h-full items-center justify-center overflow-x-auto px-4 pb-4 pt-2">
        <Keyboard notes={notes} beat={beat} bpm={bpm} scale={1.8} middleC />
      </div>
    );
  },
  ViewToggle: ({ exercise, threeD, onChange }) => (
    <HandModeToggle threeD={threeD} onChange={onChange} hands={new Set(exercise.notes.map((n) => n.hand)).size === 2 ? 'hands' : 'hand'} size="touch" />
  ),
};
