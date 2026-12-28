// Volume 4 of the Music Production school, "Squash and Crunch": compression and distortion, as the Learn book's chapter
// 7 ("Compression and distortion") explains them, with the guide's tone-and-dynamics topic: evening out loud and quiet,
// too much squeeze, glue, and crunch on purpose. The Squeeze knob turns the compressor on the part's group bus and the
// Crunch knob the saturation on the bass bus (knobs.ts). Drums that hit (a compressor on the drum kit) waits: the kit
// plays through two buses (the design's addendum).

import { knob, mix, STANDARD, turned } from './build';
import type { ProductionLesson } from './lesson';

export const SQUASH_AND_CRUNCH: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'Loud and quiet',
    teaches: 'A compressor is a very fast hand on the fader: it turns the loud moments down so the quiet ones can be heard.',
    song: 'ballad',
    theory: [
      'A pianist does not play every note at the same loudness. That is part of what makes music feel alive. But in a busy mix the quiet notes get lost, and the loud ones jump out.',
      'A compressor listens all the time. Whenever the sound gets louder than a certain level, the threshold, it quickly turns it down a bit. Then the whole sound is turned back up. The quiet parts are now louder, and the loud parts are no louder than before: the loud and the quiet are squeezed closer together.',
      'The Squeeze knob sets how hard the compressor works. Compressors are subtle, so listen to the softest notes as you turn it.',
    ],
    examples: [{ label: 'The piano: hardly squeezed, then as the song has it', section: 'verse1', a: { label: 'Hardly squeezed', mix: mix({ knobs: { Keys: { squeeze: -8 } } }) }, b: { label: 'As the song has it', mix: STANDARD } }],
    practice: [
      {
        label: 'Loud and quiet',
        task: 'The piano’s compressor is hardly working, so its soft notes get lost under the voice. Turn up its Squeeze until every note is easy to hear.',
        section: 'verse1',
        start: mix({ knobs: { Keys: { squeeze: -8 } } }),
        controls: [knob('Keys', 'squeeze')],
        rules: [],
        knobRules: [turned('Keys', 'squeeze', -2, 6, 'The soft notes still get lost. Squeeze a little more.', 'Now the piano sounds flat and lifeless. Squeeze less.')],
      },
    ],
  },
  {
    number: 2,
    title: 'Squashed flat',
    teaches: 'Too much squeeze flattens the music: if every moment is equally loud, nothing feels exciting.',
    song: 'rock',
    theory: [
      'How hard a compressor squeezes is called the ratio, and where it starts is the threshold. Squeeze too hard and everything comes out at nearly the same level.',
      'That sounds tiring. The voice loses its shape: the big notes are no bigger than the small ones. Good producers compress just enough.',
      'Turn the squeeze back until the voice breathes again: steady, but still alive.',
    ],
    examples: [{ label: 'The voice: squashed flat, then as the song has it', section: 'chorus1', a: { label: 'Squashed flat', mix: mix({ knobs: { Vocal: { squeeze: 16 } } }) }, b: { label: 'As the song has it', mix: STANDARD } }],
    practice: [
      {
        label: 'Squashed flat',
        task: 'The voice is squashed so hard that every word is the same loudness and the chorus sounds tiring. Turn its Squeeze back until the voice breathes again.',
        section: 'chorus1',
        start: mix({ knobs: { Vocal: { squeeze: 16 } } }),
        controls: [knob('Vocal', 'squeeze')],
        rules: [],
        knobRules: [turned('Vocal', 'squeeze', -3, 5, 'Now the voice jumps between loud and soft words. Squeeze a little more.', 'The voice is still squashed flat. Squeeze less.')],
      },
    ],
  },
  {
    number: 3,
    title: 'A steady bass',
    teaches: 'A bass that is steady, every note as strong as the last, holds the song up.',
    song: 'rock',
    theory: [
      'The bass joins the drums to the chords. When some bass notes are strong and others weak, the bottom of the song wobbles.',
      'A compressor on the bass makes it steady: each note sits at the same place under the kick.',
      'Listen to the bass line over a few bars. Do some notes disappear? Squeeze until they do not.',
    ],
    examples: [{ label: 'The bass: uneven, then steady', section: 'verse1', a: { label: 'Uneven', mix: mix({ knobs: { Bass: { squeeze: -8 } } }) }, b: { label: 'Steady', mix: STANDARD } }],
    practice: [
      {
        label: 'A steady bass',
        task: 'The bass’s compressor is hardly working, so some notes are strong and some disappear. Turn up its Squeeze until the bass line is steady.',
        section: 'verse1',
        start: mix({ knobs: { Bass: { squeeze: -8 } } }),
        controls: [knob('Bass', 'squeeze')],
        rules: [],
        knobRules: [turned('Bass', 'squeeze', -2, 6, 'Some bass notes still disappear. Squeeze a little more.', 'Now the bass sounds flat and lifeless. Squeeze less.')],
      },
    ],
  },
  {
    number: 4,
    title: 'Glue',
    teaches: 'One compressor on several parts makes them breathe together, like one band.',
    song: 'dance',
    theory: [
      'In Casperaki, parts of the same kind play through one bus and share its compressor. The pad and the plucked synths in this song share one.',
      'A compressor on a bus reacts to everything on it at once, so the parts rise and fall together. Producers call this glue: it makes separate sounds feel like one.',
      'Turn the Squeeze on the pad’s bus and listen to both parts: they change together.',
    ],
    examples: [{ label: 'The pad and the plucked synths: loose, then glued', section: 'chorus1', a: { label: 'Loose', mix: mix({ knobs: { Pad: { squeeze: -8 } } }) }, b: { label: 'Glued', mix: STANDARD } }],
    practice: [
      {
        label: 'Glue',
        task: 'The pad and the plucked synths sound loose, as if they were played in different rooms. Turn up the Squeeze on their shared compressor until they move together.',
        section: 'chorus1',
        start: mix({ knobs: { Pad: { squeeze: -8 } } }),
        controls: [knob('Pad', 'squeeze')],
        rules: [],
        knobRules: [turned('Pad', 'squeeze', -2, 6, 'They still sound loose. Squeeze a little more.', 'Now they sound squashed and lifeless. Squeeze less.')],
      },
    ],
  },
  {
    number: 5,
    title: 'Just enough crunch',
    teaches: 'Distortion breaks a sound on purpose: fuller, rougher, and easier to hear on small speakers.',
    song: 'bright-pop',
    theory: [
      'Long ago guitar players turned their amplifiers up so far that the sound broke up, and they liked it. Pushing a sound so hard that its waves get squashed flat is called distortion.',
      'Squashing the waves adds new high sounds that were not there before, so a distorted bass gets an edge you can hear even on a phone. A little makes it fuller. A lot makes it buzzy and rough.',
      'The Crunch knob sets how much. This bass has lost all of its crunch: bring back just enough.',
    ],
    examples: [{ label: 'The bass: clean, then with its crunch', section: 'chorus1', a: { label: 'Clean', mix: mix({ knobs: { Bass: { crunch: -16 } } }) }, b: { label: 'With its crunch', mix: STANDARD } }],
    practice: [
      {
        label: 'Just enough crunch',
        task: 'The bass has no crunch left, so it sounds small and gets lost in this chorus. Turn up its Crunch until it sounds full and you can follow it again.',
        section: 'chorus1',
        start: mix({ knobs: { Bass: { crunch: -16 } } }),
        controls: [knob('Bass', 'crunch')],
        rules: [],
        knobRules: [turned('Bass', 'crunch', -5, 2, 'The bass still sounds small. Give it more crunch.', 'Now the bass is buzzy and rough. Turn the crunch down a little.')],
      },
    ],
  },
  {
    number: 6,
    title: 'Tidy or rough',
    teaches: 'A compressor tidies, distortion roughens: a dance bass needs both.',
    song: 'dance',
    theory: [
      'Compression and distortion are both about loudness. A compressor gently turns the loud parts down. Distortion pushes them so hard they break. One tidies, the other roughens.',
      'In a dance drop the bass does a lot of work: it needs to be steady (squeeze) and big and edgy (crunch).',
      'Here both have been taken away. Bring back each one in turn, and listen to what each does.',
    ],
    examples: [
      { label: 'The drop: the bass with no squeeze and no crunch, then as the song has it', section: 'bridge1', a: { label: 'Neither', mix: mix({ knobs: { Bass: { squeeze: -8, crunch: -16 } } }) }, b: { label: 'Both', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Tidy or rough',
        task: 'In this drop the bass has no squeeze and no crunch. Bring back its Squeeze until it is steady, then its Crunch until it sounds big.',
        section: 'bridge1',
        start: mix({ knobs: { Bass: { squeeze: -8, crunch: -16 } } }),
        controls: [knob('Bass', 'squeeze'), knob('Bass', 'crunch')],
        rules: [],
        knobRules: [
          turned('Bass', 'squeeze', -2, 6, 'The bass is still uneven. Squeeze a little more.', 'The bass is squashed flat. Squeeze less.'),
          turned('Bass', 'crunch', -5, 2, 'The bass still sounds small and clean. Give it more crunch.', 'The bass is now too rough. Turn the crunch down a little.'),
        ],
      },
    ],
  },
  {
    number: 7,
    title: 'Your squash and crunch',
    teaches: 'Three parts with the wrong squeeze or crunch: fix each by ear.',
    song: 'rock',
    theory: [
      'Now it is your turn. In this chorus the voice jumps between loud and quiet words, the piano is squashed flat and the bass has lost its crunch.',
      'Fix one part at a time. Remember: compress just enough, and a little crunch goes a long way.',
      'When you are done, listen to the whole chorus without touching anything. Does it sound steady but still alive?',
    ],
    examples: [
      {
        label: 'This chorus: all wrong, then as the song has it',
        section: 'chorus1',
        a: { label: 'All wrong', mix: mix({ knobs: { Vocal: { squeeze: -8 }, Keys: { squeeze: 16 }, Bass: { crunch: -16 } } }) },
        b: { label: 'As the song has it', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Your squash and crunch',
        task: 'The voice is uneven, the piano is squashed flat and the bass sounds small. Fix each one.',
        section: 'chorus1',
        start: mix({ knobs: { Vocal: { squeeze: -8 }, Keys: { squeeze: 16 }, Bass: { crunch: -16 } } }),
        controls: [knob('Vocal', 'squeeze'), knob('Keys', 'squeeze'), knob('Bass', 'crunch')],
        rules: [],
        knobRules: [
          turned('Vocal', 'squeeze', -2, 5, 'Some words still get lost. Squeeze the voice a little more.', 'The voice is now squashed flat. Squeeze less.'),
          turned('Keys', 'squeeze', -3, 5, 'The piano is now uneven. Squeeze it a little more.', 'The piano is still squashed flat. Squeeze less.'),
          turned('Bass', 'crunch', -5, 2, 'The bass still sounds small. Give it more crunch.', 'The bass is now too rough. Turn the crunch down a little.'),
        ],
      },
    ],
  },
];
