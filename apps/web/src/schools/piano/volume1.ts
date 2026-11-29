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
const SO_FAR_8: Allowed = { ...SO_FAR_7, leaps: true }
const SO_FAR_9: Allowed = { ...SO_FAR_8, right: [C, D, E, F] }
const SO_FAR_10: Allowed = { ...SO_FAR_9, left: [C, B3, A3, G3] }
const SO_FAR_11: Allowed = { ...SO_FAR_10, lengths: [1, 2, 4] }
const SO_FAR_12: Allowed = { ...SO_FAR_11, right: [C, D, E, F, G] }
const SO_FAR_13: Allowed = { ...SO_FAR_12, left: [C, B3, A3, G3, F3] }
const SO_FAR_14: Allowed = { ...SO_FAR_13, rests: true }
const SO_FAR_15: Allowed = { ...SO_FAR_14, lengths: [1, 2, 3, 4] }
const SO_FAR_16: Allowed = { ...SO_FAR_15, meters: [4, 3] }
const SO_FAR_17: Allowed = { ...SO_FAR_16, dynamics: true }

const EXERCISES: Exercise[] = [
  {
    number: 1,
    title: 'Pitter, Patter',
    teaches: 'Put your right thumb on middle C and play four steady beats in every bar.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_1,
    newThing: 'start',
    notes: R(0, [
      [C, 1, 1, 'Pit-'], [C, 1, 1, 'ter,'], [C, 1, 1, 'pat-'], [C, 1, 1, 'ter,'],
      [C, 1, 1, 'rain'], [C, 1, 1, 'is'], [C, 1, 1, 'fall-'], [C, 1, 1, 'ing,'],
      [C, 1, 1, 'speck-'], [C, 1, 1, 'led'], [C, 1, 1, 'frog-'], [C, 1, 1, 'gy,'],
      [C, 1, 1, 'hear'], [C, 1, 1, 'him'], [C, 1, 1, 'call-'], [C, 1, 1, 'ing.'],
    ]),
  },
  {
    number: 2,
    title: 'Thunder',
    teaches: 'Now your left thumb plays middle C: a low, rumbling beat.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_2,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Rum-'], [C, 1, 1, 'ble,'], [C, 1, 1, 'rum-'], [C, 1, 1, 'ble,'],
      [C, 1, 1, 'goes'], [C, 1, 1, 'the'], [C, 1, 1, 'thun-'], [C, 1, 1, 'der,'],
      [C, 1, 1, 'Cat'], [C, 1, 1, 'and'], [C, 1, 1, 'I'], [C, 1, 1, 'are'],
      [C, 1, 1, 'hid-'], [C, 1, 1, 'ing'], [C, 1, 1, 'un-'], [C, 1, 1, 'der.'],
    ]),
  },
  {
    number: 3,
    title: 'Kitten and Mitten',
    teaches: 'Finger 2 of your right hand plays D, the key just above C.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_3,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'Kit-'], [C, 1, 1, 'ten,'], [D, 2, 1, 'kit-'], [D, 2, 1, 'ten,'],
      [D, 2, 1, "where's"], [C, 1, 1, 'my'], [D, 2, 1, 'mit-'], [D, 2, 1, 'ten?'],
      [C, 1, 1, 'Did'], [C, 1, 1, 'you'], [D, 2, 1, 'take'], [D, 2, 1, 'it?'],
      [D, 2, 1, 'Did'], [D, 2, 1, 'you'], [C, 1, 1, 'shake'], [C, 1, 1, 'it?'],
    ]),
  },
  {
    number: 4,
    title: 'Bees in the Clover',
    teaches: 'Finger 2 of your left hand plays B, the key just below C.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: SO_FAR_4,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Hum-'], [B3, 2, 1, 'ming,'], [C, 1, 1, 'hum-'], [B3, 2, 1, 'ming,'],
      [C, 1, 1, 'bees'], [C, 1, 1, 'are'], [B3, 2, 1, 'com-'], [B3, 2, 1, 'ing,'],
      [B3, 2, 1, 'bees'], [C, 1, 1, 'in'], [B3, 2, 1, 'clo-'], [C, 1, 1, 'ver,'],
      [B3, 2, 1, 'tum-'], [B3, 2, 1, 'bling'], [C, 1, 1, 'o-'], [C, 1, 1, 'ver.'],
    ]),
  },
  {
    number: 5,
    title: "Teddy's Picnic",
    teaches: 'Finger 3 of your right hand plays E: three keys in a row, up and down.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_5,
    newThing: 'notes',
    notes: R(0, [
      [E, 3, 1, 'Ted-'], [E, 3, 1, 'dy,'], [D, 2, 1, 'Ted-'], [D, 2, 1, 'dy,'],
      [C, 1, 1, 'are'], [D, 2, 1, 'you'], [E, 3, 1, 'read-'], [E, 3, 1, 'y?'],
      [E, 3, 1, 'Pack'], [E, 3, 1, 'your'], [D, 2, 1, 'sand-'], [D, 2, 1, 'wich,'],
      [C, 1, 1, 'pack'], [C, 1, 1, 'your'], [D, 2, 1, 'hon-'], [D, 2, 1, 'ey,'],
      [E, 3, 1, 'blan-'], [D, 2, 1, 'ket'], [E, 3, 1, 'spread'], [D, 2, 1, 'be-'],
      [C, 1, 1, 'side'], [D, 2, 1, 'the'], [E, 3, 1, 'riv-'], [E, 3, 1, 'er,'],
      [E, 3, 1, 'all'], [D, 2, 1, 'the'], [C, 1, 1, 'mead-'], [D, 2, 1, 'ow'],
      [E, 3, 1, 'warm'], [D, 2, 1, 'and'], [C, 1, 1, 'sun-'], [C, 1, 1, 'ny.'],
    ]),
  },
  {
    number: 6,
    title: 'Old Grey Donkey',
    teaches: 'Finger 3 of your left hand plays A: three keys going down.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_6,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Old'], [C, 1, 1, 'grey'], [B3, 2, 1, 'don-'], [B3, 2, 1, 'key,'],
      [A3, 3, 1, 'plod-'], [B3, 2, 1, 'ding'], [A3, 3, 1, 'slow-'], [A3, 3, 1, 'ly,'],
      [B3, 2, 1, 'car-'], [B3, 2, 1, 'ries'], [C, 1, 1, 'tur-'], [C, 1, 1, 'nips'],
      [C, 1, 1, 'up'], [B3, 2, 1, 'the'], [B3, 2, 1, 'val-'], [B3, 2, 1, 'ley,'],
      [A3, 3, 1, 'stops'], [A3, 3, 1, 'to'], [B3, 2, 1, 'munch'], [B3, 2, 1, 'a'],
      [A3, 3, 1, 'pur-'], [B3, 2, 1, 'ple'], [A3, 3, 1, 'this-'], [A3, 3, 1, 'tle,'],
      [B3, 2, 1, 'home'], [B3, 2, 1, 'a-'], [C, 1, 1, 'gain'], [C, 1, 1, 'to'],
      [B3, 2, 1, 'Farm-'], [B3, 2, 1, 'er'], [C, 1, 1, 'Sal-'], [C, 1, 1, 'ly.'],
    ]),
  },
  {
    number: 7,
    title: 'Little Boat',
    teaches: 'A half note is long: play it and hold it for two beats. The right hand sings first, then the left.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_7,
    newThing: 'lengths',
    notes: [
      ...R(0, [
        [C, 1, 1, 'Lit-'], [D, 2, 1, 'tle'], [E, 3, 2, 'boat'],
        [D, 2, 1, 'on'], [C, 1, 1, 'the'], [D, 2, 2, 'sea,'],
        [E, 3, 1, 'sail'], [D, 2, 1, 'a-'], [E, 3, 2, 'way'],
        [D, 2, 1, 'home'], [D, 2, 1, 'to'], [C, 1, 2, 'me.'],
      ]),
      ...L(16, [
        [C, 1, 1, 'Sil-'], [B3, 2, 1, 'ver'], [A3, 3, 2, 'fish'],
        [A3, 3, 1, 'down'], [B3, 2, 1, 'be-'], [A3, 3, 2, 'low,'],
        [A3, 3, 1, 'where'], [B3, 2, 1, 'the'], [C, 1, 1, 'qui-'], [B3, 2, 1, 'et'],
        [B3, 2, 1, 'wa-'], [B3, 2, 1, 'ters'], [C, 1, 2, 'flow.'],
      ]),
    ],
  },
  {
    number: 8,
    title: 'Hot Cross Buns',
    source: 'Traditional (England)',
    teaches: 'Now you may hop over a key: from C up to E, without playing D.',
    meter: 4,
    bpm: 76,
    bars: 5,
    allowed: SO_FAR_8,
    newThing: 'leaps',
    notes: R(0, [
      [E, 3, 1, 'Hot'], [D, 2, 1, 'cross'], [C, 1, 2, 'buns!'],
      [E, 3, 1, 'Hot'], [D, 2, 1, 'cross'], [C, 1, 2, 'buns!'],
      [C, 1, 1, 'One'], [C, 1, 1, 'a'], [C, 1, 1, 'pen-'], [C, 1, 1, 'ny,'],
      [D, 2, 1, 'two'], [D, 2, 1, 'a'], [D, 2, 1, 'pen-'], [D, 2, 1, 'ny,'],
      [E, 3, 1, 'hot'], [D, 2, 1, 'cross'], [C, 1, 2, 'buns!'],
    ]),
  },
  {
    number: 9,
    title: 'My Kite',
    teaches: 'Finger 4 of your right hand plays F, the top of the kite.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_9,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'See'], [D, 2, 1, 'my'], [E, 3, 1, 'kite'], [F, 4, 1, 'a-'],
      [F, 4, 1, 'bove'], [E, 3, 1, 'the'], [F, 4, 2, 'trees,'],
      [E, 3, 1, 'danc-'], [F, 4, 1, 'ing'], [E, 3, 1, 'in'], [D, 2, 1, 'the'],
      [C, 1, 1, 'morn-'], [D, 2, 1, 'ing'], [E, 3, 2, 'breeze;'],
      [F, 4, 1, 'red'], [F, 4, 1, 'and'], [E, 3, 1, 'yel-'], [E, 3, 1, 'low,'],
      [D, 2, 1, 'blue'], [E, 3, 1, 'and'], [D, 2, 2, 'green,'],
      [C, 1, 1, 'high-'], [D, 2, 1, 'est'], [E, 3, 1, 'kite'], [F, 4, 1, "I've"],
      [E, 3, 1, 'ev-'], [D, 2, 1, 'er'], [C, 1, 2, 'seen!'],
    ]),
  },
  {
    number: 10,
    title: 'The Whale',
    teaches: 'Finger 4 of your left hand plays G, deep down like the whale.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_10,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Big'], [B3, 2, 1, 'old'], [A3, 3, 1, 'whale'], [G3, 4, 1, 'be-'],
      [G3, 4, 1, 'neath'], [A3, 3, 1, 'the'], [G3, 4, 2, 'waves'],
      [A3, 3, 1, 'swims'], [B3, 2, 1, 'past'], [C, 1, 1, 'ships'], [B3, 2, 1, 'and'],
      [A3, 3, 1, 'co-'], [A3, 3, 1, 'ral'], [B3, 2, 2, 'caves;'],
      [C, 1, 1, 'deep'], [B3, 2, 1, 'and'], [A3, 3, 1, 'low'], [G3, 4, 1, 'and'],
      [A3, 3, 1, 'slow'], [G3, 4, 1, 'and'], [G3, 4, 2, 'long:'],
      [A3, 3, 1, 'can'], [B3, 2, 1, 'you'], [C, 1, 1, 'hear'], [B3, 2, 1, 'his'],
      [A3, 3, 1, 'gen-'], [B3, 2, 1, 'tle'], [C, 1, 2, 'song?'],
    ]),
  },
  {
    number: 11,
    title: 'By the Light of the Moon',
    source: 'Traditional (France), "Au clair de la lune"; new English words',
    teaches: 'A whole note lasts four beats: hold "town" and "down" all the way.',
    meter: 4,
    bpm: 66,
    bars: 8,
    allowed: SO_FAR_11,
    newThing: 'lengths',
    notes: R(0, [
      [C, 1, 1, 'Moon-'], [C, 1, 1, 'light'], [C, 1, 1, 'on'], [D, 2, 1, 'the'],
      [E, 3, 2, 'wa-'], [D, 2, 2, 'ter,'],
      [C, 1, 1, 'stars'], [E, 3, 1, 'a-'], [D, 2, 1, 'bove'], [D, 2, 1, 'the'],
      [C, 1, 4, 'town;'],
      [C, 1, 1, 'lit-'], [C, 1, 1, 'tle'], [C, 1, 1, 'ducks'], [D, 2, 1, 'are'],
      [E, 3, 2, 'bob-'], [D, 2, 2, 'bing'],
      [C, 1, 1, 'as'], [E, 3, 1, 'the'], [D, 2, 1, 'moon'], [D, 2, 1, 'comes'],
      [C, 1, 4, 'down.'],
    ]),
  },
  {
    number: 12,
    title: 'Mary Had a Little Lamb',
    source: 'Words by Sarah Josepha Hale (1830); traditional American tune',
    teaches: 'Your right little finger plays G: the lamb jumps up to it from E.',
    meter: 4,
    bpm: 80,
    bars: 8,
    allowed: SO_FAR_12,
    newThing: 'notes',
    notes: R(0, [
      [E, 3, 1, 'Ma-'], [D, 2, 1, 'ry'], [C, 1, 1, 'had'], [D, 2, 1, 'a'],
      [E, 3, 1, 'lit-'], [E, 3, 1, 'tle'], [E, 3, 2, 'lamb,'],
      [D, 2, 1, 'lit-'], [D, 2, 1, 'tle'], [D, 2, 2, 'lamb,'],
      [E, 3, 1, 'lit-'], [G, 5, 1, 'tle'], [G, 5, 2, 'lamb,'],
      [E, 3, 1, 'Ma-'], [D, 2, 1, 'ry'], [C, 1, 1, 'had'], [D, 2, 1, 'a'],
      [E, 3, 1, 'lit-'], [E, 3, 1, 'tle'], [E, 3, 1, 'lamb,'], [E, 3, 1, 'its'],
      [D, 2, 1, 'fleece'], [D, 2, 1, 'was'], [E, 3, 1, 'white'], [D, 2, 1, 'as'],
      [C, 1, 4, 'snow.'],
    ]),
  },
  {
    number: 13,
    title: 'The Giant',
    teaches: 'Your left little finger plays F, the lowest key yet: heavy giant steps.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: SO_FAR_13,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Down'], [B3, 2, 1, 'the'], [A3, 3, 1, 'moun-'], [G3, 4, 1, 'tain,'],
      [F3, 5, 1, 'heav-'], [F3, 5, 1, 'y'], [F3, 5, 2, 'feet,'],
      [G3, 4, 1, 'comes'], [A3, 3, 1, 'the'], [B3, 2, 1, 'gi-'], [C, 1, 1, 'ant'],
      [B3, 2, 1, 'down'], [A3, 3, 1, 'our'], [B3, 2, 2, 'street.'],
      [C, 1, 1, 'Hide'], [A3, 3, 1, 'the'], [C, 1, 1, 'bis-'], [A3, 3, 1, 'cuits,'],
      [B3, 2, 1, 'hide'], [G3, 4, 1, 'the'], [B3, 2, 2, 'cake,'],
      [A3, 3, 1, 'hear'], [G3, 4, 1, 'the'], [F3, 5, 1, 'cups'], [G3, 4, 1, 'and'],
      [A3, 3, 1, 'sau-'], [B3, 2, 1, 'cers'], [C, 1, 2, 'shake!'],
    ]),
  },
  {
    number: 14,
    title: 'Little Hen',
    teaches: 'A rest is a quiet beat: lift your hand and count it in silence. The left hand asks, the right hand answers.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_14,
    newThing: 'rests',
    notes: [
      ...L(0, [
        [C, 1, 1, 'Lit-'], [A3, 3, 1, 'tle'], [F3, 5, 1, 'hen,'], ['rest', 1],
        [G3, 4, 1, 'in'], [A3, 3, 1, 'your'], [B3, 2, 1, 'pen,'], ['rest', 1],
        [C, 1, 1, 'an-'], [A3, 3, 1, 'y'], [F3, 5, 1, 'eggs'], ['rest', 1],
        [G3, 4, 1, 'for'], [A3, 3, 1, 'my'], [B3, 2, 1, 'tea?'], ['rest', 1],
      ]),
      ...R(16, [
        [G, 5, 1, 'Cluck,'], [G, 5, 1, 'cluck,'], [G, 5, 1, 'cluck!'], ['rest', 1],
        [E, 3, 1, 'One,'], [F, 4, 1, 'two,'], [G, 5, 1, 'three!'], ['rest', 1],
        [G, 5, 1, 'Hold'], [F, 4, 1, 'them'], [E, 3, 1, 'tight,'], ['rest', 1],
        [E, 3, 1, 'say'], [D, 2, 1, 'good-'], [C, 1, 2, 'night!'],
      ]),
    ],
  },
  {
    number: 15,
    title: 'Falling Snow',
    teaches: 'A dotted half note lasts three beats: play, two, three, then one more note.',
    meter: 4,
    bpm: 66,
    bars: 8,
    allowed: SO_FAR_15,
    newThing: 'lengths',
    notes: R(0, [
      [G, 5, 1, 'Snow'], [F, 4, 1, 'is'], [E, 3, 1, 'fall-'], [D, 2, 1, 'ing'],
      [E, 3, 3, 'slow,'], [E, 3, 1, 'the'],
      [F, 4, 1, 'hills'], [E, 3, 1, 'are'], [D, 2, 1, 'white'], [C, 1, 1, 'be-'],
      [D, 2, 3, 'low,'], [D, 2, 1, 'the'],
      [E, 3, 1, 'fox'], [F, 4, 1, 'is'], [G, 5, 1, 'curled'], [E, 3, 1, 'up'],
      [F, 4, 3, 'tight,'], [D, 2, 1, 'and'],
      [E, 3, 1, 'all'], [F, 4, 1, 'the'], [E, 3, 1, 'world'], [D, 2, 1, 'is'],
      [C, 1, 4, 'white.'],
    ]),
  },
  {
    number: 16,
    title: 'The Windmill',
    teaches: 'Three beats in every bar now: ONE two three, like the sails going round.',
    meter: 3,
    bpm: 80,
    bars: 8,
    allowed: SO_FAR_16,
    newThing: 'meter',
    notes: [
      ...R(0, [[C, 1, 1, 'Up'], [E, 3, 1, 'on'], [G, 5, 1, 'the'], [G, 5, 3, 'hill']]),
      ...L(6, [[C, 1, 1, 'stands'], [A3, 3, 1, 'an'], [F3, 5, 1, 'old'], [A3, 3, 3, 'mill;']]),
      ...R(12, [
        [E, 3, 1, 'round'], [F, 4, 1, 'go'], [E, 3, 1, 'its'], [D, 2, 3, 'sails,'],
        [F, 4, 1, 'slow'], [E, 3, 1, 'as'], [D, 2, 1, 'the'], [C, 1, 3, 'snails.'],
      ]),
    ],
  },
  {
    number: 17,
    title: 'Lion and Mouse',
    teaches: 'f means loud and p means soft: the lion roars loudly in the left hand, the mouse squeaks softly in the right.',
    meter: 4,
    bpm: 76,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'dynamics',
    notes: [
      ...L(0, [
        [C, 1, 1, 'Big', 'f'], [C, 1, 1, 'brown'], [A3, 3, 1, 'li-'], [A3, 3, 1, 'on'],
        [G3, 4, 1, 'roar-'], [F3, 5, 1, 'ing'], [F3, 5, 2, 'loud,'],
      ]),
      ...R(8, [
        [G, 5, 1, 'tim-', 'p'], [G, 5, 1, 'id'], [E, 3, 1, 'mouse-'], [E, 3, 1, 'y'],
        [F, 4, 1, 'small'], [G, 5, 1, 'and'], [G, 5, 2, 'proud.'],
      ]),
      ...L(16, [
        [F3, 5, 1, 'Stamp', 'f'], [G3, 4, 1, 'your'], [A3, 3, 1, 'feet'], [B3, 2, 1, 'and'],
        [C, 1, 1, 'shake'], [A3, 3, 1, 'your'], [C, 1, 2, 'mane;'],
      ]),
      ...R(24, [
        [G, 5, 1, 'tip-', 'p'], [E, 3, 1, 'toe,'], [G, 5, 1, 'tip-'], [E, 3, 1, 'toe,'],
        [E, 3, 1, 'home'], [D, 2, 1, 'a-'], [C, 1, 2, 'gain.'],
      ]),
    ],
  },
  {
    number: 18,
    title: 'Are You Sleeping?',
    source: 'Traditional (France), "Frère Jacques"',
    teaches: 'The right hand sings softly to Brother John; the left hand rings the bells loudly, hopping from the thumb down to finger 4, over two keys.',
    meter: 4,
    bpm: 72,
    bars: 6,
    allowed: SO_FAR_17,
    newThing: 'review',
    notes: [
      ...R(0, [
        [C, 1, 1, 'Are', 'p'], [D, 2, 1, 'you'], [E, 3, 1, 'sleep-'], [C, 1, 1, 'ing,'],
        [C, 1, 1, 'are'], [D, 2, 1, 'you'], [E, 3, 1, 'sleep-'], [C, 1, 1, 'ing,'],
        [E, 3, 1, 'Broth-'], [F, 4, 1, 'er'], [G, 5, 2, 'John?'],
        [E, 3, 1, 'Broth-'], [F, 4, 1, 'er'], [G, 5, 2, 'John?'],
      ]),
      ...L(16, [
        [C, 1, 1, 'Ding,', 'f'], [G3, 4, 1, 'dang,'], [C, 1, 2, 'dong,'],
        [C, 1, 1, 'ding,'], [G3, 4, 1, 'dang,'], [C, 1, 2, 'dong.'],
      ]),
    ],
  },
  {
    number: 19,
    title: 'Old MacDonald',
    source: 'Traditional (England and United States)',
    teaches: 'The left hand sings about the farm, hopping from the thumb down to finger 4, over two keys; the right hand answers "E, I, E, I, O!"',
    meter: 4,
    bpm: 80,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'review',
    notes: [
      ...L(0, [
        [C, 1, 1, 'Old', 'f'], [C, 1, 1, 'Mac-'], [C, 1, 1, 'Don-'], [G3, 4, 1, 'ald'],
        [A3, 3, 1, 'had'], [A3, 3, 1, 'a'], [G3, 4, 2, 'farm,'],
      ]),
      ...R(8, [[E, 3, 1, 'E,'], [E, 3, 1, 'I,'], [D, 2, 1, 'E,'], [D, 2, 1, 'I,'], [C, 1, 3, 'O!']]),
      ...L(15, [
        [G3, 4, 1, 'And'],
        [C, 1, 1, 'on'], [C, 1, 1, 'his'], [C, 1, 1, 'farm'], [G3, 4, 1, 'he'],
        [A3, 3, 1, 'had'], [A3, 3, 1, 'a'], [G3, 4, 2, 'cow,'],
      ]),
      ...R(24, [[E, 3, 1, 'E,'], [E, 3, 1, 'I,'], [D, 2, 1, 'E,'], [D, 2, 1, 'I,'], [C, 1, 4, 'O!']]),
    ],
  },
  {
    number: 20,
    title: 'Night Song',
    teaches: 'The last song of the book, a soft lullaby: lamps, stars and owls say goodnight.',
    meter: 3,
    bpm: 66,
    bars: 8,
    allowed: SO_FAR_17,
    newThing: 'review',
    notes: [
      ...R(0, [
        [E, 3, 1, 'Lamps', 'p'], [F, 4, 1, 'in'], [G, 5, 1, 'the'], [F, 4, 2, 'win-'], [E, 3, 1, 'dows,'],
        [D, 2, 1, 'stars'], [E, 3, 1, 'in'], [F, 4, 1, 'the'], [G, 5, 3, 'sky,'],
      ]),
      ...L(12, [[A3, 3, 1, 'owls'], [F3, 5, 1, 'in'], [A3, 3, 1, 'the'], [G3, 4, 2, 'oak-'], [G3, 4, 1, 'tree']]),
      ...R(18, [[F, 4, 1, 'call-'], [E, 3, 1, 'ing'], [D, 2, 1, 'good-'], [C, 1, 3, 'bye.']]),
    ],
  },
]

export const VOLUME_1: Volume = {
  number: 1,
  title: 'Middle C and Its Neighbours',
  topic:
    'One hand at a time from middle C: five keys for each hand, quarter, half, whole and dotted half notes, little hops, rests, 3/4 time, soft and loud, and the first well-known songs.',
  exercises: EXERCISES,
}
