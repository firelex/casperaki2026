// Volume 8 of the Music Production school, "Your Own Mix": everything together, one whole mix per lesson song, in the
// order the book and the guide give (the parts, then the faders, then the tone, then the sends, then the squeeze and
// the master; "When to change them. Last."). Each step is one stage of the mix, starting from its own problems.

import { fader, knob, level, mix, mute, playing, STANDARD, turned } from './build';
import { MASTER } from './knobs';
import type { ProductionLesson } from './lesson';

const ORDER =
  'Work in the order you have learned: first the balance with the faders, then the tone, then the space, then the squeeze. Each step of this lesson is one of those stages.';

export const YOUR_OWN_MIX: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'Mix the ballad',
    teaches: 'A whole mix of the ballad’s last chorus: balance, tone, space and squeeze.',
    song: 'ballad',
    theory: [
      'Now you mix a whole song yourself, the way a producer does. This is the ballad’s last chorus, the biggest moment of the song.',
      ORDER,
      'A ballad is slow and has a lot of room, so it can take a little more reverb than a fast song. But the voice still leads, close and clear.',
    ],
    examples: [
      {
        label: 'The last chorus: everything wrong, then mixed',
        section: 'chorus3',
        a: { label: 'Everything wrong', mix: mix({ trims: { Bass: 6, Vocal: -6, Keys: 5 }, knobs: { Pad: { treble: 7 }, Vocal: { reverb: 12, squeeze: -8 } } }) },
        b: { label: 'Mixed', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Balance',
        task: 'The bass booms, the piano is too loud and the voice is lost. Balance them against the drums.',
        section: 'chorus3',
        start: mix({ trims: { Bass: 6, Vocal: -6, Keys: 5 } }),
        controls: [fader('Bass'), fader('Vocal'), fader('Keys')],
        rules: [
          level('Bass', -4, 3, 'The bass is getting lost. Bring it up.', 'The bass still booms over the kick. Try it lower.'),
          level('Vocal', -3, 3, 'Some words are still hard to follow. Bring the voice up.', 'The voice now drowns out the band. Bring it down a little.'),
          level('Keys', -4, 3, 'The piano is too quiet to be heard. Bring it up.', 'The piano still gets in the way of the voice. Try it lower.'),
        ],
      },
      {
        label: 'Tone',
        task: 'The pad fizzes and the piano booms. Fix their tone.',
        section: 'chorus3',
        start: mix({ knobs: { Pad: { treble: 7 }, Keys: { bass: 6 } } }),
        controls: [knob('Pad', 'treble'), knob('Keys', 'bass')],
        rules: [],
        knobRules: [
          turned('Pad', 'treble', -3, 2, 'The pad now sounds dull. Give it a little more treble.', 'The pad still fizzes. Cut its treble.'),
          turned('Keys', 'bass', -3, 2, 'The piano has lost its warmth. Give it a little more bass.', 'The piano still booms. Cut its bass.'),
        ],
      },
      {
        label: 'Space',
        task: 'The voice is far away and the guitar is dry. Give each its place, from front to back.',
        section: 'chorus3',
        start: mix({ knobs: { Vocal: { reverb: 12 }, Guitar: { reverb: -30 } } }),
        controls: [knob('Vocal', 'reverb'), knob('Guitar', 'reverb')],
        rules: [],
        knobRules: [
          turned('Vocal', 'reverb', -5, 3, 'The voice is now too dry. Give it a little reverb.', 'The voice still sounds far away. Turn its reverb down.'),
          turned('Guitar', 'reverb', -5, 6, 'The guitar still sounds dry and stuck on. Give it more reverb.', 'The guitar is now too washy. Turn its reverb down a little.'),
        ],
      },
      {
        label: 'Squeeze',
        task: 'Some words get lost: the voice’s compressor is hardly working. Squeeze until every word is heard.',
        section: 'chorus3',
        start: mix({ knobs: { Vocal: { squeeze: -8 } } }),
        controls: [knob('Vocal', 'squeeze')],
        rules: [],
        knobRules: [turned('Vocal', 'squeeze', -2, 5, 'Some words still get lost. Squeeze a little more.', 'The voice is now squashed flat. Squeeze less.')],
      },
    ],
  },
  {
    number: 2,
    title: 'Mix the rock song',
    teaches: 'A whole mix of a rock chorus: loud guitars, a clear voice and a bass with bite.',
    song: 'rock',
    theory: [
      'Rock music is loud and full: two electric guitars, drums, bass, piano, a pad and the voices. The danger is that the guitars swallow everything.',
      ORDER,
      'Keep the reverb on the low end off, and give the bass its crunch: in rock it should growl.',
    ],
    examples: [
      {
        label: 'This chorus: everything wrong, then mixed',
        section: 'chorus1',
        a: { label: 'Everything wrong', mix: mix({ trims: { Guitar: 6, 'Guitar 2': 6 }, knobs: { Keys: { bass: 6 }, Bass: { reverb: 26, crunch: -16 } } }) },
        b: { label: 'Mixed', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Balance',
        task: 'The two guitars swallow the voice. Turn them down until the words come through, without touching the voice.',
        section: 'chorus1',
        start: mix({ trims: { Guitar: 6, 'Guitar 2': 6 } }),
        controls: [fader('Guitar'), fader('Guitar 2'), fader('Vocal')],
        rules: [
          level('Guitar', -4, 2, 'Guitar is now so quiet that the chorus loses its power.', 'Guitar still covers the voice. Try it lower.'),
          level('Guitar 2', -4, 2, 'Guitar 2 is now so quiet that the chorus loses its power.', 'Guitar 2 still covers the voice. Try it lower.'),
          level('Vocal', -2, 3, 'The voice is now too quiet. Bring it back up.', 'You turned the voice up. Bring it back, and make room by lowering the guitars.'),
        ],
      },
      {
        label: 'Tone',
        task: 'The piano rumbles in the lows. Fix it with its bass knob and its bass cut.',
        section: 'chorus1',
        start: mix({ knobs: { Keys: { bass: 6, bassCut: -8 } } }),
        controls: [knob('Keys', 'bass'), knob('Keys', 'bassCut')],
        rules: [],
        knobRules: [
          turned('Keys', 'bass', -3, 2, 'The piano has lost its warmth. Give it a little more bass.', 'The piano still booms. Turn its Bass knob down.'),
          turned('Keys', 'bassCut', -2, 8, 'There is still rumble under the piano. Turn its bass cut up.', 'The piano now sounds thin and tinny. Turn the bass cut down a little.'),
        ],
      },
      {
        label: 'Space',
        task: 'The bass rumbles with reverb and the pad is dry. Fix both.',
        section: 'chorus1',
        start: mix({ knobs: { Bass: { reverb: 26 }, Pad: { reverb: -30 } } }),
        controls: [knob('Bass', 'reverb'), knob('Pad', 'reverb')],
        rules: [],
        knobRules: [
          turned('Bass', 'reverb', -30, 4, 'The bass has no reverb now. That is right.', 'The bass still rumbles with reverb. Turn it down further.'),
          turned('Pad', 'reverb', -5, 6, 'The pad still sounds close and dry. Give it more reverb.', 'The pad is now so washy that it blurs the chorus. Turn its reverb down a little.'),
        ],
      },
      {
        label: 'Crunch',
        task: 'The bass has lost its crunch and sounds small under the guitars. Give it back its growl.',
        section: 'chorus1',
        start: mix({ knobs: { Bass: { crunch: -16 } } }),
        controls: [knob('Bass', 'crunch')],
        rules: [],
        knobRules: [turned('Bass', 'crunch', -5, 2, 'The bass still sounds small. Give it more crunch.', 'The bass is now buzzy and rough. Turn the crunch down a little.')],
      },
    ],
  },
  {
    number: 3,
    title: 'Mix the pop song',
    teaches: 'A whole mix of a bright pop chorus: a big tune, crisp strings and a voice on top.',
    song: 'bright-pop',
    theory: [
      'A pop chorus has a lot going on: the synth tune, strings, a guitar, a pad, the bass and the voices. Every part should be heard, and the voice must stay on top.',
      ORDER,
      'Pop is bright and close: a little reverb on the voice, and echoes in the gaps.',
    ],
    examples: [
      {
        label: 'This chorus: everything wrong, then mixed',
        section: 'chorus1',
        a: { label: 'Everything wrong', mix: mix({ trims: { Synths: 7, PopStrings: -8 }, knobs: { Guitar: { middle: 7 }, Vocal: { reverb: 12 }, Synths: { echo: -30 } } }) },
        b: { label: 'Mixed', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Balance',
        task: 'The synths are far too loud and the strings have almost gone. Balance them.',
        section: 'chorus1',
        start: mix({ trims: { Synths: 7, PopStrings: -8 } }),
        controls: [fader('Synths'), fader('PopStrings')],
        rules: [
          level('Synths', -4, 3, 'Now the synths have almost gone. Bring them up a little.', 'The synths still hide the rest of the band. Try them lower.'),
          level('PopStrings', -3, 3, 'The strings are still too quiet to be heard. Bring them up.', 'The strings now stick out. Bring them down a little.'),
        ],
      },
      {
        label: 'Tone',
        task: 'The guitar is strong in the mids and covers the words. Cut its mids.',
        section: 'chorus1',
        start: mix({ knobs: { Guitar: { middle: 7 } } }),
        controls: [knob('Guitar', 'middle')],
        rules: [],
        knobRules: [turned('Guitar', 'middle', -5, 1, 'Now the guitar sounds hollow. Give it back a little middle.', 'The guitar still covers the words. Cut its mids some more.')],
      },
      {
        label: 'Space',
        task: 'The voice is far away and the synth tune has lost its echo. Fix both.',
        section: 'chorus1',
        start: mix({ knobs: { Vocal: { reverb: 12 }, Synths: { echo: -30 } } }),
        controls: [knob('Vocal', 'reverb'), knob('Synths', 'echo')],
        rules: [],
        knobRules: [
          turned('Vocal', 'reverb', -6, 3, 'The voice is now completely dry. Give it a little reverb back.', 'The voice still sounds far away. Turn its reverb down.'),
          turned('Synths', 'echo', -6, 3, 'You can hardly hear the echoes yet. Turn the echo up.', 'The echoes now crowd the voice. Turn the echo down a little.'),
        ],
      },
      {
        label: 'Squeeze',
        task: 'The bass is uneven: some notes disappear. Squeeze it until it is steady.',
        section: 'chorus1',
        start: mix({ knobs: { Bass: { squeeze: -8 } } }),
        controls: [knob('Bass', 'squeeze')],
        rules: [],
        knobRules: [turned('Bass', 'squeeze', -2, 6, 'Some bass notes still disappear. Squeeze a little more.', 'Now the bass sounds flat and lifeless. Squeeze less.')],
      },
    ],
  },
  {
    number: 4,
    title: 'Mix the dance song',
    teaches: 'A whole mix of a dance song: a drop that hits, a chorus that floats.',
    song: 'dance',
    theory: [
      'In dance music the beat matters most. The drop is where the drums and the bass take over; the chorus is where the voice floats over the pads.',
      'This lesson mixes both: the drop first, then the chorus. In the chorus there are no drums, so the voice is your fixed point.',
      'Remember the glue: the pad and the plucked synths share one compressor.',
    ],
    examples: [
      { label: 'The drop: weak, then hitting', section: 'bridge1', a: { label: 'Weak', mix: mix({ trims: { Drums: -8 }, knobs: { Bass: { crunch: -16 } } }) }, b: { label: 'Hitting', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'The drop',
        task: 'In the drop the drums are too quiet and the bass has lost its crunch. Make the drop hit.',
        section: 'bridge1',
        start: mix({ trims: { Drums: -8 }, knobs: { Bass: { crunch: -16 } } }),
        controls: [fader('Drums'), knob('Bass', 'crunch')],
        rules: [level('Drums', -3, 4, 'You still can’t really feel the beat. Bring the drums up.', 'The drums now flatten the rest of the band. Bring them down a little.')],
        knobRules: [turned('Bass', 'crunch', -5, 2, 'The bass still sounds small and clean. Give it more crunch.', 'The bass is now too rough. Turn the crunch down a little.')],
      },
      {
        label: 'The chorus',
        task: 'In the chorus the pad is washy and loose. Give it less reverb, and more squeeze on its bus to glue it to the plucked synths.',
        section: 'chorus1',
        start: mix({ knobs: { Pad: { reverb: 12, squeeze: -8 } } }),
        controls: [knob('Pad', 'reverb'), knob('Pad', 'squeeze')],
        rules: [],
        knobRules: [
          turned('Pad', 'reverb', -6, 4, 'The pad is now too dry. Give it a little reverb back.', 'The pad is still washy. Turn its reverb down.'),
          turned('Pad', 'squeeze', -2, 6, 'They still sound loose. Squeeze a little more.', 'Now they sound squashed and lifeless. Squeeze less.'),
        ],
      },
    ],
  },
  {
    number: 5,
    title: 'From verse to chorus',
    teaches: 'Mix across a change of section: the layers that join, and how the chorus opens.',
    song: 'bright-pop',
    theory: [
      'A mix is not only one section. When the song moves from the pre-chorus into the chorus, the listener should feel it lift.',
      'This lesson loops the pre-chorus into the chorus. First bring in the chorus layers. Then set the pad, which plays in both, and the voice’s space.',
      'Listen to the moment of change each time round: does the chorus open up?',
    ],
    examples: [
      {
        label: 'Pre-chorus into chorus: flat, then lifting',
        section: 'preChorus1',
        through: 'chorus1',
        a: { label: 'Flat', mix: mix({ muted: ['PopStrings', 'Synths'], trims: { Pad: 7 } }) },
        b: { label: 'Lifting', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Layers',
        task: 'The strings and the synths should join in the chorus. Bring them in.',
        section: 'preChorus1',
        through: 'chorus1',
        start: mix({ muted: ['PopStrings', 'Synths'] }),
        controls: [mute('PopStrings'), mute('Synths')],
        rules: [playing('PopStrings', 'The strings are still switched off.'), playing('Synths', 'The synths are still switched off.')],
      },
      {
        label: 'Balance and space',
        task: 'The pad is so loud in the pre-chorus that the chorus cannot grow, and the voice is far away. Fix both.',
        section: 'preChorus1',
        through: 'chorus1',
        start: mix({ trims: { Pad: 7 }, knobs: { Vocal: { reverb: 10 } } }),
        controls: [fader('Pad'), knob('Vocal', 'reverb')],
        rules: [level('Pad', -4, 3, 'The pad has almost gone. Bring it up a little.', 'The pad still fills everything, so the chorus has nowhere to go. Bring it down.')],
        knobRules: [turned('Vocal', 'reverb', -6, 3, 'The voice is now completely dry. Give it a little reverb.', 'The voice still sounds far away. Turn its reverb down.')],
      },
    ],
  },
  {
    number: 6,
    title: 'The finished track',
    teaches: 'From the mix to the master: the last steps before a song is finished.',
    song: 'rock',
    theory: [
      'This is the last lesson. You mix a chorus, then you master it, as a producer finishes a track.',
      'Mix first: the master cannot repair a mix. Then the master: glue to hold it together, and loudness without losing the punch. Compare at the same loudness with the listening volume.',
      'Then the song is truly finished. You built it in layers, balanced them, shaped their tone, placed them near and far, squeezed them and polished the whole thing. That is music production.',
    ],
    examples: [
      {
        label: 'This chorus: unmixed and unmastered, then finished',
        section: 'chorus3',
        a: { label: 'Unfinished', mix: mix({ trims: { Vocal: -6, Guitar: 6 }, knobs: { Vocal: { reverb: 10 }, [MASTER]: { glue: -8, loudness: 10 } } }) },
        b: { label: 'Finished', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Mix',
        task: 'The voice is quiet and far away, and the first guitar covers it. Mix the chorus.',
        section: 'chorus3',
        start: mix({ trims: { Vocal: -6, Guitar: 6 }, knobs: { Vocal: { reverb: 10 } } }),
        controls: [fader('Vocal'), fader('Guitar'), knob('Vocal', 'reverb')],
        rules: [
          level('Guitar', -4, 2, 'The guitar is now so quiet that the chorus loses its power.', 'The guitar still covers the voice. Try it lower.'),
          level('Vocal', -3, 3, 'Some words are still hard to follow. Bring the voice up.', 'The voice now drowns out the band. Bring it down a little.'),
        ],
        knobRules: [turned('Vocal', 'reverb', -5, 3, 'The voice is now too dry. Give it a little reverb.', 'The voice still sounds far away. Turn its reverb down.')],
      },
      {
        label: 'Master',
        task: 'The glue is gone and the song is pushed far too loud. Master it: glue first, then loudness.',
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
