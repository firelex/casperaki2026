// Volume 6 of the Music Production school, "Vocals": everything the earlier volumes taught, used on the voice, as the
// Learn book explains it (chapter 3 "the voice comes first" and "making room", chapter 5's bass cut and treble, chapter
// 6's near and far, chapter 7's compressor) with the guide's vocals topic. The voices share one bus: the lead's tone and
// squeeze knobs change the backing voices too (the page says so), while faders and sends stay each voice's own.

import { fader, knob, level, mix, STANDARD, turned } from './build';
import type { ProductionLesson } from './lesson';

const ROCK_VOCAL_MESS = mix({ trims: { Vocal: -6, 'Backing vocals 1': 6 }, knobs: { Vocal: { treble: -6, squeeze: -8, reverb: 10 } } });

export const VOCALS: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'The voice on top',
    teaches: 'The voice comes first: make sure it sits clearly on top, then fit everything else around it.',
    song: 'bright-pop',
    theory: [
      'Listeners want to hear the words and follow the tune. So producers often start a mix with the voice, and then fit everything else around it.',
      'Ask the question from the book: what is the most important sound right now? In a chorus it is almost always the voice.',
      'Here the synths are too loud and the voice too quiet. Turn the synths down first, then bring the voice up if it still needs it.',
    ],
    examples: [{ label: 'The chorus: the voice lost, then on top', section: 'chorus1', a: { label: 'Voice lost', mix: mix({ trims: { Vocal: -7, Synths: 5 } }) }, b: { label: 'Voice on top', mix: STANDARD } }],
    practice: [
      {
        label: 'The voice on top',
        task: 'The synths are too loud and the voice is lost. Turn the synths down first, then set the voice on top.',
        section: 'chorus1',
        start: mix({ trims: { Vocal: -7, Synths: 5 } }),
        controls: [fader('Synths'), fader('Vocal')],
        rules: [
          level('Synths', -4, 2, 'The synths are now too quiet. Bring them up a little.', 'The synths still cover the voice. Turn them down.'),
          level('Vocal', -3, 3, 'Some words are still hard to follow. Bring the voice up.', 'The voice now drowns out the band. Bring it down a little.'),
        ],
      },
    ],
  },
  {
    number: 2,
    title: 'Make room with tone',
    teaches: 'A part in the same range as the singer hides the words. Cut its mids to make room.',
    song: 'rock',
    theory: [
      'When words are hard to understand, something else is usually playing in the same range as the singer: a pad, a guitar or a piano in the middle.',
      'You can make room by turning it down, or by cutting its mids, where the voice lives. The part keeps its body and its shimmer, and the words come through.',
      'Leave the voice’s fader where it is. Clear comes before loud.',
    ],
    examples: [{ label: 'The verse: the pad’s mids boosted, then as the song has it', section: 'verse1', a: { label: 'Pad covers the words', mix: mix({ knobs: { Pad: { middle: 7 } } }) }, b: { label: 'Room for the words', mix: STANDARD } }],
    practice: [
      {
        label: 'Make room with tone',
        task: 'The pad is strong in the mids and covers the words. Cut the pad’s Middle knob until every word is clear. Try not to touch the voice.',
        section: 'verse1',
        start: mix({ knobs: { Pad: { middle: 7 } } }),
        controls: [knob('Pad', 'middle'), fader('Vocal')],
        rules: [level('Vocal', -2, 3, 'You turned the voice down. Bring it back up.', 'You turned the voice up. Bring it back, and cut the pad’s mids instead.')],
        knobRules: [turned('Pad', 'middle', -5, 1, 'The pad now sounds hollow. Give it back a little middle.', 'The pad still covers the words. Cut its mids some more.')],
      },
    ],
  },
  {
    number: 3,
    title: 'Rumble out of the voice',
    teaches: 'A voice has a little low rumble it does not need: a bass cut clears it away.',
    song: 'ballad',
    theory: [
      'A microphone picks up more than the voice: breathing, a little boom, the hum of the room. These low sounds add nothing to the words, and they muddy the bass.',
      'So producers give the voice a bass cut, just as they do for the piano and the guitar. Too much, though, and the voice sounds thin, like a voice on a phone.',
      'The voices in this song share their tone controls: the backing voices change too.',
    ],
    examples: [{ label: 'The voice: boomy, then clean', section: 'verse1', a: { label: 'Boomy', mix: mix({ knobs: { Vocal: { bass: 6, bassCut: -8 } } }) }, b: { label: 'Clean', mix: STANDARD } }],
    practice: [
      {
        label: 'Rumble out of the voice',
        task: 'The voice booms in the lows. Take back its bass boost, then turn up its Bass cut until the voice is clean but still warm.',
        section: 'verse1',
        start: mix({ knobs: { Vocal: { bass: 6, bassCut: -8 } } }),
        controls: [knob('Vocal', 'bass'), knob('Vocal', 'bassCut')],
        rules: [],
        knobRules: [
          turned('Vocal', 'bass', -3, 2, 'The voice has lost its warmth. Give it a little more bass.', 'The voice still booms. Cut its bass.'),
          turned('Vocal', 'bassCut', -2, 6, 'There is still rumble under the voice. Turn the bass cut up.', 'The voice now sounds thin, like a phone. Turn the bass cut down.'),
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'Words you can hear',
    teaches: 'The crisp sounds of words, the "s" and the "t", live in the highs.',
    song: 'bright-pop',
    theory: [
      'Say "sss" and then "ooo". The "sss" is full of high sounds and the "ooo" is much lower. Many of the sounds that tell words apart live in the highs.',
      'So when a voice has too little treble, the words blur, even when the voice is loud enough. Too much, and every "s" hisses.',
      'Turn the voice’s treble until the words are crisp and easy to follow, but not sharp.',
    ],
    examples: [{ label: 'The voice: dull, then crisp', section: 'verse1', a: { label: 'Dull', mix: mix({ knobs: { Vocal: { treble: -8 } } }) }, b: { label: 'Crisp', mix: STANDARD } }],
    practice: [
      {
        label: 'Words you can hear',
        task: 'The voice sounds dull and the words blur. Turn up its Treble until every word is crisp.',
        section: 'verse1',
        start: mix({ knobs: { Vocal: { treble: -8 } } }),
        controls: [knob('Vocal', 'treble')],
        rules: [],
        knobRules: [turned('Vocal', 'treble', -2, 3, 'The words still blur. Give the voice more treble.', 'Now every "s" hisses. Turn the treble down a little.')],
      },
    ],
  },
  {
    number: 5,
    title: 'Steady words',
    teaches: 'A voice jumps between soft and loud: a compressor makes every word heard.',
    song: 'rock',
    theory: [
      'A singer does not sing every word at the same loudness. Some words come out strongly, others almost disappear, and in a loud rock band the quiet ones are lost.',
      'So the voice is compressed until every word can be heard. In volume 4 you learned how: the compressor turns the loud words down, and then the whole voice back up.',
      'Squeeze until the quiet words come forward, and stop before the voice is squashed flat.',
    ],
    examples: [{ label: 'The voice: uneven, then steady', section: 'verse1', a: { label: 'Uneven', mix: mix({ knobs: { Vocal: { squeeze: -8 } } }) }, b: { label: 'Steady', mix: STANDARD } }],
    practice: [
      {
        label: 'Steady words',
        task: 'The voice’s compressor is hardly working, so some words get lost under the guitars. Turn up its Squeeze until every word is heard.',
        section: 'verse1',
        start: mix({ knobs: { Vocal: { squeeze: -8 } } }),
        controls: [knob('Vocal', 'squeeze')],
        rules: [],
        knobRules: [turned('Vocal', 'squeeze', -2, 5, 'Some words still get lost. Squeeze a little more.', 'The voice is now squashed flat. Squeeze less.')],
      },
    ],
  },
  {
    number: 6,
    title: 'Close, not far',
    teaches: 'For a voice that is close but not dry: less reverb, a little more echo.',
    song: 'ballad',
    theory: [
      'A voice with a lot of reverb sounds far away. A voice with none sounds stuck on top of the song.',
      'Producers have a trick: echo instead of more reverb. An echo in time with the song fills the gaps between the lines, but it does not cover the words, so the voice stays close and still sounds big.',
      'Turn the reverb down until the singer is close, then add a little echo and listen for it at the ends of the lines.',
    ],
    examples: [
      { label: 'The voice: far away, then close with a little echo', section: 'verse1', a: { label: 'Far away', mix: mix({ knobs: { Vocal: { reverb: 12, echo: -30 } } }) }, b: { label: 'Close, with echo', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Close, not far',
        task: 'The voice has too much reverb and no echo. Turn its Reverb down until it sounds close, then turn its Echo up until you hear it at the ends of the lines.',
        section: 'verse1',
        start: mix({ knobs: { Vocal: { reverb: 12, echo: -30 } } }),
        controls: [knob('Vocal', 'reverb'), knob('Vocal', 'echo')],
        rules: [],
        knobRules: [
          turned('Vocal', 'reverb', -6, 2, 'The voice is now completely dry. Give it a little reverb.', 'The voice still sounds far away. Turn its reverb down.'),
          turned('Vocal', 'echo', -4, 8, 'You can hardly hear the echo yet. Turn it up.', 'The echoes now cover the words. Turn the echo down a little.'),
        ],
      },
    ],
  },
  {
    number: 7,
    title: 'Harmonies below the lead',
    teaches: 'Harmonies and doubles belong below the lead voice: you notice them when they stop.',
    song: 'ballad',
    theory: [
      'Backing voices sing with the lead and make the chorus wider and warmer. But they are there to support it, not to compete.',
      'When harmonies are as loud as the lead, the listener does not know which voice to follow. When they are right, you hardly notice them until they stop.',
      'Mute them now and then to check: do you miss them?',
    ],
    examples: [{ label: 'The chorus: harmonies too loud, then below the lead', section: 'chorus1', a: { label: 'Too loud', mix: mix({ trims: { 'Backing vocals 1': 6, 'Backing vocals 2': 6 } }) }, b: { label: 'Below the lead', mix: STANDARD } }],
    practice: [
      {
        label: 'Harmonies below the lead',
        task: 'The two backing voices compete with the lead. Bring them down until they sit below it, but not so far that you would not miss them.',
        section: 'chorus1',
        start: mix({ trims: { 'Backing vocals 1': 6, 'Backing vocals 2': 6 } }),
        controls: [fader('Backing vocals 1'), fader('Backing vocals 2')],
        rules: [
          level('Backing vocals 1', -6, 2, 'Backing vocals 1 has almost gone. Bring it up a little.', 'Backing vocals 1 still competes with the lead. Bring it down.'),
          level('Backing vocals 2', -6, 2, 'Backing vocals 2 has almost gone. Bring it up a little.', 'Backing vocals 2 still competes with the lead. Bring it down.'),
        ],
      },
    ],
  },
  {
    number: 8,
    title: 'Dry verse, wide chorus',
    teaches: 'Verses drier and closer, choruses wider: the voice changes with the song.',
    song: 'bright-pop',
    theory: [
      'In the verse the singer tells the story, close to the listener: little reverb. In the chorus the voice can open up: a little more reverb makes it sound bigger.',
      'Some Casperaki styles do this by themselves. Here it is the wrong way round: the verse is wet and the chorus dry.',
      'Fix the verse first, then the chorus.',
    ],
    examples: [{ label: 'The verse: wet, then close', section: 'verse1', a: { label: 'Wet', mix: mix({ knobs: { Vocal: { reverb: 10 } } }) }, b: { label: 'Close', mix: STANDARD } }],
    practice: [
      {
        label: 'Verse',
        task: 'The voice has too much reverb in this verse. Turn its Reverb down so the story sounds close.',
        section: 'verse1',
        start: mix({ knobs: { Vocal: { reverb: 10 } } }),
        controls: [knob('Vocal', 'reverb')],
        rules: [],
        knobRules: [turned('Vocal', 'reverb', -6, 2, 'The voice is now completely dry. Give it a little reverb.', 'The verse voice still sounds far away. Turn its reverb down.')],
      },
      {
        label: 'Chorus',
        task: 'In this chorus the voice is almost dry and sounds small. Give it more reverb until it opens up with the band.',
        section: 'chorus1',
        start: mix({ knobs: { Vocal: { reverb: -12 } } }),
        controls: [knob('Vocal', 'reverb')],
        rules: [],
        knobRules: [turned('Vocal', 'reverb', -4, 5, 'The chorus voice still sounds small and dry. Give it more reverb.', 'Now the voice is far away. Turn its reverb down a little.')],
      },
    ],
  },
  {
    number: 9,
    title: 'Your vocal',
    teaches: 'Mix a voice yourself: level, tone, squeeze, space and harmonies.',
    song: 'rock',
    theory: [
      'Now it is your turn to mix a voice from start to finish. Five things are wrong in this chorus.',
      'Work in the order you have learned: first the level, then the tone, then the squeeze, then the space. Last, set the harmonies below the lead.',
      'Listen to the whole chorus after each change. The goal is a voice that is clear, steady and close, with the band around it.',
    ],
    examples: [{ label: 'This chorus: the voice in a mess, then mixed', section: 'chorus1', a: { label: 'In a mess', mix: ROCK_VOCAL_MESS }, b: { label: 'Mixed', mix: STANDARD } }],
    practice: [
      {
        label: 'Your vocal',
        task: 'The voice is too quiet, dull, uneven and far away, and the first backing voice is too loud. Fix all of it.',
        section: 'chorus1',
        start: ROCK_VOCAL_MESS,
        controls: [fader('Vocal'), knob('Vocal', 'treble'), knob('Vocal', 'squeeze'), knob('Vocal', 'reverb'), fader('Backing vocals 1')],
        rules: [
          level('Vocal', -3, 3, 'The voice is still too quiet. Bring it up.', 'The voice now drowns out the band. Bring it down a little.'),
          level('Backing vocals 1', -6, 2, 'Backing vocals 1 has almost gone. Bring it up a little.', 'Backing vocals 1 still competes with the lead. Bring it down.'),
        ],
        knobRules: [
          turned('Vocal', 'treble', -2, 3, 'The words still blur. Give the voice more treble.', 'Now every "s" hisses. Turn the treble down a little.'),
          turned('Vocal', 'squeeze', -2, 5, 'Some words still get lost. Squeeze a little more.', 'The voice is now squashed flat. Squeeze less.'),
          turned('Vocal', 'reverb', -5, 3, 'The voice is now too dry. Give it a little reverb.', 'The voice still sounds far away. Turn its reverb down.'),
        ],
      },
    ],
  },
];
