// Volume 5 of the Music Production school, "Building a Song": arranging, as the Learn book's chapters 1 ("Building a
// track in layers") and 8 ("Finishing a track") explain it: layers that join in, a small intro, parts that take turns,
// call and response, the biggest last chorus. A step can loop from one section into the next (`through`); a part that
// plays only in the later section is then switched on or off there alone, so Mute tries an arrangement idea across a
// change of section. Choosing which parts play in each section of one loop (a real arrangement edit) waits for a song
// edit and reload in the page (the design's addendum).

import { fader, level, mix, mute, playing, silenced, STANDARD } from './build';
import type { ProductionLesson } from './lesson';

const POP_CHORUS_LAYERS = ['PopStrings', 'Synths', 'Backing vocals 1', 'Backing vocals 2'];

export const BUILDING_A_SONG: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'Layers join in',
    teaches: 'A chorus feels big because more layers join in when it starts.',
    song: 'bright-pop',
    theory: [
      'A song is split into sections, each with a job. The verse tells the story. The chorus is the big part everyone sings along to: more layers join in, and it feels fuller.',
      'In this lesson the loop plays the pre-chorus and runs on into the chorus, so you hear the moment the chorus begins. Some layers only play in the chorus. Mute them and the chorus has nowhere to go.',
      'Mute only changes what you hear: it lets you try an arrangement idea before you change the song in Studio.',
    ],
    examples: [
      {
        label: 'Pre-chorus into chorus: without the chorus layers, then with them',
        section: 'preChorus1',
        through: 'chorus1',
        a: { label: 'Without the chorus layers', mix: mix({ muted: POP_CHORUS_LAYERS }) },
        b: { label: 'With them', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Layers join in',
        task: 'The layers that should join in the chorus are switched off, so the chorus does not lift. Bring them in, one at a time, and listen to the chorus grow.',
        section: 'preChorus1',
        through: 'chorus1',
        start: mix({ muted: POP_CHORUS_LAYERS }),
        controls: POP_CHORUS_LAYERS.map(mute),
        rules: [
          playing('PopStrings', 'The strings are still switched off. Unmute them and hear the chorus fill out.'),
          playing('Synths', 'The synths are still switched off. Unmute them: they play the chorus’s bright tune.'),
          playing('Backing vocals 1', 'Backing vocals 1 is still switched off. The chorus needs its harmonies.'),
          playing('Backing vocals 2', 'Backing vocals 2 is still switched off. The chorus needs its harmonies.'),
        ],
      },
    ],
  },
  {
    number: 2,
    title: 'Start small',
    teaches: 'An intro is the opening: often only a few layers, so that something is about to happen.',
    song: 'rock',
    theory: [
      'A good story does not tell you everything on the first page. An intro is often sparse, with only a few layers. It sounds as if something is about to happen.',
      'If every layer plays from the first second, the song has nowhere left to go. Keep some layers back for later, and their arrival will sound exciting.',
      'In this intro everything plays. Try it with less: keep the beat, the bass and a guitar, and save the piano and the pad for later.',
    ],
    examples: [{ label: 'The intro: everything at once, then smaller', section: 'intro', a: { label: 'Everything at once', mix: STANDARD }, b: { label: 'Smaller', mix: mix({ muted: ['Keys', 'Pad'] }) } }],
    practice: [
      {
        label: 'Start small',
        task: 'Make this intro smaller: switch off the parts you would save for later, but keep the drums and the first guitar.',
        section: 'intro',
        start: STANDARD,
        controls: [mute('Drums'), mute('Guitar'), mute('Keys'), mute('Pad')],
        rules: [
          playing('Drums', 'Keep the drums: even a small intro needs its beat.'),
          playing('Guitar', 'Keep the first guitar: the intro needs something to play the chords.'),
          silenced('Keys', 'The piano is still playing. Save it for the chorus: switch it off here.'),
          silenced('Pad', 'The pad is still playing. Save it for later: switch it off here.'),
        ],
      },
    ],
  },
  {
    number: 3,
    title: 'Drop out, come back',
    teaches: 'Parts take turns: when something has been missing for a while, its return sounds exciting.',
    song: 'dance',
    theory: [
      'Layers drop out to make space, then come back in to give a lift. It is the biggest way of making room, and dance music uses it all the time.',
      'In this song the break is quiet: the drums and the bass rest. Then, in the pre-chorus, they come back. The loop plays the break and runs on into the pre-chorus.',
      'Here someone has left the drums and the bass out of the pre-chorus too, so nothing comes back. Bring them in and feel the lift.',
    ],
    examples: [
      { label: 'Break into pre-chorus: nothing comes back, then the beat returns', section: 'break1', through: 'preChorus2', a: { label: 'Nothing comes back', mix: mix({ muted: ['Drums', 'Bass'] }) }, b: { label: 'The beat returns', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Drop out, come back',
        task: 'After the break, the drums and the bass should come back. They are switched off. Bring them back and listen to the lift.',
        section: 'break1',
        through: 'preChorus2',
        start: mix({ muted: ['Drums', 'Bass'] }),
        controls: [mute('Drums'), mute('Bass')],
        rules: [
          playing('Drums', 'The drums are still switched off, so nothing lifts after the break. Bring them back.'),
          playing('Bass', 'The bass is still switched off. Bring it back with the drums.'),
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'Call and response',
    teaches: 'One part plays an idea and another answers it, like two people talking.',
    song: 'dance',
    theory: [
      'Parts can take turns within a phrase too: one plays a short idea, the other answers while the first one rests. This is called call and response.',
      'In this song the voice sings the chorus, and then in the drop the lead synth answers it with a tune of its own. The loop plays the chorus and runs on into the drop.',
      'Here the answer is missing, and when it comes back it is far too quiet. Bring it in, and set it loud enough to answer the voice.',
    ],
    examples: [
      { label: 'Chorus into drop: no answer, then the synth answers', section: 'chorus1', through: 'bridge1', a: { label: 'No answer', mix: mix({ muted: ['Synths'] }) }, b: { label: 'The synth answers', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Call and response',
        task: 'The lead synth should answer the voice in the drop. Switch it on, then bring its fader up until the answer is as strong as the call.',
        section: 'chorus1',
        through: 'bridge1',
        start: mix({ muted: ['Synths'], trims: { Synths: -10 } }),
        controls: [mute('Synths'), fader('Synths')],
        rules: [
          playing('Synths', 'The lead synth is still switched off, so the voice gets no answer.'),
          level('Synths', -3, 3, 'The answer is too quiet next to the voice. Bring the synth up.', 'The synth now shouts over everything. Bring it down a little.'),
        ],
      },
    ],
  },
  {
    number: 5,
    title: 'The last chorus is the biggest',
    teaches: 'Harmonies are strongest in the chorus, and best of all in the last one.',
    song: 'rock',
    theory: [
      'A song builds. The first chorus is big, but the last one should be the biggest of all: it is the ending everyone has been waiting for.',
      'Harmonies, the backing voices that sing with the lead, are a good way to make it bigger. So is a part that has been saved for the chorus, like the piano here.',
      'In this last chorus the harmonies and the piano have been pulled right down. Bring them up until the chorus soars, but keep the lead voice on top.',
    ],
    examples: [
      {
        label: 'The last chorus: small, then big',
        section: 'chorus5',
        a: { label: 'Small', mix: mix({ trims: { 'Backing vocals 1': -10, 'Backing vocals 2': -10, Keys: -8 } }) },
        b: { label: 'Big', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'The last chorus is the biggest',
        task: 'This last chorus sounds small. Bring up the harmonies and the piano until it soars, with the lead voice still on top.',
        section: 'chorus5',
        start: mix({ trims: { 'Backing vocals 1': -10, 'Backing vocals 2': -10, Keys: -8 } }),
        controls: [fader('Backing vocals 1'), fader('Backing vocals 2'), fader('Keys')],
        rules: [
          level('Backing vocals 1', -4, 3, 'Backing vocals 1 is still too quiet: you should miss it when it stops.', 'Backing vocals 1 is louder than the lead now. Harmonies sit below it.'),
          level('Backing vocals 2', -4, 3, 'Backing vocals 2 is still too quiet: you should miss it when it stops.', 'Backing vocals 2 is louder than the lead now. Harmonies sit below it.'),
          level('Keys', -3, 3, 'The piano is still too quiet to fill out the chorus.', 'The piano now covers the voice. Bring it down a little.'),
        ],
      },
    ],
  },
  {
    number: 6,
    title: 'Build the song',
    teaches: 'From verse to pre-chorus to chorus, the song builds one layer at a time.',
    song: 'bright-pop',
    theory: [
      'Now you build the start of a song yourself. The verse is small: drums, bass, a guitar and the voice. The pre-chorus adds the pad. The chorus adds the strings, the synths and the harmonies.',
      'Each step of this lesson loops from one section into the next. Bring in the layers where they belong, and listen to the song climb.',
      'When something new joins at the start of a section, the listener feels the song move forward.',
    ],
    examples: [
      {
        label: 'Verse into pre-chorus: the pad missing, then joining',
        section: 'verse1',
        through: 'preChorus1',
        a: { label: 'Pad missing', mix: mix({ muted: ['Pad'] }) },
        b: { label: 'Pad joining', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Verse to pre-chorus',
        task: 'The pad should join when the pre-chorus starts. It is switched off. Bring it in.',
        section: 'verse1',
        through: 'preChorus1',
        start: mix({ muted: ['Pad'] }),
        controls: [mute('Pad')],
        rules: [playing('Pad', 'The pad is still switched off, so the pre-chorus does not lift. Bring it in.')],
      },
      {
        label: 'Pre-chorus to chorus',
        task: 'Now the chorus: bring in the strings, the synths and the harmonies, and set the synths so that they do not hide the voice.',
        section: 'preChorus1',
        through: 'chorus1',
        start: mix({ muted: POP_CHORUS_LAYERS, trims: { Synths: 8 } }),
        controls: [...POP_CHORUS_LAYERS.map(mute), fader('Synths')],
        rules: [
          playing('PopStrings', 'The strings are still switched off.'),
          playing('Synths', 'The synths are still switched off.'),
          playing('Backing vocals 1', 'Backing vocals 1 is still switched off.'),
          playing('Backing vocals 2', 'Backing vocals 2 is still switched off.'),
          level('Synths', -4, 3, 'The synths are now too quiet to hear their tune.', 'The synths hide the voice. Bring them down.'),
        ],
      },
    ],
  },
];
