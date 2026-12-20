import { useMemo } from 'react';

import { schoolsApi, type DrumExerciseBody } from '../../api/schools';
import { DrumKit3D } from '../../editor/sequencer/DrumKit3D';
import { Score } from '../../editor/sequencer/Score';
import { exerciseBeats, exerciseTimeSignature, type School } from '../school';
import { DRUM_PITCH, type DrumExercise } from './exercise';
import { drumExerciseAbc } from './notation';
import { DRUM_SCHOOL } from './volumes';

const kitHits = (e: DrumExercise) => e.hits.map((h) => ({ pitch: DRUM_PITCH[h.drum], start: h.start }));

/** The drum school: kit notation with the hands above the notes and the rhyme or the count below, and the 3D kit with
 *  the sticks and the kick pedal playing. */
export const DRUMS: School<DrumExercise> = {
  id: 'drums',
  title: 'Drum school',
  intro: 'From the first knock on the snare drum to beats, fills and whole songs. Watch, listen, then play along: on a drum kit, or on cushions with two sticks.',
  itemName: 'exercise',
  cardNote: (e) => `${e.meter}/4 · ${e.bars} bars`,
  volumes: DRUM_SCHOOL,
  request: (e, bpm): DrumExerciseBody => ({ bpm, bars: e.bars, hits: kitHits(e) }),
  song: (body, signal) => schoolsApi.drumExercise(body as DrumExerciseBody, signal),
  lineUnits: 120,
  instrumentName: 'Drums',
  Score: function DrumSchoolScore({ exercise, beat, layout }) {
    // A rhyme in eighth notes needs room for its words.
    const barsPerLine = layout?.barsPerLine ?? (exercise.words && exercise.hits.some((h) => !Number.isInteger(h.start)) ? 2 : 4);
    const abc = useMemo(() => drumExerciseAbc(exercise, barsPerLine), [exercise, barsPerLine]);
    return (
      <Score
        abc={abc}
        notes={[]}
        beats={exerciseBeats(exercise)}
        songKey="C"
        bpm={exercise.bpm}
        beat={beat}
        timeSignature={exerciseTimeSignature(exercise)}
        caption={layout ? '' : 'R is the right hand, L the left; the lowest note is the foot on the kick drum. Cymbals are written with an x.'}
        {...(layout ? { staffWidth: layout.staffWidth } : {})}
      />
    );
  },
  Instrument: function DrumSchoolKit({ exercise, beat, bpm }) {
    const hits = useMemo(() => kitHits(exercise), [exercise]);
    const limbs = useMemo(() => exercise.hits.map((h) => h.limb), [exercise]);
    const beats = exerciseBeats(exercise);
    // After the last bar the cymbals ring on: the sticks rest (the kit's own clock would start over).
    return <DrumKit3D hits={hits} sticking={limbs} beat={beat !== undefined && beat < beats ? beat : undefined} bpm={bpm} loopBeats={beats} />;
  },
};
