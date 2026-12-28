// Volume 3 of the Music Production school, "Space": reverb and echo, as the Learn book's chapter 6 ("Space, reverb and
// echo") explains them, with the guide's space-effects topic: the room, near and far, front to back, no reverb on the
// low end, echo in the gaps, a drier verse and a wetter chorus. The reverb and echo knobs are each part's own sends to
// the shared reverb and delay (knobs.ts). Left, right and centre (the book's chapter 4) waits for panning in the engine
// (the design's addendum).

import { knob, mix, STANDARD, turned } from './build';
import type { ProductionLesson } from './lesson';

export const SPACE: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'The sound of a room',
    teaches: 'Reverb is the sound of a room: thousands of reflections that blur into a soft wash after each note.',
    song: 'ballad',
    theory: [
      'When you clap, the sound flies off in every direction, hits the walls, the floor and the ceiling, and bounces back. Those bounces are reflections. In a room there are thousands of them, so close together that they blur into a wash that follows the clap and fades away. That wash is reverb.',
      'Most recordings are made in quiet rooms with very little reverb, on purpose. The producer adds reverb later and chooses how much. Every part sends a little of itself to one shared reverb, so the whole band seems to stand in the same room.',
      'How much? Turn the reverb up until you notice it, then go back a little. You should miss it when it is off, not hear it when it is on.',
    ],
    examples: [
      { label: 'The piano: dry, then with a lot of reverb', section: 'intro', a: { label: 'Dry', mix: mix({ knobs: { Keys: { reverb: -30 } } }) }, b: { label: 'A lot of reverb', mix: mix({ knobs: { Keys: { reverb: 12 } } }) } },
    ],
    practice: [
      {
        label: 'The sound of a room',
        task: 'The piano has no reverb at all, so it sounds dry and boxed in. Turn up its Reverb until it seems to sit in a room, then go back a little: you should miss the reverb when it is off.',
        section: 'intro',
        start: mix({ knobs: { Keys: { reverb: -30 } } }),
        controls: [knob('Keys', 'reverb')],
        rules: [],
        knobRules: [turned('Keys', 'reverb', -5, 4, 'The piano still sounds dry. Give it a little more reverb.', 'Now the piano sounds far away and washy. Turn the reverb down a little.')],
      },
    ],
  },
  {
    number: 2,
    title: 'Near and far',
    teaches: 'The more reverb a sound has, the further away it seems.',
    song: 'bright-pop',
    theory: [
      'When someone calls your name from far down a corridor, you hear a lot of the corridor and not much of the voice. When they stand right next to you, you hear the voice clearly and the room hardly at all.',
      'So more reverb pushes a sound back, and less brings it close. The lead voice usually has only a little reverb, so it feels as if the singer is right in front of you.',
      'Here the voice has far too much: it sounds like a singer at the other end of a car park.',
    ],
    examples: [{ label: 'The voice: far away, then close', section: 'verse1', a: { label: 'Far away', mix: mix({ knobs: { Vocal: { reverb: 14 } } }) }, b: { label: 'Close', mix: STANDARD } }],
    practice: [
      {
        label: 'Near and far',
        task: 'The voice is drowning in reverb and sounds far away. Turn its Reverb down until the singer feels close, as if they were in front of you.',
        section: 'verse1',
        start: mix({ knobs: { Vocal: { reverb: 14 } } }),
        controls: [knob('Vocal', 'reverb')],
        rules: [],
        knobRules: [turned('Vocal', 'reverb', -6, 3, 'Now the voice is completely dry, and sounds stuck on top of the song. Give it a little reverb back.', 'The voice still sounds far away. Turn its reverb down.')],
      },
    ],
  },
  {
    number: 3,
    title: 'Front to back',
    teaches: 'A mix has a front and a back: the voice close, the backing parts further away.',
    song: 'rock',
    theory: [
      'Panning places sounds from left to right. Reverb places them from front to back. A good mix is like a stage, with the singer at the front and the band behind.',
      'Here it is the wrong way round: the voice is far away and the pad, which should be in the background, is completely dry and close.',
      'Give the pad more reverb to send it back, and give the voice less to bring it forward.',
    ],
    examples: [
      { label: 'The chorus: the wrong way round, then right', section: 'chorus1', a: { label: 'Wrong way round', mix: mix({ knobs: { Vocal: { reverb: 10 }, Pad: { reverb: -30 } } }) }, b: { label: 'Voice in front, pad behind', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Front to back',
        task: 'The voice sounds far away and the pad sounds close. Turn them round: less reverb on the voice, more on the pad.',
        section: 'chorus1',
        start: mix({ knobs: { Vocal: { reverb: 10 }, Pad: { reverb: -30 } } }),
        controls: [knob('Vocal', 'reverb'), knob('Pad', 'reverb')],
        rules: [],
        knobRules: [
          turned('Vocal', 'reverb', -5, 3, 'The voice is now too dry. Give it a little reverb.', 'The voice still sounds far away. Turn its reverb down.'),
          turned('Pad', 'reverb', -5, 6, 'The pad still sounds close and dry. Give it more reverb to send it back.', 'The pad is now so washy that it blurs the chorus. Turn its reverb down a little.'),
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'Too much reverb',
    teaches: 'When everything has a lot of reverb, nothing is near and the mix turns to mush.',
    song: 'ballad',
    theory: [
      'Reverb is lovely, so it is tempting to add more and more. But when every part has a lot, the whole band sounds far away, and the notes blur into each other.',
      'If everything is far, nothing is near. The listener has nothing to hold on to.',
      'Go through the parts one at a time. Turn each reverb down until the part is clear, then stop.',
    ],
    examples: [{ label: 'The chorus: washy, then clear', section: 'chorus1', a: { label: 'Washy', mix: mix({ knobs: { Vocal: { reverb: 10 }, Keys: { reverb: 12 }, Guitar: { reverb: 14 } } }) }, b: { label: 'Clear', mix: STANDARD } }],
    practice: [
      {
        label: 'Too much reverb',
        task: 'The voice, the piano and the guitar all have far too much reverb, and the chorus sounds like mush. Turn each one down until the chorus is clear.',
        section: 'chorus1',
        start: mix({ knobs: { Vocal: { reverb: 10 }, Keys: { reverb: 12 }, Guitar: { reverb: 14 } } }),
        controls: [knob('Vocal', 'reverb'), knob('Keys', 'reverb'), knob('Guitar', 'reverb')],
        rules: [],
        knobRules: [
          turned('Vocal', 'reverb', -6, 3, 'The voice is now too dry. Give it a little reverb.', 'The voice is still too far away. Turn its reverb down.'),
          turned('Keys', 'reverb', -6, 3, 'The piano is now too dry. Give it a little reverb.', 'The piano still blurs. Turn its reverb down.'),
          turned('Guitar', 'reverb', -6, 4, 'The guitar is now too dry. Give it a little reverb.', 'The guitar still blurs. Turn its reverb down.'),
        ],
      },
    ],
  },
  {
    number: 5,
    title: 'No reverb on the low end',
    teaches: 'Reverb on low notes turns into rumble and hides the rhythm.',
    song: 'rock',
    theory: [
      'The bass and the kick drum usually get no reverb at all. Their low notes are long and strong, and a room full of low echoes turns into a rumble that blurs the beat.',
      'That is why Casperaki sends no reverb from the bass. Here someone has given the bass a lot, and the bottom of the song has gone cloudy.',
      'Turn it right down, and listen to the bass and the kick lock together again.',
    ],
    examples: [{ label: 'The bass: with reverb, then without', section: 'verse1', a: { label: 'With reverb', mix: mix({ knobs: { Bass: { reverb: 26 } } }) }, b: { label: 'Without', mix: STANDARD } }],
    practice: [
      {
        label: 'No reverb on the low end',
        task: 'The bass has a lot of reverb, and the bottom of the song sounds cloudy. Turn the bass’s Reverb down until the bass and the kick sound tight again.',
        section: 'verse1',
        start: mix({ knobs: { Bass: { reverb: 26 } } }),
        controls: [knob('Bass', 'reverb')],
        rules: [],
        knobRules: [turned('Bass', 'reverb', -30, 4, 'The bass has no reverb now. That is right.', 'There is still reverb rumbling under the bass. Turn it down further.')],
      },
    ],
  },
  {
    number: 6,
    title: 'Echo',
    teaches: 'An echo is a clear repeat of a sound. In time with the beat, it fills the gaps.',
    song: 'bright-pop',
    theory: [
      'Shout across a valley and the shout comes back a moment later: that is an echo. Reverb is lots of reflections blurred together; an echo is a clear repeat.',
      'In the studio an echo effect is also called a delay. It plays the sound again a little later, often several times, each repeat quieter than the last. Casperaki’s echo is timed to the beat, so the repeats become part of the rhythm.',
      'Listen in the gaps between the notes: that is where the echo lives.',
    ],
    examples: [{ label: 'The synths: no echo, then echo', section: 'chorus1', a: { label: 'No echo', mix: mix({ knobs: { Synths: { echo: -30 } } }) }, b: { label: 'Echo', mix: STANDARD } }],
    practice: [
      {
        label: 'Echo',
        task: 'The synth tune has lost its echo, and the gaps between its notes sound empty. Turn up its Echo until the repeats fill the gaps, but stop before they crowd the voice.',
        section: 'chorus1',
        start: mix({ knobs: { Synths: { echo: -30 } } }),
        controls: [knob('Synths', 'echo')],
        rules: [],
        knobRules: [turned('Synths', 'echo', -6, 3, 'You can hardly hear the echoes yet. Turn the echo up.', 'The echoes now crowd the voice. Turn the echo down a little.')],
      },
    ],
  },
  {
    number: 7,
    title: 'Dry verse, wetter chorus',
    teaches: 'A drier verse and a wetter chorus: the space opens when the song does.',
    song: 'ballad',
    theory: [
      'Producers call a sound with no reverb dry, and one with a lot wet. A verse tells the story, so it is often drier and closer. The chorus is the big moment, so it can be wetter: the space opens up.',
      'Here the verse is too wet, so the story sounds far away. And in the chorus the guitar has no reverb at all, so it sounds stuck on.',
      'Fix the verse first, then the chorus.',
    ],
    examples: [
      { label: 'The verse: too wet, then drier', section: 'verse1', a: { label: 'Too wet', mix: mix({ knobs: { Keys: { reverb: 12 } } }) }, b: { label: 'Drier', mix: STANDARD } },
      { label: 'The chorus: the guitar dry, then with its reverb', section: 'chorus1', a: { label: 'Guitar dry', mix: mix({ knobs: { Guitar: { reverb: -30 } } }) }, b: { label: 'Guitar with its reverb', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Verse',
        task: 'The piano has too much reverb in this verse, and the story sounds far away. Turn the piano’s Reverb down.',
        section: 'verse1',
        start: mix({ knobs: { Keys: { reverb: 12 } } }),
        controls: [knob('Keys', 'reverb')],
        rules: [],
        knobRules: [turned('Keys', 'reverb', -6, 2, 'The piano is now too dry. Give it a little reverb back.', 'The verse is still too wet. Turn the piano’s reverb down.')],
      },
      {
        label: 'Chorus',
        task: 'The guitar has no reverb in this chorus and sounds stuck on. Give it reverb until it sits in the same room as the band.',
        section: 'chorus1',
        start: mix({ knobs: { Guitar: { reverb: -30 } } }),
        controls: [knob('Guitar', 'reverb')],
        rules: [],
        knobRules: [turned('Guitar', 'reverb', -5, 6, 'The guitar still sounds dry and stuck on. Give it more reverb.', 'The guitar is now too washy. Turn its reverb down a little.')],
      },
    ],
  },
  {
    number: 8,
    title: 'Your space',
    teaches: 'Set the space of a whole chorus: the voice close, the backing behind, the bass dry.',
    song: 'ballad',
    theory: [
      'Now it is your turn to place every part from front to back. Four parts have the wrong amount of reverb.',
      'Remember what you have learned. The voice is close, with only a little reverb. The pad and the piano sit further back. The bass gets none.',
      'Change one part at a time and listen to the whole chorus after each change. Your ears get used to reverb quickly, so switch between parts and come back.',
    ],
    examples: [
      {
        label: 'This chorus: the space all wrong, then right',
        section: 'chorus3',
        a: { label: 'All wrong', mix: mix({ knobs: { Vocal: { reverb: 12 }, Keys: { reverb: -30 }, Pad: { reverb: 12 }, Bass: { reverb: 26 } } }) },
        b: { label: 'Right', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Your space',
        task: 'The voice is far away, the piano is dry, the pad is washy and the bass rumbles with reverb. Give every part its place.',
        section: 'chorus3',
        start: mix({ knobs: { Vocal: { reverb: 12 }, Keys: { reverb: -30 }, Pad: { reverb: 12 }, Bass: { reverb: 26 } } }),
        controls: [knob('Vocal', 'reverb'), knob('Keys', 'reverb'), knob('Pad', 'reverb'), knob('Bass', 'reverb')],
        rules: [],
        knobRules: [
          turned('Vocal', 'reverb', -5, 3, 'The voice is now too dry. Give it a little reverb.', 'The voice is still far away. Turn its reverb down.'),
          turned('Keys', 'reverb', -5, 4, 'The piano is still dry. Give it some reverb.', 'The piano is now too washy. Turn its reverb down a little.'),
          turned('Pad', 'reverb', -6, 4, 'The pad is now too dry. Give it a little reverb back.', 'The pad is still washy. Turn its reverb down.'),
          turned('Bass', 'reverb', -30, 4, 'The bass has no reverb now. That is right.', 'The bass still rumbles with reverb. Turn it down further.'),
        ],
      },
    ],
  },
];
