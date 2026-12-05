// Volume 1 of the Music Production school, "Listening and Balance" (docs/superpowers/specs/2026-12-05-production-school-
// design.md, section 6): 12 lessons for beginners of school age, taught from the Studio assistant's guide
// (apps/brain/data/guide: levels, studio, drums, bass, vocals, arrangement, song-form). Each lesson plays one of the four
// practice songs (apps/brain/data/school-songs). A fader trim of 0 is the song's standard mix, Casperaki's own balance
// for its style, so every target centres on 0; the starting changes are big enough to hear clearly and fail the check.
// What the pupil reads never holds a dB number (test/production-volume1.test.ts).

import type { Control, MixSettings, ProductionLesson, Rule } from './lesson';

/** The song's standard mix: nothing changed. */
const STANDARD: MixSettings = { trims: {}, muted: [], solo: [] };
const mix = (m: Partial<MixSettings>): MixSettings => ({ ...STANDARD, ...m });

const fader = (lane: string): Control => ({ kind: 'fader', lane });
const mute = (lane: string): Control => ({ kind: 'mute', lane });
const solo = (lane: string): Control => ({ kind: 'solo', lane });

const level = (lane: string, min: number, max: number, tooLow: string, tooHigh: string): Rule => ({ kind: 'fader', lane, min, max, tooLow, tooHigh });
/** The lane must be playing (not muted). */
const playing = (lane: string, wrong: string): Rule => ({ kind: 'muted', lane, want: false, wrong });
/** The lane must be muted. */
const silenced = (lane: string, wrong: string): Rule => ({ kind: 'muted', lane, want: true, wrong });

const BALLAD_CHORUS3_MESS = mix({
  trims: { Drums: -7, Bass: 7, Vocal: -7, Keys: 6, Guitar: -8, Pad: 7, 'Backing vocals 1': 7, 'Backing vocals 2': 7 },
});

export const LISTENING_AND_BALANCE: readonly ProductionLesson[] = [
  {
    number: 1,
    title: 'What a mix is',
    teaches: 'A song is many parts playing together. Hear them one at a time.',
    song: 'bright-pop',
    theory: [
      'A song is made of many parts playing at once: drums, bass, guitars, keyboards and voices. In a music program each part has its own track, a row of its own. Mixing means deciding how loud each part is, so that together they sound like one song.',
      'Solo lets you hear one part on its own. Press Solo on a track and every other part goes quiet. Press it again and the whole band comes back. Solo and Mute only change what you hear: they never change the song itself.',
      'Every part has a job. The voice tells the story. The drums keep the beat. The bass joins the beat to the chords. The other parts fill the space around them.',
    ],
    examples: [
      { label: 'The chorus: the voice alone, then the whole band', section: 'chorus1', a: { label: 'Voice alone', mix: mix({ solo: ['Vocal'] }) }, b: { label: 'Whole band', mix: STANDARD } },
      { label: 'The bass: alone, then inside the band', section: 'chorus1', a: { label: 'Bass alone', mix: mix({ solo: ['Bass'] }) }, b: { label: 'Whole band', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'What a mix is',
        task: 'Some parts of this chorus are switched off. Use Solo to hear each one alone. Then unmute them one at a time, and listen to what each part adds to the song.',
        section: 'chorus1',
        start: mix({ muted: ['Drums', 'Bass', 'Guitar', 'Synths'] }),
        controls: [mute('Drums'), solo('Drums'), mute('Bass'), solo('Bass'), mute('Guitar'), solo('Guitar'), mute('Synths'), solo('Synths'), solo('Vocal')],
        rules: [
          playing('Drums', 'The drums are still switched off. Unmute them and hear the beat come in.'),
          playing('Bass', 'The bass is still switched off. Unmute it and hear the bottom of the song fill in.'),
          playing('Guitar', 'The guitar is still switched off. Unmute it and listen to what it adds.'),
          playing('Synths', 'The synths are still switched off. Unmute them and listen to the bright tune they add.'),
        ],
      },
    ],
  },
  {
    number: 2,
    title: 'Mute and solo',
    teaches: 'Find one part inside the whole song with Solo, and switch it off with Mute.',
    song: 'ballad',
    theory: [
      'Mute switches a part off. Everything else keeps playing, so you hear the song without it. Solo does the opposite: only that part plays.',
      'Together they help you find a part. Solo a track to learn its sound. Then play the whole band and listen for that sound inside it. Mute it, and listen to what goes missing.',
      'Mixers do this all the time. A good question to ask is: do I miss this part when it is muted? If you do not miss it, maybe the song does not need it.',
    ],
    examples: [
      { label: 'The shaker: alone, then inside the whole verse', section: 'verse1', a: { label: 'The shaker alone', mix: mix({ solo: ['Loop'] }) }, b: { label: 'The whole verse', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Mute and solo',
        task: 'A shaker plays in this verse: a small rattle that keeps time. Find out which track it is by soloing them one at a time. Then mute it, and hear the verse without it.',
        section: 'verse1',
        start: STANDARD,
        controls: [mute('Drums'), solo('Drums'), mute('Keys'), solo('Keys'), mute('Pad'), solo('Pad'), mute('Loop'), solo('Loop')],
        rules: [
          playing('Drums', 'The drums are not the shaker. Unmute them and keep listening.'),
          playing('Keys', 'The piano (Keys) is not the shaker. Unmute it and keep listening.'),
          playing('Pad', 'The pad is not the shaker. Unmute it and keep listening.'),
          silenced('Loop', 'The shaker is still playing. Solo each track to find the rattle, then mute that one.'),
        ],
      },
    ],
  },
  {
    number: 3,
    title: 'The fader',
    teaches: 'Make a part louder or quieter with its fader, in small steps.',
    song: 'dance',
    theory: [
      'Each track has a fader: a slider that sets how loud that part is. Slide it up and the part gets louder. Slide it down and it gets quieter.',
      'A tiny move is hard to hear. A few steps make a clear change. A big move changes the part a lot: it can almost vanish, or cover everything else.',
      'So move in small steps. Move a little, listen, and decide again. If you need a very big move, ask why: maybe the part is the wrong sound, or it gets in the way of another part.',
    ],
    examples: [
      { label: 'The pad: a tiny step up, then a clear step up', section: 'verse1', a: { label: 'A tiny step', mix: mix({ trims: { Pad: 1 } }) }, b: { label: 'A clear step', mix: mix({ trims: { Pad: 3 } }) } },
      { label: 'The pad: as the song has it, then a big step up', section: 'verse1', a: { label: 'As the song has it', mix: STANDARD }, b: { label: 'A big step', mix: mix({ trims: { Pad: 10 } }) } },
    ],
    practice: [
      {
        label: 'The fader',
        task: 'The pad has been pushed far too loud. Bring it down in small steps, listening each time, until it sits behind the voice again.',
        section: 'verse1',
        start: mix({ trims: { Pad: 10 } }),
        controls: [fader('Pad')],
        rules: [level('Pad', -4, 3, 'Now the pad is too quiet, and the verse sounds empty behind the voice. Bring it up a little.', 'The pad still covers the voice. Bring it down some more.')],
      },
    ],
  },
  {
    number: 4,
    title: 'What leads',
    teaches: 'The voice leads: everything else is there to carry it.',
    song: 'bright-pop',
    theory: [
      'In almost every song one part leads. Most of the time it is the voice. It is what people listen to and sing along with. Everything else is there to carry it.',
      'When you mix, first decide what leads. Then make sure you can understand every word. If the band covers the words, the song loses its story.',
      'The voice should be clear, but not so loud that the band seems far away behind it. It sits just in front of the band.',
    ],
    examples: [
      { label: 'The voice: buried, then on top', section: 'verse1', a: { label: 'Voice buried', mix: mix({ trims: { Vocal: -9 } }) }, b: { label: 'Voice on top', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'What leads',
        task: 'The voice is lost behind the band. Bring it up until you can follow every word.',
        section: 'verse1',
        start: mix({ trims: { Vocal: -10 } }),
        controls: [fader('Vocal')],
        rules: [level('Vocal', -3, 4, 'Some words are still hard to follow. Bring the voice up a little more.', 'Now the voice is so loud that the band seems far away. Bring it down a little.')],
      },
    ],
  },
  {
    number: 5,
    title: 'Drums and bass',
    teaches: 'The kick drum and the bass share the bottom of the song: balance them so you hear both.',
    song: 'rock',
    theory: [
      'The kick is the big low drum. It says where the ground is. The bass plays low notes too, and joins the beat to the chords. The two share the same low space in the song.',
      'When they fit, they sound like one big instrument, or they take turns and both stay clear. When the bass is too loud it covers the kick, and the beat goes soft and blurry. When the drums are too loud, the bass line gets lost.',
      'In this song the kick is part of the Drums track, so the Drums fader moves it. Mixers set the drums and the bass against each other before anything else. Solo them together: if that alone makes you want to move, the song has a good foundation.',
    ],
    examples: [
      {
        label: 'Drums and bass alone: the bass covers the kick, then both are clear',
        section: 'verse1',
        a: { label: 'Bass covers the kick', mix: mix({ trims: { Bass: 8 }, solo: ['Drums', 'Bass'] }) },
        b: { label: 'Both clear', mix: mix({ solo: ['Drums', 'Bass'] }) },
      },
      { label: 'The same change with the whole band', section: 'verse1', a: { label: 'Bass covers the kick', mix: mix({ trims: { Bass: 8 } }) }, b: { label: 'Both clear', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Drums and bass',
        task: 'The bass covers the kick, and the drums are too quiet. Solo the drums and the bass together and balance them, so you hear both the kick and the bass line. Then listen with the whole band.',
        section: 'verse1',
        start: mix({ trims: { Bass: 8, Drums: -6 } }),
        controls: [fader('Drums'), solo('Drums'), fader('Bass'), solo('Bass')],
        rules: [
          level('Bass', -3, 3, 'Now the bass line is getting lost. Bring the bass up a little.', 'The bass still covers the kick. Try it lower.'),
          level('Drums', -3, 3, 'The kick is still too soft. Bring the drums up.', 'The drums now cover the bass. Bring them down a little.'),
        ],
      },
    ],
  },
  {
    number: 6,
    title: 'The beat you feel',
    teaches: 'The drums carry the beat: loud enough to feel, not so loud that they flatten the band.',
    song: 'dance',
    theory: [
      'The drums hold a song together. The kick says where the ground is, the snare or clap answers it, and the hi-hats count the time in between.',
      'You should feel the beat in your body. If the drums are too quiet, the song floats and nobody wants to dance. If they are too loud, they flatten everything else, and the tune and the chords get small.',
      'In dance songs the beat matters most. In Casperaki’s dance styles the bridge is the drop: the big part where the beat and the bass take over. That is the part you mix here.',
    ],
    examples: [
      { label: 'The drop: drums too quiet, then right', section: 'bridge1', a: { label: 'Drums too quiet', mix: mix({ trims: { Drums: -10 } }) }, b: { label: 'Drums right', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'The beat you feel',
        task: 'In this drop the drums are far too quiet. Bring them up until you feel the beat, but stop before they flatten the rest of the band.',
        section: 'bridge1',
        start: mix({ trims: { Drums: -10 } }),
        controls: [fader('Drums')],
        rules: [level('Drums', -3, 4, 'You still can’t really feel the beat. Bring the drums up.', 'The drums now flatten the rest of the band. Bring them down a little.')],
      },
    ],
  },
  {
    number: 7,
    title: 'Turn down first',
    teaches: 'To make the voice clear, first turn down what covers it.',
    song: 'rock',
    theory: [
      'When the words are hard to understand, the first idea is to turn the voice up. But often something else is in the way: a guitar, a piano or a pad playing in the same middle range as the singer.',
      'Try turning down what covers the voice first. Only then raise the voice, if it still needs it. Turning everything up only makes the song louder and more crowded, and the voice is no clearer.',
      'This is a good habit for every mix: keep each part as quiet as it can be while it still does its job.',
    ],
    examples: [
      {
        label: 'Two ways to free the voice',
        section: 'chorus1',
        a: { label: 'Voice turned up over loud guitars', mix: mix({ trims: { Guitar: 7, 'Guitar 2': 7, Vocal: 6 } }) },
        b: { label: 'Guitars turned down', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Turn down first',
        task: 'Two loud guitars cover the singer in this chorus. Make the words clear again: turn down what is in the way before you touch the voice.',
        section: 'chorus1',
        start: mix({ trims: { Guitar: 7, 'Guitar 2': 7 } }),
        controls: [fader('Guitar'), fader('Guitar 2'), fader('Vocal')],
        rules: [
          level('Guitar', -4, 2, 'Guitar is now so quiet that the chorus loses its power. Bring it up a little.', 'Guitar still covers the voice. Try it lower.'),
          level('Guitar 2', -4, 2, 'Guitar 2 is now so quiet that the chorus loses its power. Bring it up a little.', 'Guitar 2 still covers the voice. Try it lower.'),
          level('Vocal', -2, 3, 'The voice is now too quiet. Bring it back up.', 'You turned the voice up. Bring it back down, and make room for it by lowering the guitars instead.'),
        ],
      },
    ],
  },
  {
    number: 8,
    title: 'Quiet listening',
    teaches: 'Listen quietly: what disappears is too quiet, what sticks out is too loud.',
    song: 'ballad',
    theory: [
      'Mixers often turn the volume right down to check a balance. When a mix is good, you can still hear the voice, the beat and the shape of the bass line, even very quietly.',
      'Whatever disappears when you listen quietly is too quiet. Whatever sticks out is too loud. It is a quick test that works on any song.',
      'The listening volume slider in this lesson only changes how loud you hear the song. It is not part of the mix: the parts stay balanced the same way.',
    ],
    examples: [
      { label: 'One part sticks out', section: 'chorus1', a: { label: 'Piano too loud', mix: mix({ trims: { Keys: 7 } }) }, b: { label: 'Balanced', mix: STANDARD } },
      { label: 'One part disappears', section: 'chorus1', a: { label: 'Bass too quiet', mix: mix({ trims: { Bass: -10 } }) }, b: { label: 'Balanced', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Quiet listening',
        task: 'Turn the listening volume right down. One part disappears and one part sticks out. Fix both with their faders, then listen at a normal volume again.',
        section: 'chorus1',
        start: mix({ trims: { Bass: -10, Keys: 7 } }),
        controls: [fader('Bass'), fader('Keys'), fader('Pad')],
        listeningVolume: true,
        rules: [
          level('Bass', -3, 4, 'The bass still disappears when you listen quietly. Bring it up.', 'Now the bass booms. Bring it down a little.'),
          level('Keys', -4, 3, 'Now the piano is too quiet. Bring it up a little.', 'The piano still sticks out. Try it lower.'),
          level('Pad', -3, 3, 'The pad has gone too quiet. Bring it back up.', 'The pad now sticks out. Bring it down.'),
        ],
      },
    ],
  },
  {
    number: 9,
    title: 'Verse against chorus',
    teaches: 'The chorus should feel bigger than the verse: keep the verse smaller and the chorus fuller.',
    song: 'rock',
    theory: [
      'A verse tells the story. A chorus is the big moment, with the title of the song. The chorus should feel bigger and louder than the verse.',
      'A chorus feels big because the verse was small. If the chorus does not lift, the verse is often too full. Taking something away from the verse can do more than adding to the chorus.',
      'Harmonies, the backing voices that sing with the lead, are strongest in the chorus. You notice them most when they stop.',
    ],
    examples: [
      { label: 'The verse: crowded, then smaller', section: 'verse1', a: { label: 'Crowded verse', mix: mix({ trims: { 'Guitar 2': 6, Pad: 6 } }) }, b: { label: 'Smaller verse', mix: STANDARD } },
      {
        label: 'The chorus: without its harmonies, then with them',
        section: 'chorus1',
        a: { label: 'Without harmonies', mix: mix({ muted: ['Backing vocals 1', 'Backing vocals 2'] }) },
        b: { label: 'With harmonies', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'Verse',
        task: 'This verse is too full, so the chorus will have nowhere to go. Make the verse smaller: bring down the parts that crowd it.',
        section: 'verse1',
        start: mix({ trims: { 'Guitar 2': 6, Pad: 6 } }),
        controls: [fader('Guitar 2'), fader('Pad')],
        rules: [
          level('Guitar 2', -6, 2, 'Guitar 2 is now so quiet that the verse sounds empty. Bring it up a little.', 'Guitar 2 still crowds the verse. Try it lower.'),
          level('Pad', -6, 2, 'The pad has almost gone. Bring it up a little.', 'The pad still fills up the verse. Try it lower.'),
        ],
      },
      {
        label: 'Chorus',
        task: 'This chorus feels small. Bring back the backing voices, and let the piano fill it out.',
        section: 'chorus1',
        start: mix({ trims: { Keys: -8 }, muted: ['Backing vocals 1', 'Backing vocals 2'] }),
        controls: [mute('Backing vocals 1'), mute('Backing vocals 2'), fader('Keys')],
        rules: [
          playing('Backing vocals 1', 'Backing vocals 1 is still switched off. Unmute it so the chorus gets its harmonies.'),
          playing('Backing vocals 2', 'Backing vocals 2 is still switched off. Unmute it so the chorus gets its harmonies.'),
          level('Keys', -3, 3, 'The piano is still too quiet to fill out the chorus. Bring it up.', 'The piano now covers the voice. Bring it down a little.'),
        ],
      },
    ],
  },
  {
    number: 10,
    title: 'Too much of one thing',
    teaches: 'When one part is far too loud it hides the rest: find it and bring it back.',
    song: 'bright-pop',
    theory: [
      'Sometimes one part is so loud that the rest of the band disappears behind it. At first you may not notice which part it is: the whole song just sounds harsh or crowded.',
      'Use Solo and Mute to find it. Mute a part: if the song suddenly opens up and you can hear the others again, you have found it.',
      'Then bring it down in small steps, until you can hear every part again and the voice is clear. Muting it is not the answer: the part still has a job to do.',
    ],
    examples: [
      { label: 'One part hides the rest', section: 'chorus1', a: { label: 'Strings too loud', mix: mix({ trims: { PopStrings: 9 } }) }, b: { label: 'Balanced', mix: STANDARD } },
    ],
    practice: [
      {
        label: 'Too much of one thing',
        task: 'One part in this chorus is much too loud and hides the rest. Find it, then bring it down until you can hear the whole band again.',
        section: 'chorus1',
        start: mix({ trims: { Synths: 9 } }),
        controls: [fader('Guitar'), mute('Guitar'), solo('Guitar'), fader('Synths'), mute('Synths'), solo('Synths'), fader('PopStrings'), mute('PopStrings'), solo('PopStrings')],
        rules: [
          playing('Guitar', 'The guitar is muted. Unmute it: every part has a job to do.'),
          playing('Synths', 'The synths are muted. Unmute them, and turn them down instead.'),
          playing('PopStrings', 'The strings (PopStrings) are muted. Unmute them: every part has a job to do.'),
          level('Synths', -4, 3, 'Now the synths have almost gone. Bring them up a little.', 'The synths still hide the rest of the band. Try them lower.'),
          level('Guitar', -3, 3, 'The guitar has gone too quiet. Bring it back up.', 'The guitar now sticks out. Bring it down a little.'),
          level('PopStrings', -3, 3, 'The strings have gone too quiet. Bring them back up.', 'The strings now stick out. Bring them down a little.'),
        ],
      },
    ],
  },
  {
    number: 11,
    title: 'A balance from flat',
    teaches: 'Build a balance from nothing: drums and bass first, then the voice, then the rest.',
    song: 'dance',
    theory: [
      'Mixers often build a balance from the bottom up. They start with every fader down, then bring the parts in one by one, in a set order.',
      'First the drums and the bass, set against each other. Then the voice, on top of them. Then everything else, each part as quiet as it can be while it still does its job.',
      'Move in small steps, and listen after each one. Keep asking: what leads, what supports it, and what just keeps time?',
    ],
    examples: [
      { label: 'Start at the bottom: drums and bass alone, then the whole band', section: 'preChorus1', a: { label: 'Drums and bass alone', mix: mix({ solo: ['Drums', 'Bass'] }) }, b: { label: 'Whole band', mix: STANDARD } },
      {
        label: 'Every part pulled down, then a finished balance',
        section: 'preChorus1',
        a: { label: 'Every part pulled down', mix: mix({ trims: { Drums: -20, Bass: -20, Vocal: -20, Keys: -20, Pad: -20 } }) },
        b: { label: 'A finished balance', mix: STANDARD },
      },
    ],
    practice: [
      {
        label: 'A balance from flat',
        task: 'Every fader in this pre-chorus has been pulled right down. Build the balance yourself: bring up the drums and the bass first, then the voice, then the piano (Keys) and the pad.',
        section: 'preChorus1',
        start: mix({ trims: { Drums: -20, Bass: -20, Vocal: -20, Keys: -20, Pad: -20 } }),
        controls: [fader('Drums'), fader('Bass'), fader('Vocal'), fader('Keys'), fader('Pad')],
        rules: [
          level('Drums', -4, 4, 'The drums are still too quiet to carry the song. Bring them up.', 'The drums are now too loud for the rest of the band. Bring them down a little.'),
          level('Bass', -4, 4, 'The bass is still too quiet next to the kick. Bring it up.', 'The bass now covers the kick. Bring it down a little.'),
          level('Vocal', -3, 4, 'The voice is still too quiet to lead. Bring it up.', 'The voice is now so loud that the band seems far away. Bring it down a little.'),
          level('Keys', -5, 3, 'The piano (Keys) is still too quiet to be heard. Bring it up.', 'The piano (Keys) now gets in the way of the voice. Bring it down a little.'),
          level('Pad', -5, 3, 'The pad is still too quiet to fill the space. Bring it up.', 'The pad now covers the voice. Bring it down a little.'),
        ],
      },
    ],
  },
  {
    number: 12,
    title: 'Your balance',
    teaches: 'Balance a whole chorus yourself, with every fader.',
    song: 'ballad',
    theory: [
      'Now it is your turn to balance a whole chorus. Every part has its fader, and the mix starts in a mess.',
      'Work in the order you have learned. Decide what leads. Set the drums and the bass against each other. Bring the voice on top. Then give the other parts their place, each as quiet as it can be while it still does its job. Harmonies sit below the lead voice.',
      'Check your work by listening quietly: what disappears, and what sticks out? There is no one correct place for a fader. A good balance is one where every part can be heard doing its job.',
    ],
    examples: [{ label: 'This chorus: in a mess, then balanced', section: 'chorus3', a: { label: 'In a mess', mix: BALLAD_CHORUS3_MESS }, b: { label: 'Balanced', mix: STANDARD } }],
    practice: [
      {
        label: 'Your balance',
        task: 'This chorus starts in a mess. Balance every part yourself, in the order you have learned.',
        section: 'chorus3',
        start: BALLAD_CHORUS3_MESS,
        controls: [fader('Drums'), fader('Bass'), fader('Vocal'), fader('Keys'), fader('Guitar'), fader('Pad'), fader('Backing vocals 1'), fader('Backing vocals 2')],
        rules: [
          level('Drums', -4, 4, 'The drums are still too quiet to carry the song. Bring them up.', 'The drums are now too loud for this gentle song. Bring them down a little.'),
          level('Bass', -4, 4, 'The bass is getting lost. Bring it up.', 'The bass still booms over the kick. Try it lower.'),
          level('Vocal', -3, 4, 'Some words are still hard to follow. Bring the voice up.', 'The voice is now so loud that the band seems far away. Bring it down a little.'),
          level('Keys', -4, 3, 'The piano (Keys) is too quiet to be heard. Bring it up.', 'The piano (Keys) still gets in the way of the voice. Try it lower.'),
          level('Guitar', -4, 4, 'The guitar is too quiet to be heard. Bring it up.', 'The guitar now sticks out. Bring it down a little.'),
          level('Pad', -6, 3, 'The pad has almost gone and the chorus sounds empty. Bring it up a little.', 'The pad still covers the voice. Try it lower.'),
          level('Backing vocals 1', -6, 3, 'Backing vocals 1 has almost gone. Bring it up a little: you should miss it when it stops.', 'Backing vocals 1 is louder than it should be: harmonies sit below the lead voice. Bring it down.'),
          level('Backing vocals 2', -6, 3, 'Backing vocals 2 has almost gone. Bring it up a little: you should miss it when it stops.', 'Backing vocals 2 is louder than it should be: harmonies sit below the lead voice. Bring it down.'),
        ],
      },
    ],
  },
];
