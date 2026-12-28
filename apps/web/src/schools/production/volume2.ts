// Volume 2 of the Music Production school, "Tone": EQ, as the Learn book's chapter 5 ("EQ, the tone controls") explains
// it, in its words: lows, mids and highs, boost and cut, the bass cut and the treble cut, cut before you boost. The tone
// knobs turn the EQ on the part's group bus (knobs.ts), so a part that shares its bus (the voices) changes together.

import { fader, knob, level, mix, STANDARD, turned } from './build';
import type { ProductionLesson } from './lesson';

export const TONE: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'Lows, mids and highs',
    teaches: 'Every sound has lows, mids and highs. The EQ turns each of them up or down.',
    song: 'ballad',
    theory: [
      'A piano note, a voice or a drum is not one frequency but many at once: some low, some in the middle, some high. How much of each there is gives a sound its tone.',
      'The EQ (short for equaliser) is a set of tone controls. Bass turns the lows up or down: the thump and the boom. Middle turns the mids: most of the body of voices, guitars and pianos. Treble turns the highs: the bright, crisp, airy part.',
      'Turning a range up is a boost. Turning it down is a cut. In this lesson you turn the piano’s treble.',
    ],
    examples: [
      { label: 'The piano: its highs cut, then as the song has it', section: 'intro', a: { label: 'Highs cut', mix: mix({ knobs: { Keys: { treble: -8 } } }) }, b: { label: 'As the song has it', mix: STANDARD } },
      { label: 'The piano: its lows boosted, then as the song has it', section: 'intro', a: { label: 'Lows boosted', mix: mix({ knobs: { Keys: { bass: 8 } } }) }, b: { label: 'As the song has it', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Lows, mids and highs',
        task: 'Someone has cut the piano’s highs, and it sounds dull, as if it were behind a curtain. Turn its Treble knob until the piano sounds bright and clear again.',
        section: 'intro',
        start: mix({ knobs: { Keys: { treble: -8 } } }),
        controls: [knob('Keys', 'treble')],
        rules: [],
        knobRules: [turned('Keys', 'treble', -2, 3, 'The piano still sounds dull. Give it more treble.', 'Now the piano sounds sharp and thin. Turn the treble down a little.')],
      },
    ],
  },
  {
    number: 2,
    title: 'Boost and cut',
    teaches: 'A big boost makes a part stick out in an ugly way. Cut it back until it sounds natural.',
    song: 'rock',
    theory: [
      'A little boost can bring out a sound’s character. A big one makes the part honk or fizz, and it sticks out of the mix.',
      'When a part sounds strange but is not simply too loud, the problem is often its tone. Listen for which range is too much: the lows (boomy), the mids (honky, like talking through a cardboard tube) or the highs (fizzy).',
      'Then cut that range back, a step at a time, and listen after each step.',
    ],
    examples: [{ label: 'The pad: its mids boosted, then as the song has it', section: 'verse1', a: { label: 'Mids boosted', mix: mix({ knobs: { Pad: { middle: 8 } } }) }, b: { label: 'As the song has it', mix: STANDARD } }],
    practice: [
      {
        label: 'Boost and cut',
        task: 'The pad’s mids have been boosted a lot, so it honks and gets in the way of the voice. Cut its Middle knob until it sits softly behind the singer.',
        section: 'verse1',
        start: mix({ knobs: { Pad: { middle: 8 } } }),
        controls: [knob('Pad', 'middle')],
        rules: [],
        knobRules: [turned('Pad', 'middle', -3, 2, 'Now the pad sounds hollow and thin. Give it a little more middle.', 'The pad still honks. Cut its middle some more.')],
      },
    ],
  },
  {
    number: 3,
    title: 'The bass cut',
    teaches: 'Cut the lows from the parts that do not need them, so the bass and the kick have the bottom to themselves.',
    song: 'rock',
    theory: [
      'Lots of instruments make a little low rumble you hardly notice on its own: a guitar, a piano, a pad. When many tracks add their bit, the bottom of the mix gets muddy, and the real bass and kick cannot be heard clearly.',
      'So producers cut the lows from every track that does not need them. This is a bass cut, also called a high-pass filter: it lets the highs pass and stops the lows. Turn it up and more of the lows are cut away.',
      'It is another way of making room. The piano still sounds like a piano, but it leaves the bottom of the song to the bass.',
    ],
    examples: [
      {
        label: 'The piano: rumbling in the lows, then cleaned up',
        section: 'chorus1',
        a: { label: 'Rumbling', mix: mix({ knobs: { Keys: { bass: 6, bassCut: -8 } } }) },
        b: { label: 'Cleaned up', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'The bass cut',
        task: 'The piano rumbles in the lows and muddies the bass in this chorus. Take its bass boost back, then turn up its Bass cut until the bass is clear again.',
        section: 'chorus1',
        start: mix({ knobs: { Keys: { bass: 6, bassCut: -8 } } }),
        controls: [knob('Keys', 'bass'), knob('Keys', 'bassCut')],
        rules: [],
        knobRules: [
          turned('Keys', 'bass', -3, 2, 'The piano has lost its warmth. Give it a little more bass.', 'The piano still booms. Turn its Bass knob down.'),
          turned('Keys', 'bassCut', -2, 8, 'There is still rumble under the piano. Turn its bass cut up.', 'You have cut so much that the piano sounds thin and tinny. Turn the bass cut down a little.'),
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'Clear the bottom',
    teaches: 'A bass cut on each part that does not need the lows: the guitar and the pad.',
    song: 'ballad',
    theory: [
      'One rumbling part is easy to hear. Two or three, each with a little rumble, add up to mud, and it is harder to say where it comes from.',
      'Solo is not needed here: try the bass cut on one part, listen to the bass and the kick, then try the next part.',
      'Leave the bass and the drums alone. They are the parts that should own the bottom of the song.',
    ],
    examples: [
      {
        label: 'The chorus: guitar and pad without a bass cut, then with one',
        section: 'chorus1',
        a: { label: 'Without a bass cut', mix: mix({ knobs: { Guitar: { bassCut: -8 }, Pad: { bassCut: -8, bass: 4 } } }) },
        b: { label: 'With a bass cut', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Clear the bottom',
        task: 'The guitar and the pad both rumble in this chorus, and the bass sounds muddy. Give each of them a bass cut until the bass and the kick are clear.',
        section: 'chorus1',
        start: mix({ knobs: { Guitar: { bassCut: -8 }, Pad: { bassCut: -8, bass: 4 } } }),
        controls: [knob('Guitar', 'bassCut'), knob('Pad', 'bassCut')],
        rules: [],
        knobRules: [
          turned('Guitar', 'bassCut', -3, 8, 'The guitar still rumbles under the bass. Turn its bass cut up.', 'The guitar now sounds thin and small. Turn its bass cut down a little.'),
          turned('Pad', 'bassCut', -2, 9, 'The pad still muddies the bottom. Turn its bass cut up.', 'The pad now sounds thin. Turn its bass cut down a little.'),
        ],
      },
    ],
  },
  {
    number: 5,
    title: 'Make room with a cut',
    teaches: 'When two parts hide each other, cut one of them where the other is strongest.',
    song: 'bright-pop',
    theory: [
      'Most of a voice lives in the mids. So do guitars. When a guitar is strong in the mids, it covers the words, even when it is not too loud.',
      'You met this in volume 1: clear comes before loud. With an EQ you can make room without turning the guitar down at all. Cut the guitar’s mids, and the words come through, while the guitar keeps its lows and highs.',
      'Leave the voice’s fader where it is. The point is to make room, not to shout louder.',
    ],
    examples: [{ label: 'The verse: the guitar’s mids boosted, then as the song has it', section: 'verse1', a: { label: 'Guitar covers the words', mix: mix({ knobs: { Guitar: { middle: 7 } } }) }, b: { label: 'Room for the words', mix: STANDARD } }],
    practice: [
      {
        label: 'Make room with a cut',
        task: 'The guitar is strong in the mids and covers the words. Cut the guitar’s Middle knob until every word is clear. Try not to touch the voice.',
        section: 'verse1',
        start: mix({ knobs: { Guitar: { middle: 7 } } }),
        controls: [knob('Guitar', 'middle'), fader('Vocal')],
        rules: [level('Vocal', -2, 3, 'You turned the voice down. Bring it back up.', 'You turned the voice up. Bring it back, and cut the guitar’s mids instead.')],
        knobRules: [turned('Guitar', 'middle', -5, 1, 'Now the guitar sounds hollow. Give it back a little middle.', 'The guitar still covers the words. Cut its mids some more.')],
      },
    ],
  },
  {
    number: 6,
    title: 'The treble cut',
    teaches: 'Less treble makes a part softer and further away. Too much, and it sounds under water.',
    song: 'ballad',
    theory: [
      'Cutting the highs makes a sound soft, dull and muffled, like music in another room. When sound travels a long way, or through a wall, its highs fade first. So a sound with less treble seems further away.',
      'The treble cut (also called a low-pass filter) is useful: a little of it moves a part into the background, so the important parts can stand in front.',
      'But too much, and the part sounds as if it were under water, and you stop hearing what it plays.',
    ],
    examples: [{ label: 'The pad: a strong treble cut, then as the song has it', section: 'verse1', a: { label: 'Treble cut', mix: mix({ knobs: { Pad: { trebleCut: 10 } } }) }, b: { label: 'As the song has it', mix: STANDARD } }],
    practice: [
      {
        label: 'The treble cut',
        task: 'The pad has so much treble cut that it sounds as if it were under water. Turn its Treble cut down until the pad is soft but you can hear its shimmer again.',
        section: 'verse1',
        start: mix({ knobs: { Pad: { trebleCut: 13 } } }),
        controls: [knob('Pad', 'trebleCut')],
        rules: [],
        knobRules: [turned('Pad', 'trebleCut', 0, 5, 'Now the pad is bright again. That is fine.', 'The pad still sounds under water. Turn the treble cut down.')],
      },
    ],
  },
  {
    number: 7,
    title: 'Cut before you boost',
    teaches: 'Taking away what you do not need usually sounds cleaner than adding more of what you do.',
    song: 'bright-pop',
    theory: [
      'A good rule from producers: cut before you boost. When the voice is hidden, the first idea is to boost its mids. But then the voice gets harsh, and the part that hides it is still there.',
      'Find the part in the way and cut it instead. Here the synths are strong in the mids, right where the voice is.',
      'Each boost makes a part louder and fuller, so after a while everything is boosted and nothing stands out. Cuts make room.',
    ],
    examples: [
      {
        label: 'Two ways to free the voice',
        section: 'chorus1',
        a: { label: 'Voice’s mids boosted', mix: mix({ knobs: { Synths: { middle: 6 }, Vocal: { middle: 6 } } }) },
        b: { label: 'Synths’ mids cut back', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Cut before you boost',
        task: 'The synths are strong in the mids and hide the voice. Free the voice by cutting the synths’ mids. Leave the voice’s Middle knob where it is, or put it back.',
        section: 'chorus1',
        start: mix({ knobs: { Synths: { middle: 6 } } }),
        controls: [knob('Synths', 'middle'), knob('Vocal', 'middle')],
        rules: [],
        knobRules: [
          turned('Vocal', 'middle', -2, 2, 'You cut the voice’s mids: put them back, and cut the synths instead.', 'You boosted the voice. Put it back, and cut the synths’ mids instead.'),
          turned('Synths', 'middle', -4, 1, 'Now the synths sound hollow. Give them back a little middle.', 'The synths still hide the voice. Cut their mids some more.'),
        ],
      },
    ],
  },
  {
    number: 8,
    title: 'Your tone',
    teaches: 'Three parts with the wrong tone: find each problem by ear and fix it.',
    song: 'ballad',
    theory: [
      'Now it is your turn. Three parts of this chorus have the wrong tone. One booms, one fizzes and one sounds thin and hollow.',
      'Listen for each problem in turn. Is it in the lows, the mids or the highs? Then turn that knob, a step at a time.',
      'Remember the rules: cut what is too much, keep boosts small, and check with the whole band playing.',
    ],
    examples: [
      {
        label: 'This chorus: with the wrong tones, then as the song has it',
        section: 'chorus1',
        a: { label: 'Wrong tones', mix: mix({ knobs: { Keys: { bass: 7 }, Pad: { treble: 7 }, Guitar: { middle: -7 } } }) },
        b: { label: 'As the song has it', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Your tone',
        task: 'The piano booms, the pad fizzes and the guitar sounds hollow. Fix the tone of each one with its knob.',
        section: 'chorus1',
        start: mix({ knobs: { Keys: { bass: 7 }, Pad: { treble: 7 }, Guitar: { middle: -7 } } }),
        controls: [knob('Keys', 'bass'), knob('Pad', 'treble'), knob('Guitar', 'middle')],
        rules: [],
        knobRules: [
          turned('Keys', 'bass', -3, 2, 'The piano has lost its warmth. Give it a little more bass.', 'The piano still booms. Cut its bass.'),
          turned('Pad', 'treble', -3, 2, 'The pad now sounds dull. Give it a little more treble.', 'The pad still fizzes. Cut its treble.'),
          turned('Guitar', 'middle', -2, 3, 'The guitar still sounds hollow. Give it more middle.', 'The guitar now honks. Cut its middle a little.'),
        ],
      },
    ],
  },
];
