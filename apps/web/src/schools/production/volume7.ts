// Volume 7 of the Music Production school, "Mastering": the last polish, as the Learn book's chapter 8 ("Finishing a
// track") and chapter 3 ("Louder is not the same as better", headroom and clipping) explain it, with the guide's
// mastering topic. The Glue knob is the compressor on the master bus, the Loudness knob how hard the song is pushed
// into the clipper at its end (knobs.ts). Testing on other speakers (a phone, a car) waits: the page has no way to make
// the song sound like a small speaker (the design's addendum).

import { fader, knob, level, mix, STANDARD, turned } from './build';
import { MASTER } from './knobs';
import type { ProductionLesson } from './lesson';

export const MASTERING: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'The finished mix',
    teaches: 'Mastering works on the whole finished mix at once, the way a picture is put in a frame.',
    song: 'ballad',
    theory: [
      'When the mix is done, there is one more step: mastering. A mix is one song with all its layers balanced. Mastering makes small changes to the whole song at once.',
      'One of them is a gentle compressor on everything. It holds the song together, so the parts feel like one band. Producers call it glue, like the glue on a bus in volume 4, but now for the whole song.',
      'The Glue knob works on the whole song, not on one part. Here the glue has been taken away and the chorus sounds loose.',
    ],
    examples: [{ label: 'The whole song: loose, then glued', section: 'chorus1', a: { label: 'Loose', mix: mix({ knobs: { [MASTER]: { glue: -8 } } }) }, b: { label: 'Glued', mix: STANDARD } }],
    practice: [
      {
        label: 'The finished mix',
        task: 'The whole chorus sounds loose, as if the parts did not belong together. Turn up the Glue until they hold together, but stop before the song sounds squashed.',
        section: 'chorus1',
        start: mix({ knobs: { [MASTER]: { glue: -8 } } }),
        controls: [knob(MASTER, 'glue')],
        rules: [],
        knobRules: [turned(MASTER, 'glue', -2, 5, 'The song still sounds loose. Add a little more glue.', 'Now the whole song sounds squashed. Turn the glue down.')],
      },
    ],
  },
  {
    number: 2,
    title: 'Too loud to be good',
    teaches: 'Pushing a song louder and louder squashes the life out of it, and in the end it crunches.',
    song: 'dance',
    theory: [
      'Every mix has a top level it can handle. The last stage of the master catches the highest peaks so the song can be loud. Push it too hard and the sound gets crunchy and broken: that is clipping.',
      'A loud master also has less difference between quiet and loud. The kick loses its punch, and the drop stops feeling like a drop.',
      'Streaming services turn loud songs down to a common level anyway, so being louder wins nothing there, while the lost punch stays lost.',
    ],
    examples: [{ label: 'The drop: pushed too hard, then as the song has it', section: 'bridge1', a: { label: 'Pushed too hard', mix: mix({ knobs: { [MASTER]: { loudness: 12 } } }) }, b: { label: 'As the song has it', mix: STANDARD } }],
    practice: [
      {
        label: 'Too loud to be good',
        task: 'This drop is pushed so hard that it crunches and the kick has lost its punch. Turn the Loudness down until the drop hits again.',
        section: 'bridge1',
        start: mix({ knobs: { [MASTER]: { loudness: 12 } } }),
        controls: [knob(MASTER, 'loudness')],
        rules: [],
        knobRules: [turned(MASTER, 'loudness', -3, 3, 'Now the song is quieter than it needs to be. Push it a little more.', 'The drop still crunches. Turn the loudness down.')],
      },
    ],
  },
  {
    number: 3,
    title: 'Compare at the same loudness',
    teaches: 'Louder always seems better at first: compare at the same loudness before you decide.',
    song: 'rock',
    theory: [
      'Our ears are easily fooled. Play the same song a little louder and it seems better: fuller, brighter, more exciting. So a louder master always wins at first, even when it sounds worse.',
      'Producers compare at the same loudness. Use the listening volume slider: it only changes how loud you hear the song, not the mix.',
      'Here the master is pushed too loud and squeezed too hard. Turn the listening volume down while you judge, then fix the master.',
    ],
    examples: [
      { label: 'The chorus: pushed and squeezed, then as the song has it', section: 'chorus1', a: { label: 'Pushed and squeezed', mix: mix({ knobs: { [MASTER]: { loudness: 8, glue: 16 } } }) }, b: { label: 'As the song has it', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Compare at the same loudness',
        task: 'The master is pushed too loud and squeezed too hard. Turn the listening volume down a little while you listen, then bring back the Loudness and the Glue until the chorus breathes.',
        section: 'chorus1',
        start: mix({ knobs: { [MASTER]: { loudness: 8, glue: 16 } } }),
        controls: [knob(MASTER, 'loudness'), knob(MASTER, 'glue')],
        listeningVolume: true,
        rules: [],
        knobRules: [
          turned(MASTER, 'loudness', -3, 3, 'Now the song is quieter than it needs to be. Push it a little more.', 'The song is still pushed too hard. Turn the loudness down.'),
          turned(MASTER, 'glue', -3, 5, 'The song now sounds loose. Add a little glue.', 'The song is still squeezed flat. Turn the glue down.'),
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'Fix the mix, not the master',
    teaches: 'Mastering cannot repair a mix: if the voice is too quiet, go back to the faders.',
    song: 'bright-pop',
    theory: [
      'When a mix sounds wrong, it is tempting to make the whole song louder. But if everything gets louder, the balance is exactly the same, only louder. The voice that was lost is still lost.',
      'Mastering polishes a mix that is already good. It cannot repair one. If the voice is too quiet, go back to its fader.',
      'Here someone tried to fix a quiet voice by pushing the whole song louder. Undo that, and fix the real problem.',
    ],
    examples: [
      {
        label: 'Two ways to fix a quiet voice',
        section: 'chorus1',
        a: { label: 'The whole song louder', mix: mix({ trims: { Vocal: -8 }, knobs: { [MASTER]: { loudness: 8 } } }) },
        b: { label: 'The voice’s fader up', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Fix the mix, not the master',
        task: 'The voice is lost, and someone pushed the whole song louder to fix it. Bring the voice up with its fader, and take the Loudness back.',
        section: 'chorus1',
        start: mix({ trims: { Vocal: -8 }, knobs: { [MASTER]: { loudness: 8 } } }),
        controls: [fader('Vocal'), knob(MASTER, 'loudness')],
        rules: [level('Vocal', -3, 3, 'The voice is still lost. Bring its fader up: the master cannot do that for you.', 'The voice now drowns out the band. Bring it down a little.')],
        knobRules: [turned(MASTER, 'loudness', -3, 3, 'Now the song is quieter than it needs to be. Push it a little more.', 'The whole song is still pushed too loud. Turn the loudness back down.')],
      },
    ],
  },
  {
    number: 5,
    title: 'Headroom',
    teaches: 'Good producers mix by turning things down, and leave some space below the limit.',
    song: 'bright-pop',
    theory: [
      'Here every fader but the drums has been pushed up by the same amount. The balance between those parts is the same, but the whole mix now hits the top and the last stage has to squash it.',
      'So good producers usually mix by turning things down, not up. They leave some space below the limit, which they call headroom. The mix does not have to be loud before mastering: balanced is enough.',
      'Bring every part back down, and keep the balance between them.',
    ],
    examples: [
      {
        label: 'The chorus: every fader pushed up, then with headroom',
        section: 'chorus1',
        a: { label: 'Pushed up', mix: mix({ trims: { Vocal: 6, Bass: 6, Guitar: 6, Synths: 6, Pad: 6 } }) },
        b: { label: 'With headroom', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Headroom',
        task: 'Every one of these faders has been pushed up, so the chorus crunches against the top. Bring them all back down, keeping the balance between them.',
        section: 'chorus1',
        start: mix({ trims: { Vocal: 6, Bass: 6, Guitar: 6, Synths: 6, Pad: 6 } }),
        controls: [fader('Vocal'), fader('Bass'), fader('Guitar'), fader('Synths'), fader('Pad')],
        rules: [
          level('Vocal', -3, 2, 'The voice is now too quiet. Bring it up a little.', 'The voice is still pushed up. Bring it down.'),
          level('Bass', -3, 2, 'The bass is now too quiet. Bring it up a little.', 'The bass is still pushed up. Bring it down.'),
          level('Guitar', -3, 2, 'The guitar is now too quiet. Bring it up a little.', 'The guitar is still pushed up. Bring it down.'),
          level('Synths', -3, 2, 'The synths are now too quiet. Bring them up a little.', 'The synths are still pushed up. Bring them down.'),
          level('Pad', -3, 2, 'The pad is now too quiet. Bring it up a little.', 'The pad is still pushed up. Bring it down.'),
        ],
      },
    ],
  },
  {
    number: 6,
    title: 'Your master',
    teaches: 'Master a chorus yourself: enough glue to hold it, loud but still alive.',
    song: 'rock',
    theory: [
      'Now it is your turn to master. The glue is gone and the song is pushed far too loud.',
      'Use the listening volume to compare at the same loudness. Set the glue first, so the parts hold together. Then set the loudness: as loud as it can be while the drums still hit.',
      'A mastering engineer listens with fresh ears. If you have been listening for a long time, take a short break before you press Check.',
    ],
    examples: [
      { label: 'This chorus: loose and pushed, then mastered', section: 'chorus3', a: { label: 'Loose and pushed', mix: mix({ knobs: { [MASTER]: { glue: -8, loudness: 10 } } }) }, b: { label: 'Mastered', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Your master',
        task: 'The glue is gone and the song is pushed far too loud. Master this chorus: glue first, then loudness.',
        section: 'chorus3',
        start: mix({ knobs: { [MASTER]: { glue: -8, loudness: 10 } } }),
        controls: [knob(MASTER, 'glue'), knob(MASTER, 'loudness')],
        listeningVolume: true,
        rules: [],
        knobRules: [
          turned(MASTER, 'glue', -2, 5, 'The song still sounds loose. Add a little more glue.', 'The song now sounds squashed. Turn the glue down.'),
          turned(MASTER, 'loudness', -3, 3, 'Now the song is quieter than it needs to be. Push it a little more.', 'The song is still pushed too loud. Turn the loudness down.'),
        ],
      },
    ],
  },
];
