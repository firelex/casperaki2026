import type { Allowed, Exercise, Hand, SchoolNote, Volume } from './exercise'

// Volume 1 of the piano school: "Middle C and its neighbours". Written by hand, note by note.
//
// Position: both thumbs share middle C. Right hand C D E F G = fingers 1-5; left hand C B A G F = fingers 1-5.
// Syllables: a syllable that ends in "-" carries on into the next note's syllable ("Mid-" "dle").

// Right hand keys.
const C = 60
const D = 62
const E = 64
const F = 65
const G = 67
// Left hand keys below middle C (middle C is C for both hands).
const B3 = 59
const A3 = 57
const G3 = 55
const F3 = 53

type Finger = SchoolNote['finger']
type Dyn = NonNullable<SchoolNote['dynamic']>
/** One played note: pitch, finger, length in beats, syllable, and an optional dynamic. */
type Played = readonly [pitch: number, finger: Finger, length: number, syllable: string, dynamic?: Dyn]
/** A rest of the given length in beats. */
type Rest = readonly ['rest', number]

/** Lays one hand's phrase out from `start`, each item following the one before. */
function phrase(hand: Hand, start: number, items: readonly (Played | Rest)[]): SchoolNote[] {
  const out: SchoolNote[] = []
  let at = start
  for (const item of items) {
    if (item[0] === 'rest') {
      at += item[1]
      continue
    }
    const [pitch, finger, length, syllable, dynamic] = item
    out.push({ hand, pitch, start: at, length, finger, syllable, ...(dynamic ? { dynamic } : {}) })
    at += length
  }
  return out
}
const R = (start: number, items: readonly (Played | Rest)[]) => phrase('right', start, items)
const L = (start: number, items: readonly (Played | Rest)[]) => phrase('left', start, items)

// What is allowed "so far", step by step. Each step changes one thing.
const SO_FAR_1: Allowed = { right: [C], left: [], lengths: [1], rests: false, meters: [4], dynamics: false, leaps: false }
const SO_FAR_2: Allowed = { ...SO_FAR_1, left: [C] }
const SO_FAR_3: Allowed = { ...SO_FAR_2, right: [C, D] }
const SO_FAR_4: Allowed = { ...SO_FAR_3, left: [C, B3] }
const SO_FAR_5: Allowed = { ...SO_FAR_4, right: [C, D, E] }
const SO_FAR_6: Allowed = { ...SO_FAR_5, left: [C, B3, A3] }
const SO_FAR_7: Allowed = { ...SO_FAR_6, lengths: [1, 2] }
const SO_FAR_9: Allowed = { ...SO_FAR_7, right: [C, D, E, F] }
const SO_FAR_10: Allowed = { ...SO_FAR_9, left: [C, B3, A3, G3] }
const SO_FAR_11: Allowed = { ...SO_FAR_10, lengths: [1, 2, 4] }
const SO_FAR_12: Allowed = { ...SO_FAR_11, right: [C, D, E, F, G], left: [C, B3, A3, G3, F3] }
const SO_FAR_13: Allowed = { ...SO_FAR_12, rests: true }
const SO_FAR_14: Allowed = { ...SO_FAR_13, leaps: true }
const SO_FAR_15: Allowed = { ...SO_FAR_14, lengths: [1, 2, 3, 4] }
const SO_FAR_16: Allowed = { ...SO_FAR_15, meters: [4, 3] }
const SO_FAR_17: Allowed = { ...SO_FAR_16, dynamics: true }

const EXERCISES: Exercise[] = [
  {
    number: 1,
    title: 'Knock, Knock',
    teaches: 'Put your right thumb on middle C and play four steady beats in every bar.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_1,
    newThing: 'start',
    notes: R(0, [
      [C, 1, 1, 'Knock,'], [C, 1, 1, 'knock,'], [C, 1, 1, 'knock,'], [C, 1, 1, 'knock,'],
      [C, 1, 1, 'who'], [C, 1, 1, 'is'], [C, 1, 1, 'there?'], [C, 1, 1, "It's"],
      [C, 1, 1, 'me,'], [C, 1, 1, "I'm"], [C, 1, 1, 'Mid-'], [C, 1, 1, 'dle'],
      [C, 1, 1, 'C,'], [C, 1, 1, 'hoo-'], [C, 1, 1, 'ray,'], [C, 1, 1, 'yay!'],
    ]),
  },
  {
    number: 2,
    title: "Left Thumb's Turn",
    teaches: 'Now your left thumb has a turn on middle C.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_2,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Left'], [C, 1, 1, 'thumb,'], [C, 1, 1, 'left'], [C, 1, 1, 'thumb,'],
      [C, 1, 1, 'dum,'], [C, 1, 1, 'dum,'], [C, 1, 1, 'dum,'], [C, 1, 1, 'dum,'],
      [C, 1, 1, 'Mid-'], [C, 1, 1, 'dle'], [C, 1, 1, 'C'], [C, 1, 1, 'is'],
      [C, 1, 1, 'where'], [C, 1, 1, 'I'], [C, 1, 1, 'come'], [C, 1, 1, 'from.'],
    ]),
  },
  {
    number: 3,
    title: 'Tick-Tock',
    teaches: 'Finger 2 of your right hand plays D, the key just above C.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_3,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'Tick,'], [D, 2, 1, 'tock,'], [C, 1, 1, 'tick,'], [D, 2, 1, 'tock,'],
      [C, 1, 1, 'hear'], [C, 1, 1, 'the'], [D, 2, 1, 'clock'], [D, 2, 1, 'talk:'],
      [D, 2, 1, 'tock,'], [C, 1, 1, 'tick,'], [D, 2, 1, 'tock,'], [C, 1, 1, 'tick,'],
      [D, 2, 1, 'sil-'], [D, 2, 1, 'ly'], [C, 1, 1, 'old'], [C, 1, 1, 'clock!'],
    ]),
  },
  {
    number: 4,
    title: 'Buzzy Bee',
    teaches: 'Finger 2 of your left hand plays B, the key just below C.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_4,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Buz-'], [B3, 2, 1, 'zy,'], [C, 1, 1, 'buz-'], [B3, 2, 1, 'zy'],
      [C, 1, 1, 'lit-'], [C, 1, 1, 'tle'], [B3, 2, 1, 'bum-'], [B3, 2, 1, 'ble'],
      [B3, 2, 1, 'bee,'], [C, 1, 1, 'fly'], [B3, 2, 1, 'home'], [C, 1, 1, 'for'],
      [B3, 2, 1, 'sup-'], [B3, 2, 1, 'per,'], [C, 1, 1, 'yum,'], [C, 1, 1, 'yum!'],
    ]),
  },
  {
    number: 5,
    title: 'Froggy',
    teaches: 'Finger 3 of your right hand plays E: now you can climb three steps.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_5,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'Frog-'], [D, 2, 1, 'gy,'], [E, 3, 1, 'frog-'], [D, 2, 1, 'gy,'],
      [C, 1, 1, 'jump'], [D, 2, 1, 'up'], [E, 3, 1, 'high-'], [E, 3, 1, 'er,'],
      [E, 3, 1, 'down,'], [D, 2, 1, 'down,'], [C, 1, 1, 'down,'], [D, 2, 1, 'and'],
      [E, 3, 1, 'splash'], [D, 2, 1, 'in'], [C, 1, 1, 'the'], [C, 1, 1, 'pond!'],
    ]),
  },
  {
    number: 6,
    title: 'Grumpy Bear',
    teaches: 'Finger 3 of your left hand plays A: three steps down.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_6,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Grum-'], [B3, 2, 1, 'py'], [A3, 3, 1, 'bear'], [B3, 2, 1, 'walks'],
      [C, 1, 1, 'slow-'], [B3, 2, 1, 'ly'], [A3, 3, 1, 'down-'], [A3, 3, 1, 'hill,'],
      [A3, 3, 1, 'climbs'], [B3, 2, 1, 'back'], [C, 1, 1, 'up'], [B3, 2, 1, 'to'],
      [A3, 3, 1, 'find'], [B3, 2, 1, 'his'], [C, 1, 1, 'hon-'], [C, 1, 1, 'ey!'],
    ]),
  },
  {
    number: 7,
    title: 'Sun and Moon',
    teaches: 'A half note is long: play it and hold it for two beats.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_7,
    newThing: 'lengths',
    notes: [
      ...R(0, [
        [C, 1, 1, 'Sun'], [D, 2, 1, 'is'], [E, 3, 2, 'up,'],
        [E, 3, 1, 'time'], [D, 2, 1, 'to'], [C, 1, 2, 'play,'],
        [C, 1, 1, 'Run'], [D, 2, 1, 'and'], [E, 3, 1, 'jump'], [D, 2, 1, 'and'],
        [D, 2, 1, 'skip'], [D, 2, 1, 'all'], [C, 1, 2, 'day!'],
      ]),
      ...L(16, [
        [C, 1, 1, 'Moon'], [B3, 2, 1, 'is'], [A3, 3, 2, 'up,'],
        [A3, 3, 1, 'time'], [B3, 2, 1, 'for'], [C, 1, 2, 'bed,'],
        [C, 1, 1, 'close'], [B3, 2, 1, 'your'], [A3, 3, 1, 'eyes'], [B3, 2, 1, 'now,'],
        [B3, 2, 1, 'slee-'], [B3, 2, 1, 'py-'], [C, 1, 2, 'head.'],
      ]),
    ],
  },
  {
    number: 8,
    title: 'Who Are You?',
    teaches: 'Your right hand asks a question and your left hand answers, one bar each.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_7,
    newThing: 'review',
    notes: [
      ...R(0, [[C, 1, 1, 'Who'], [D, 2, 1, 'are'], [E, 3, 2, 'you?']]),
      ...L(4, [[C, 1, 1, "I'm"], [B3, 2, 1, 'a'], [A3, 3, 2, 'bear.']]),
      ...R(8, [[E, 3, 1, "What's"], [D, 2, 1, 'for'], [E, 3, 2, 'lunch?']]),
      ...L(12, [[A3, 3, 1, 'Hon-'], [B3, 2, 1, 'ey'], [C, 1, 2, 'cake.']]),
      ...R(16, [[E, 3, 1, 'Can'], [D, 2, 1, 'I'], [C, 1, 1, 'have'], [D, 2, 1, 'some?']]),
      ...L(20, [[C, 1, 1, 'No,'], [B3, 2, 1, "it's"], [A3, 3, 2, 'mine!']]),
      ...R(24, [[D, 2, 1, 'Pret-'], [E, 3, 1, 'ty'], [E, 3, 2, 'please?']]),
      ...L(28, [[A3, 3, 1, 'Yes,'], [B3, 2, 1, "let's"], [C, 1, 2, 'share!']]),
    ],
  },
  {
    number: 9,
    title: 'The Slide',
    teaches: 'Finger 4 of your right hand plays F: up the ladder and down the slide.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_9,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'Up'], [D, 2, 1, 'the'], [E, 3, 1, 'lad-'], [F, 4, 1, 'der,'],
      [F, 4, 1, 'down'], [E, 3, 1, 'the'], [D, 2, 2, 'slide,'],
      [C, 1, 1, 'up'], [D, 2, 1, 'the'], [E, 3, 1, 'lad-'], [F, 4, 1, 'der,'],
      [E, 3, 1, 'down'], [D, 2, 1, 'we'], [C, 1, 2, 'ride.'],
      [D, 2, 1, 'Look'], [E, 3, 1, 'at'], [F, 4, 2, 'me,'],
      [F, 4, 1, 'way'], [E, 3, 1, 'up'], [F, 4, 2, 'high!'],
      [F, 4, 1, 'Then'], [E, 3, 1, 'I'], [D, 2, 1, 'slide'], [C, 1, 1, 'down'],
      [D, 2, 1, 'to'], [D, 2, 1, 'the'], [C, 1, 2, 'ground.'],
    ]),
  },
  {
    number: 10,
    title: 'The Little Train',
    teaches: 'Finger 4 of your left hand plays G: the train goes down into the tunnel.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_10,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Down'], [B3, 2, 1, 'the'], [A3, 3, 1, 'tun-'], [G3, 4, 1, 'nel'],
      [G3, 4, 1, 'goes'], [A3, 3, 1, 'the'], [B3, 2, 2, 'train,'],
      [C, 1, 1, 'choo,'], [B3, 2, 1, 'choo,'], [A3, 3, 1, 'choo,'], [G3, 4, 1, 'choo,'],
      [A3, 3, 1, 'out'], [B3, 2, 1, 'we'], [C, 1, 2, 'come!'],
      [C, 1, 2, 'Toot!'], [C, 1, 2, 'Toot!'],
      [B3, 2, 1, 'Down'], [A3, 3, 1, 'the'], [G3, 4, 2, 'hill,'],
      [A3, 3, 1, 'up'], [B3, 2, 1, 'a-'], [C, 1, 1, 'gain'], [B3, 2, 1, 'and'],
      [B3, 2, 1, 'home'], [B3, 2, 1, 'to'], [C, 1, 2, 'town.'],
    ]),
  },
  {
    number: 11,
    title: 'Tweet and Moo',
    teaches: 'A whole note is the longest: play it and hold it for four beats.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_11,
    newThing: 'lengths',
    notes: [
      ...R(0, [[C, 1, 1, 'Lit-'], [D, 2, 1, 'tle'], [E, 3, 1, 'bird'], [F, 4, 1, 'says'], [E, 3, 4, 'tweet.']]),
      ...L(8, [[C, 1, 1, 'Big'], [B3, 2, 1, 'brown'], [A3, 3, 1, 'cow'], [G3, 4, 1, 'says'], [G3, 4, 4, 'moo.']]),
      ...R(16, [[E, 3, 1, 'Bird-'], [F, 4, 1, 'ie,'], [E, 3, 1, 'time'], [D, 2, 1, 'for'], [C, 1, 4, 'bed.']]),
      ...L(24, [[G3, 4, 1, 'Moo-'], [A3, 3, 1, 'cow,'], [B3, 2, 1, 'time'], [B3, 2, 1, 'for'], [C, 1, 4, 'bed.']]),
    ],
  },
  {
    number: 12,
    title: 'Count to Five',
    teaches: 'Your little fingers join in: the right one plays G and the left one plays F.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_12,
    newThing: 'notes',
    notes: [
      ...R(0, [[C, 1, 1, 'One,'], [D, 2, 1, 'two,'], [E, 3, 1, 'three,'], [F, 4, 1, 'four,'], [G, 5, 4, 'five!']]),
      ...L(8, [[C, 1, 1, 'One,'], [B3, 2, 1, 'two,'], [A3, 3, 1, 'three,'], [G3, 4, 1, 'four,'], [F3, 5, 4, 'five!']]),
      ...R(16, [[G, 5, 1, 'Pin-'], [F, 4, 1, 'ky'], [E, 3, 1, 'waves'], [D, 2, 1, 'hel-'], [C, 1, 4, 'lo!']]),
      ...L(24, [[F3, 5, 1, 'Pin-'], [G3, 4, 1, 'ky'], [A3, 3, 1, 'waves'], [B3, 2, 1, 'good-'], [C, 1, 4, 'bye!']]),
    ],
  },
  {
    number: 13,
    title: 'Hide and Seek',
    teaches: 'A rest is a quiet beat: lift your hand and count it in silence.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_13,
    newThing: 'rests',
    notes: [
      ...R(0, [
        [C, 1, 1, 'Hide'], [D, 2, 1, 'and'], [E, 3, 1, 'seek,'], ['rest', 1],
        [F, 4, 1, "where's"], [E, 3, 1, 'the'], [D, 2, 1, 'cat?'], ['rest', 1],
        [E, 3, 1, 'In'], [F, 4, 1, 'the'], [G, 5, 1, 'shed?'], ['rest', 1],
        [F, 4, 2, 'Kit-'], [E, 3, 1, 'ty?'], ['rest', 1],
      ]),
      ...L(16, [
        [C, 1, 1, 'Look'], [B3, 2, 1, 'down'], [A3, 3, 1, 'low,'], ['rest', 1],
        [G3, 4, 1, 'look'], [A3, 3, 1, 'up'], [B3, 2, 1, 'high,'], ['rest', 1],
        [B3, 2, 1, 'Peek!'], ['rest', 1], [C, 1, 1, 'Boo!'], ['rest', 1],
        [B3, 2, 1, 'There'], [B3, 2, 1, 'you'], [C, 1, 2, 'are!'],
      ]),
    ],
  },
  {
    number: 14,
    title: 'Kangaroo Hops',
    teaches: 'Now you may hop over a key, like C to E, as well as step.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_14,
    newThing: 'leaps',
    notes: [
      ...R(0, [
        [C, 1, 1, 'Kan-'], [E, 3, 1, 'ga-'], [D, 2, 1, 'roo,'], [F, 4, 1, 'hop'],
        [E, 3, 1, 'o-'], [G, 5, 1, 'ver'], [E, 3, 2, 'logs,'],
        [F, 4, 1, 'kan-'], [D, 2, 1, 'ga-'], [E, 3, 1, 'roo,'], [C, 1, 1, 'hop'],
        [D, 2, 1, 'back'], [E, 3, 1, 'to'], [C, 1, 2, 'Mum.'],
      ]),
      ...L(16, [
        [C, 1, 1, 'Mum-'], [A3, 3, 1, 'my'], [B3, 2, 1, 'hops'], [G3, 4, 1, 'too,'],
        [A3, 3, 1, 'big,'], [F3, 5, 1, 'slow'], [A3, 3, 2, 'hops,'],
        [G3, 4, 1, 'then'], [B3, 2, 1, 'they'], [A3, 3, 1, 'both'], [C, 1, 1, 'go'],
        [B3, 2, 1, 'home'], [A3, 3, 1, 'to'], [C, 1, 2, 'bed.'],
      ]),
    ],
  },
  {
    number: 15,
    title: 'Morning Bells',
    teaches: 'A dotted half note lasts three beats: play, two, three.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_15,
    newThing: 'lengths',
    notes: [
      ...R(0, [[G, 5, 3, 'Ding!'], [E, 3, 1, 'The'], [F, 4, 1, 'lit-'], [E, 3, 1, 'tle'], [D, 2, 2, 'bell.']]),
      ...L(8, [[F3, 5, 3, 'Dong!'], [A3, 3, 1, 'The'], [G3, 4, 1, 'big'], [A3, 3, 1, 'old'], [B3, 2, 2, 'bell.']]),
      ...R(16, [[E, 3, 3, 'Wake'], [E, 3, 1, 'up!']]),
      ...L(20, [[C, 1, 3, 'Wake'], [C, 1, 1, 'up!']]),
      ...R(24, [[E, 3, 1, 'Ev-'], [D, 2, 1, 'ery-'], [C, 1, 1, 'bo-'], [D, 2, 1, 'dy']]),
      ...L(28, [[A3, 3, 1, 'out'], [B3, 2, 1, 'of'], [C, 1, 2, 'bed!']]),
    ],
  },
  {
    number: 16,
    title: 'My Swing',
    teaches: 'Three beats in every bar now: ONE two three, like a swing.',
    meter: 3,
    bpm: 80,
    bars: 8,
    allowed: SO_FAR_16,
    newThing: 'meter',
    notes: [
      ...R(0, [[C, 1, 1, 'Swing-'], [D, 2, 1, 'ing'], [E, 3, 1, 'up'], [G, 5, 3, 'high,']]),
      ...L(6, [[C, 1, 1, 'swing-'], [B3, 2, 1, 'ing'], [A3, 3, 1, 'down'], [F3, 5, 3, 'low,']]),
      ...R(12, [
        [E, 3, 1, 'up'], [F, 4, 1, 'to'], [G, 5, 1, 'the'], [G, 5, 3, 'sky,'],
        [F, 4, 1, 'back'], [E, 3, 1, 'to'], [D, 2, 1, 'the'], [C, 1, 3, 'ground.'],
      ]),
    ],
  },
  {
    number: 17,
    title: 'Echo in the Cave',
    teaches: 'f means loud and p means soft: call into the cave loudly, then the echo answers softly.',
    meter: 3,
    bpm: 80,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'dynamics',
    notes: [
      ...R(0, [[E, 3, 2, "Who's", 'f'], [F, 4, 1, 'in'], [G, 5, 3, 'there?']]),
      ...R(6, [[E, 3, 2, "who's", 'p'], [F, 4, 1, 'in'], [G, 5, 3, 'there?']]),
      ...L(12, [[C, 1, 1, 'Is', 'f'], [B3, 2, 1, 'it'], [A3, 3, 1, 'a'], [G3, 4, 3, 'bear?']]),
      ...R(18, [[E, 3, 1, 'No,', 'p'], [E, 3, 1, "it's"], [D, 2, 1, 'just'], [C, 1, 3, 'me!']]),
    ],
  },
  {
    number: 18,
    title: 'Ice Cream',
    teaches: 'A song in four beats with everything so far: say it loud, wonder softly, then shout for all of them.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'review',
    notes: [
      ...R(0, [
        [G, 5, 1, 'Straw-', 'f'], [F, 4, 1, 'ber-'], [E, 3, 2, 'ry,'],
        [F, 4, 1, 'choc-'], [E, 3, 1, 'o-'], [D, 2, 2, 'late,'],
      ]),
      ...L(8, [
        [C, 1, 1, 'pep-'], [B3, 2, 1, 'per-'], [A3, 3, 2, 'mint,'],
        [G3, 4, 1, 'lem-'], [A3, 3, 1, 'on,'], [B3, 2, 2, 'lime?'],
      ]),
      ...R(16, [
        [D, 2, 1, 'Which', 'p'], [E, 3, 1, 'is'], [F, 4, 2, 'best?'],
        [G, 5, 4, 'Hmm...'],
        [G, 5, 1, 'All', 'f'], [F, 4, 1, 'of'], [E, 3, 2, 'them,'],
        [D, 2, 2, 'yes,'], [C, 1, 2, 'please!'],
      ]),
    ],
  },
  {
    number: 19,
    title: 'Rain and Thunder',
    teaches: 'Soft raindrops with quiet beats between them, a loud thunder in the low hand, then warm and dry at home.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'review',
    notes: [
      ...R(0, [
        [G, 5, 1, 'Drip,', 'p'], ['rest', 1], [E, 3, 1, 'drop,'], ['rest', 1],
        [F, 4, 1, 'drip,'], ['rest', 1], [D, 2, 1, 'drop,'], ['rest', 1],
        [E, 3, 1, 'drip,'], ['rest', 1], [C, 1, 1, 'drop,'], ['rest', 1],
      ]),
      ...L(12, [
        [F3, 5, 4, 'BOOM!', 'f'],
        [F3, 5, 1, 'Thun-'], [G3, 4, 1, 'der,'], [A3, 3, 1, 'thun-'], [B3, 2, 1, 'der!'],
        [C, 1, 1, 'Run'], [C, 1, 1, 'in-'], [C, 1, 2, 'side!'],
      ]),
      ...R(24, [
        [E, 3, 1, 'Warm', 'p'], [F, 4, 1, 'and'], [G, 5, 2, 'dry,'],
        [E, 3, 1, 'hap-'], [D, 2, 1, 'py'], [C, 1, 2, 'me.'],
      ]),
    ],
  },
  {
    number: 20,
    title: 'Goodnight, Keys',
    teaches: 'The last song of the book, a soft lullaby: say goodnight to the piano.',
    meter: 3,
    bpm: 66,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'review',
    notes: [
      ...R(0, [
        [E, 3, 2, 'Sleep-', 'p'], [F, 4, 1, 'y'], [E, 3, 3, 'keys,'],
        [G, 5, 2, 'close'], [F, 4, 1, 'your'], [E, 3, 3, 'eyes,'],
      ]),
      ...L(12, [[C, 1, 2, 'dream'], [B3, 2, 1, 'of'], [A3, 3, 3, 'stars.']]),
      ...R(18, [[D, 2, 2, 'Night-'], [D, 2, 1, 'night,'], [C, 1, 3, 'keys.']]),
    ],
  },
]

export const VOLUME_1: Volume = {
  number: 1,
  title: 'Middle C and Its Neighbours',
  topic:
    'One hand at a time from middle C: five keys for each hand, quarter, half, whole and dotted half notes, rests, little hops, 3/4 time, and soft and loud.',
  exercises: EXERCISES,
}
