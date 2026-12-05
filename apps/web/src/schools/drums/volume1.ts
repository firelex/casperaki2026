import type { SchoolVolume } from '../school'
import { hitsOf, type BarText, type DrumExercise } from './exercise'

// Volume 1 of the drum school: "First Beats". Written by hand. Each bar is eight eighth notes a drum, written as the
// limb that plays: R and L are the hands, F is the right foot (see hitsOf).

const four = (bar: BarText): BarText[] => [bar, bar, bar, bar]

// The beats the later exercises are built from.
const ROCK: BarText = { hat: 'RR RR RR RR', snare: '.. L. .. L.', kick: 'F. .. F. ..' }
const BOOM_BOOM: BarText = { hat: 'RR RR RR RR', snare: '.. L. .. L.', kick: 'F. .. FF ..' }
const RIDE: BarText = { ride: 'RR RR RR RR', snare: '.. L. .. L.', kick: 'F. .. FF ..' }
/** A beat that opens with the crash. */
const CRASH_ROCK: BarText = { crash: 'R. .. .. ..', hat: '.R RR RR RR', snare: '.. L. .. L.', kick: 'F. .. F. ..' }
const CRASH_RIDE: BarText = { crash: 'R. .. .. ..', ride: '.R RR RR RR', snare: '.. L. .. L.', kick: 'F. .. FF ..' }
/** Round the kit in eighth notes, two on each drum. */
const FILL: BarText = { snare: 'RL .. .. ..', highTom: '.. RL .. ..', middleTom: '.. .. RL ..', lowTom: '.. .. .. RL' }
/** Half a bar of the beat, then down the toms. */
const SHORT_FILL: BarText = { hat: 'RR RR .. ..', snare: '.. L. RL ..', kick: 'F. .. .. ..', lowTom: '.. .. .. RL' }
const LAST_HIT: BarText = { crash: 'R. .. .. ..', kick: 'F. .. .. ..' }

interface Written extends Omit<DrumExercise, 'number' | 'meter' | 'bars' | 'hits' | 'words'> {
  readonly music: readonly BarText[]
  /** The rhyme: syllables between spaces. */
  readonly rhyme?: string
}

const WRITTEN: readonly Written[] = [
  {
    title: 'Knock, Knock',
    teaches: 'Your right hand knocks on the snare drum: four steady beats in every bar. Let the stick bounce back up.',
    bpm: 76,
    music: four({ snare: 'R. R. R. R.' }),
    rhyme: "Knock, knock, who's there? One big brown bear. Knock, knock, come in, show your big grin!",
  },
  {
    title: 'Stuck Boot',
    teaches: 'Now the left hand. It should sound just like the right.',
    bpm: 76,
    music: four({ snare: 'L. L. L. L.' }),
    rhyme: 'Left boot, left boot, stuck in the mud. Pull, pull, pull, pull, out with a thud!',
  },
  {
    title: 'Marching Ducks',
    teaches: 'The hands take turns: right, left, right, left, like feet marching.',
    bpm: 80,
    music: four({ snare: 'R. L. R. L.' }),
    rhyme: "Right, left, right, left, big drum, small drum. Who's that march- ing? Here the ducks come!",
  },
  {
    title: 'The Hiccups',
    teaches: 'A rest is a quiet beat: play three, then count "four" in silence.',
    bpm: 80,
    music: four({ snare: 'R. L. R. ..' }),
    rhyme: 'Hic- cup, hic! Drink it quick! Hold your nose, there it goes!',
  },
  {
    title: 'Popcorn',
    teaches: 'Eighth notes are twice as fast: two of them fit in one beat.',
    bpm: 72,
    music: four({ snare: 'R. L. RL R.' }),
    rhyme: 'Pop, pop, pop- ping corn in the hot- test pan. Pop, pop, up it goes, catch it if you can!',
  },
  {
    title: 'The Elephant',
    teaches: 'Your right foot plays the kick drum, the biggest drum of all. Keep your heel down and press.',
    bpm: 76,
    music: four({ kick: 'F. F. F. ..' }),
    rhyme: 'Boom, boom, boom, shake the room! El- e- phant with a broom!',
  },
  {
    title: 'Bumping Rabbits',
    teaches: 'Foot and hand take turns: the kick, then the snare with your left hand.',
    bpm: 80,
    music: four({ kick: 'F. .. F. ..', snare: '.. L. .. L.' }),
    rhyme: "Thump, tap, thump, tap, who's that bump- ing? Rab- bits on my bed are jump- ing!",
  },
  {
    title: 'Tick Tock',
    teaches: 'The hi-hat is the pair of cymbals on your left. Your right hand crosses over and ticks on it.',
    bpm: 76,
    music: four({ hat: 'R. R. RR R.' }),
    rhyme: "Tick, tock, tick- a tock, mouse is on the clock. Tick, tock, hear it chime, mouse, it's sup- per time!",
  },
  {
    title: 'Two at Once',
    teaches: 'Hand and foot land together: the hi-hat on every beat, the kick with it on 1 and 3.',
    bpm: 70,
    music: four({ hat: 'R. R. R. R.', kick: 'F. .. F. ..' }),
  },
  {
    title: 'Hat and Snare',
    teaches: 'Both hands now: the hi-hat on every beat, the snare with it on 2 and 4.',
    bpm: 70,
    music: four({ hat: 'R. R. R. R.', snare: '.. L. .. L.' }),
  },
  {
    title: 'Your First Beat',
    teaches: 'Put them together: the kick on 1 and 3, the snare on 2 and 4, the hi-hat all the way. This is a drumbeat!',
    bpm: 72,
    music: four({ hat: 'R. R. R. R.', snare: '.. L. .. L.', kick: 'F. .. F. ..' }),
  },
  {
    title: 'Busy Hat',
    teaches: 'The hi-hat plays eighth notes, "1 and 2 and"; the foot stays calm on 1 and 3.',
    bpm: 66,
    music: four({ hat: 'RR RR RR RR', kick: 'F. .. F. ..' }),
  },
  {
    title: 'The Rock Beat',
    teaches: 'The most famous beat there is: you can play it to hundreds of songs.',
    bpm: 72,
    music: four(ROCK),
  },
  {
    title: 'Boom-Boom',
    teaches: 'The kick plays twice in a row: on 3 and on the "and" right after it.',
    bpm: 72,
    music: four(BOOM_BOOM),
  },
  {
    title: 'Crash!',
    teaches: 'The crash cymbal says "here we go!". Hit it together with the kick on the first beat, then go back to the hi-hat.',
    bpm: 74,
    music: [CRASH_ROCK, ROCK, CRASH_ROCK, ROCK],
  },
  {
    title: 'Round the Kit',
    teaches: 'Meet the toms: high, middle and low. Walk round the kit, right, left, right, left.',
    bpm: 76,
    music: [
      { snare: 'R. L. R. L.' },
      { highTom: 'R. L. R. L.' },
      { middleTom: 'R. L. R. L.' },
      { lowTom: 'R. L. R. L.' },
    ],
  },
  {
    title: 'The First Fill',
    teaches: 'A fill tells everyone that something new is coming: two on each drum, then crash!',
    bpm: 70,
    music: [ROCK, ROCK, ROCK, FILL, CRASH_ROCK, ROCK, ROCK, FILL],
  },
  {
    title: 'Ride Along',
    teaches: 'The ride is the big cymbal on your right. It plays what the hi-hat played, and the music opens up.',
    bpm: 76,
    music: four(RIDE),
  },
  {
    title: 'Verse and Chorus',
    teaches: 'The hi-hat for the verse, a short fill, then the crash and the ride for the chorus.',
    bpm: 76,
    music: [ROCK, ROCK, ROCK, SHORT_FILL, CRASH_RIDE, RIDE, RIDE, RIDE],
  },
  {
    title: 'The Big Show',
    teaches: 'A whole song: verse, fill, chorus, fill, and one last crash. Let it ring, and take a bow.',
    bpm: 80,
    music: [ROCK, ROCK, BOOM_BOOM, SHORT_FILL, CRASH_ROCK, BOOM_BOOM, BOOM_BOOM, FILL, CRASH_RIDE, RIDE, FILL, LAST_HIT],
  },
]

export const VOLUME_1: SchoolVolume<DrumExercise> = {
  number: 1,
  title: 'First Beats',
  topic: 'Both hands, the foot, and your first real drumbeats, up to a whole song with fills.',
  exercises: WRITTEN.map(({ music, rhyme, ...e }, i) => ({
    ...e,
    number: i + 1,
    meter: 4,
    bars: music.length,
    hits: hitsOf(music),
    ...(rhyme ? { words: rhyme.split(' ') } : {}),
  })),
}
