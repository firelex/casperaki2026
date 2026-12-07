import { MIDDLE_C_POSITION, type Allowed, type Exercise, type Hand, type Position, type SchoolNote, type Volume } from './exercise'

// Volume 1 of the piano school: "Finding the Keys" (docs/superpowers/specs/2026-12-07-piano-school-beyer-design.md).
// For a child from the age of 3: finger numbers, the black-key groups and middle C first, played from finger numbers;
// then the staff, and the first exercises of Ferdinand Beyer's Vorschule im Klavierspiel Op. 101 (public domain), note
// for note, with sing-along words of our own. Written by hand, note by note.
//
// Syllables: a syllable that ends in "-" carries on into the next note's syllable ("Kit-" "ten").

// Middle-C position keys (both thumbs on middle C).
const C = 60
const D = 62
const E = 64
const B3 = 59
const A3 = 57

type Finger = SchoolNote['finger']
/** One played note: pitch, finger, length in beats, syllable. */
type Played = readonly [pitch: number, finger: Finger, length: number, syllable?: string]

/** Lays one hand's phrase out from `start`, each note following the one before. */
function phrase(hand: Hand, start: number, items: readonly Played[]): SchoolNote[] {
  const out: SchoolNote[] = []
  let at = start
  for (const [pitch, finger, length, syllable] of items) {
    out.push({ hand, pitch, start: at, length, finger, ...(syllable !== undefined ? { syllable } : {}) })
    at += length
  }
  return out
}
const R = (start: number, items: readonly Played[]) => phrase('right', start, items)
const L = (start: number, items: readonly Played[]) => phrase('left', start, items)

// The black-key positions of the first tunes.
const TWO_BLACK_RIGHT: Position = { right: { 61: 2, 63: 3 }, left: {} }
const THREE_BLACK_RIGHT: Position = { right: { 66: 2, 68: 3, 70: 4 }, left: {} }
const THREE_BLACK_LEFT: Position = { right: {}, left: { 58: 2, 56: 3, 54: 4 } }

// What each piece may use. Each step changes one thing.
const A_3: Allowed = { right: [61, 63], left: [], lengths: [1, 2], rests: false, meters: [4], dynamics: false, leaps: true, blackKeys: true }
const A_4: Allowed = { ...A_3, right: [66, 68, 70] }
const A_5: Allowed = { ...A_3, right: [], left: [54, 56, 58] }
const A_8: Allowed = { ...A_3, right: [C], left: [] }
const A_9: Allowed = { ...A_8, left: [C] }
const A_10: Allowed = { ...A_9, right: [C, D] }
const A_11: Allowed = { ...A_10, left: [C, B3] }
const A_12: Allowed = { ...A_11, right: [C, D, E] }
const A_13: Allowed = { ...A_12, left: [C, B3, A3] }
const A_15: Allowed = { ...A_13, lengths: [1, 2, 4] }
const A_16: Allowed = { ...A_15, lengths: [1, 2, 3, 4] }
const A_19: Allowed = { ...A_16, meters: [4, 3] }

/** A Learn page: it explains; any notes are only there to listen to. */
function learn(fields: Pick<Exercise, 'number' | 'title' | 'teaches' | 'parentNote' | 'childLine' | 'paragraphs'> & Partial<Pick<Exercise, 'keys' | 'notes' | 'bars' | 'drawing'>>): Exercise {
  return {
    kind: 'learn',
    meter: 4,
    bpm: 72,
    bars: 1,
    notes: [],
    allowed: A_3,
    newThing: 'review',
    position: MIDDLE_C_POSITION,
    ...fields,
  }
}

const MARY = () =>
  R(0, [
    [E, 3, 1, 'Ma-'], [D, 2, 1, 'ry'], [C, 1, 1, 'had'], [D, 2, 1, 'a'],
    [E, 3, 1, 'lit-'], [E, 3, 1, 'tle'], [E, 3, 2, 'lamb,'],
    [D, 2, 1, 'lit-'], [D, 2, 1, 'tle'], [D, 2, 2, 'lamb,'],
    [E, 3, 1, 'lit-'], [E, 3, 1, 'tle'], [E, 3, 2, 'lamb,'],
    [E, 3, 1, 'Ma-'], [D, 2, 1, 'ry'], [C, 1, 1, 'had'], [D, 2, 1, 'a'],
    [E, 3, 1, 'lit-'], [E, 3, 1, 'tle'], [E, 3, 1, 'lamb,'], [E, 3, 1, 'its'],
    [D, 2, 1, 'fleece'], [D, 2, 1, 'was'], [E, 3, 1, 'white'], [D, 2, 1, 'as'],
    [C, 1, 4, 'snow.'],
  ])

const CHECKUP_TASKS = [
  { say: 'Play middle C with your right thumb.', notes: R(0, [[C, 1, 4]]) },
  { say: 'Now play middle C with your left thumb.', notes: L(4, [[C, 1, 4]]) },
  { say: 'Play C, D, E with your right hand, going up.', notes: R(8, [[C, 1, 1], [D, 2, 1], [E, 3, 2]]) },
  { say: 'Play C, B, A with your left hand, going down.', notes: L(12, [[C, 1, 1], [B3, 2, 1], [A3, 3, 2]]) },
] as const

const EXERCISES: Exercise[] = [
  learn({
    number: 1,
    drawing: '01-finger-numbers.webp',
    title: 'Finger Numbers',
    teaches: 'Every finger has a number: the thumbs are 1, the little fingers are 5.',
    parentNote: 'Hold up your hands together, palms out. Touch each finger and count: thumb 1, pointer 2, middle 3, ring 4, little finger 5. Then ask for "finger 3!" on either hand.',
    childLine: 'Hello! Let\'s get to know your fingers. Your thumbs are number 1 and your little fingers are number 5. Put your right hand on the keys and play from your thumb to your little finger: 1, 2, 3, 4, 5!',
    paragraphs: [
      'Your fingers have numbers. Your thumb is 1, the finger next to it is 2, the middle finger is 3, then 4, and your little finger is 5.',
      'Both hands count the same way, starting from the thumbs.',
      'Play a game: someone calls a number and a hand, and you wiggle that finger.',
    ],
    bars: 2,
    notes: R(0, [[C, 1, 1, 'One,'], [D, 2, 1, 'two,'], [E, 3, 1, 'three,'], [65, 4, 1, 'four,'], [67, 5, 4, 'five!']]),
  }),
  learn({
    number: 2,
    drawing: '02-twos-and-threes.webp',
    title: 'Twos and Threes',
    teaches: 'The black keys come in groups of two and three.',
    parentNote: 'Point at the black keys together. They come in little groups: two, then three, then two again. Ask your child to touch every group of two, then every group of three.',
    childLine: 'Look at the black keys. They live in little groups: two together, then three together. Play the two black keys with fingers 2 and 3, then the three black keys with fingers 2, 3 and 4.',
    paragraphs: [
      'The piano has white keys and black keys.',
      'The black keys come in groups: a group of two, then a group of three, then two again, all the way along.',
      'These groups help you find your way on the piano.',
    ],
    keys: [49, 51, 54, 56, 58, 61, 63, 66, 68, 70, 73, 75],
    bars: 2,
    notes: R(0, [[61, 2, 2, 'Two'], [63, 3, 2, 'keys,'], [66, 2, 1, 'three'], [68, 3, 1, 'black'], [70, 4, 2, 'keys!']]),
  }),
  {
    number: 3,
    drawing: '03-ding-dong.webp',
    title: 'Ding Dong',
    teaches: 'Fingers 2 and 3 of your right hand on the group of two black keys.',
    kind: 'piece',
    position: TWO_BLACK_RIGHT,
    parentNote: 'Find the group of two black keys in the middle of the piano. Right hand: finger 2 on the lower one, finger 3 on the higher one. Sing the words while you play.',
    childLine: 'Let\'s ring some bells! Find the two black keys in the middle of the piano. Finger 2 sits on the lower one and finger 3 on the higher one. Ding, dong!',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: A_3,
    newThing: 'start',
    notes: R(0, [
      [63, 3, 1, 'Ding,'], [61, 2, 1, 'dong,'], [63, 3, 1, 'ding,'], [61, 2, 1, 'dong,'],
      [63, 3, 1, 'bells'], [61, 2, 1, 'ring'], [63, 3, 2, 'out.'],
      [63, 3, 1, 'Ding,'], [61, 2, 1, 'dong,'], [63, 3, 1, 'ding,'], [61, 2, 1, 'dong,'],
      [63, 3, 1, 'sing'], [61, 2, 1, 'and'], [63, 3, 2, 'shout!'],
    ]),
  },
  {
    number: 4,
    drawing: '04-hot-cross-buns.webp',
    title: 'Hot Cross Buns',
    source: 'Traditional (England)',
    teaches: 'Fingers 2, 3 and 4 of your right hand on the group of three black keys.',
    kind: 'piece',
    position: THREE_BLACK_RIGHT,
    parentNote: 'Now the group of three black keys, just above the two. Right hand: fingers 2, 3 and 4, one on each. "Hot cross buns" walks down: 4, 3, 2.',
    childLine: 'Now find the three black keys, just a little higher up. Fingers 2, 3 and 4 sit on top of them. Can you play Hot Cross Buns? Start with finger 4.',
    meter: 4,
    bpm: 76,
    bars: 5,
    allowed: A_4,
    newThing: 'notes',
    notes: R(0, [
      [70, 4, 1, 'Hot'], [68, 3, 1, 'cross'], [66, 2, 2, 'buns!'],
      [70, 4, 1, 'Hot'], [68, 3, 1, 'cross'], [66, 2, 2, 'buns!'],
      [66, 2, 1, 'One'], [66, 2, 1, 'a'], [66, 2, 1, 'pen-'], [66, 2, 1, 'ny,'],
      [68, 3, 1, 'two'], [68, 3, 1, 'a'], [68, 3, 1, 'pen-'], [68, 3, 1, 'ny,'],
      [70, 4, 1, 'hot'], [68, 3, 1, 'cross'], [66, 2, 2, 'buns!'],
    ]),
  },
  {
    number: 5,
    drawing: '05-hot-cross-buns-down-low.webp',
    title: 'Hot Cross Buns, Down Low',
    source: 'Traditional (England)',
    teaches: 'The same tune with your left hand, on the three black keys below the middle.',
    kind: 'piece',
    position: THREE_BLACK_LEFT,
    parentNote: 'Find the group of three black keys just below the middle of the piano. Left hand: finger 4 on the lowest, then 3, and finger 2 on the highest. The tune starts on finger 2.',
    childLine: 'It\'s the left hand\'s turn! Find the three black keys just below the middle. Put fingers 2, 3 and 4 on them, and play Hot Cross Buns down low, starting with finger 2.',
    meter: 4,
    bpm: 76,
    bars: 5,
    allowed: A_5,
    newThing: 'notes',
    notes: L(0, [
      [58, 2, 1, 'Hot'], [56, 3, 1, 'cross'], [54, 4, 2, 'buns!'],
      [58, 2, 1, 'Hot'], [56, 3, 1, 'cross'], [54, 4, 2, 'buns!'],
      [54, 4, 1, 'One'], [54, 4, 1, 'a'], [54, 4, 1, 'pen-'], [54, 4, 1, 'ny,'],
      [56, 3, 1, 'two'], [56, 3, 1, 'a'], [56, 3, 1, 'pen-'], [56, 3, 1, 'ny,'],
      [58, 2, 1, 'hot'], [56, 3, 1, 'cross'], [54, 4, 2, 'buns!'],
    ]),
  },
  learn({
    number: 6,
    drawing: '06-high-and-low.webp',
    title: 'High and Low',
    teaches: 'To the right the notes go up high; to the left they go down low.',
    parentNote: 'Press Play to hear a high note and a low note. Then let your child play the high G with the right little finger ("a little bird") and the low F with the left little finger ("a big bear").',
    childLine: 'Some notes are high, like a little bird. Some are low, like a big bear. Listen first. Then play a high note with your right hand, and a low note with your left hand.',
    paragraphs: [
      'Going to the right, the notes go up: higher and higher, like a little bird singing.',
      'Going to the left, the notes go down: lower and lower, like a big bear growling.',
      'Your right hand mostly plays the high notes, your left hand the low ones.',
    ],
    bars: 2,
    notes: [...R(0, [[67, 5, 4, 'High!']]), ...L(4, [[53, 5, 4, 'Low!']])],
  }),
  learn({
    number: 7,
    drawing: '07-finding-middle-c.webp',
    title: 'Finding Middle C',
    teaches: 'Middle C is the white key just to the left of the two black keys in the middle.',
    parentNote: 'Find the group of two black keys nearest the middle of the piano. The white key just to the left of it is middle C. Find it a few times, with each hand.',
    childLine: 'Can you find middle C? Look for the two black keys in the middle of the piano. Middle C is the white key just to their left. Play it with your right thumb, and then with your left thumb.',
    paragraphs: [
      'Find the group of two black keys in the middle of the piano.',
      'The white key just to the left of them is called C. This one, in the middle, is middle C.',
      'Every group of two black keys has a C just below it. Middle C is where both thumbs start.',
    ],
    keys: [C],
    bars: 2,
    notes: [...R(0, [[C, 1, 4, 'Right!']]), ...L(4, [[C, 1, 4, 'Left!']])],
  }),
  {
    number: 8,
    drawing: '08-pitter-patter.webp',
    title: 'Pitter, Patter',
    teaches: 'Your right thumb on middle C: four steady beats in every bar.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Right thumb on middle C. Play one note for each word, steady like rain. Clapping the words first helps.',
    childLine: 'Put your right thumb on middle C. Now we play one note for every word, nice and steady, like raindrops falling. Pitter, patter!',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: A_8,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'Pit-'], [C, 1, 1, 'ter,'], [C, 1, 1, 'pat-'], [C, 1, 1, 'ter,'],
      [C, 1, 1, 'rain'], [C, 1, 1, 'is'], [C, 1, 1, 'fall-'], [C, 1, 1, 'ing,'],
      [C, 1, 1, 'speck-'], [C, 1, 1, 'led'], [C, 1, 1, 'frog-'], [C, 1, 1, 'gy,'],
      [C, 1, 1, 'hear'], [C, 1, 1, 'him'], [C, 1, 1, 'call-'], [C, 1, 1, 'ing.'],
    ]),
  },
  {
    number: 9,
    drawing: '09-thunder.webp',
    title: 'Thunder',
    teaches: 'Now your left thumb plays middle C: a low, rumbling beat.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'The same key, middle C, but with the left thumb this time. Let the right hand rest in the lap.',
    childLine: 'This time your left thumb plays middle C. Make it sound low and rumbly, like thunder far away. One note for every word.',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: A_9,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Rum-'], [C, 1, 1, 'ble,'], [C, 1, 1, 'rum-'], [C, 1, 1, 'ble,'],
      [C, 1, 1, 'goes'], [C, 1, 1, 'the'], [C, 1, 1, 'thun-'], [C, 1, 1, 'der,'],
      [C, 1, 1, 'Cat'], [C, 1, 1, 'and'], [C, 1, 1, 'I'], [C, 1, 1, 'are'],
      [C, 1, 1, 'hid-'], [C, 1, 1, 'ing'], [C, 1, 1, 'un-'], [C, 1, 1, 'der.'],
    ]),
  },
  {
    number: 10,
    drawing: '10-kitten-and-mitten.webp',
    title: 'Kitten and Mitten',
    teaches: 'Finger 2 of your right hand plays D, the key just above C.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Right thumb on middle C, finger 2 on the next white key up, D. Each finger stays on its own key.',
    childLine: 'Right hand again: thumb on C, and finger 2 on D, the white key next door. Each finger stays on its own key. Kitten, kitten, where\'s my mitten?',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: A_10,
    newThing: 'notes',
    notes: R(0, [
      [C, 1, 1, 'Kit-'], [C, 1, 1, 'ten,'], [D, 2, 1, 'kit-'], [D, 2, 1, 'ten,'],
      [D, 2, 1, "where's"], [C, 1, 1, 'my'], [D, 2, 1, 'mit-'], [D, 2, 1, 'ten?'],
      [C, 1, 1, 'Did'], [C, 1, 1, 'you'], [D, 2, 1, 'take'], [D, 2, 1, 'it?'],
      [D, 2, 1, 'Did'], [D, 2, 1, 'you'], [C, 1, 1, 'shake'], [C, 1, 1, 'it?'],
    ]),
  },
  {
    number: 11,
    drawing: '11-bees-in-the-clover.webp',
    title: 'Bees in the Clover',
    teaches: 'Finger 2 of your left hand plays B, the key just below C.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Left thumb on middle C, left finger 2 on the white key just below it, B.',
    childLine: 'Left hand: thumb on C, and finger 2 on B, the white key just below. Play softly, like bees humming in the clover. Can you hear them buzzing?',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: A_11,
    newThing: 'notes',
    notes: L(0, [
      [C, 1, 1, 'Hum-'], [B3, 2, 1, 'ming,'], [C, 1, 1, 'hum-'], [B3, 2, 1, 'ming,'],
      [C, 1, 1, 'bees'], [C, 1, 1, 'are'], [B3, 2, 1, 'com-'], [B3, 2, 1, 'ing,'],
      [B3, 2, 1, 'bees'], [C, 1, 1, 'in'], [B3, 2, 1, 'clo-'], [C, 1, 1, 'ver,'],
      [B3, 2, 1, 'tum-'], [B3, 2, 1, 'bling'], [C, 1, 1, 'o-'], [C, 1, 1, 'ver.'],
    ]),
  },
  {
    number: 12,
    drawing: '12-hot-cross-buns-white-keys.webp',
    title: 'Hot Cross Buns on White Keys',
    source: 'Traditional (England)',
    teaches: 'Finger 3 of your right hand plays E: the buns tune on C, D and E.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Right hand: thumb on C, 2 on D, 3 on E. It is the tune from the black keys, now on white keys: 3, 2, 1.',
    childLine: 'Remember Hot Cross Buns? Now we play it on the white keys. Right hand: thumb on C, 2 on D, 3 on E. Start with finger 3.',
    meter: 4,
    bpm: 76,
    bars: 5,
    allowed: A_12,
    newThing: 'notes',
    notes: R(0, [
      [E, 3, 1, 'Hot'], [D, 2, 1, 'cross'], [C, 1, 2, 'buns!'],
      [E, 3, 1, 'Hot'], [D, 2, 1, 'cross'], [C, 1, 2, 'buns!'],
      [C, 1, 1, 'One'], [C, 1, 1, 'a'], [C, 1, 1, 'pen-'], [C, 1, 1, 'ny,'],
      [D, 2, 1, 'two'], [D, 2, 1, 'a'], [D, 2, 1, 'pen-'], [D, 2, 1, 'ny,'],
      [E, 3, 1, 'hot'], [D, 2, 1, 'cross'], [C, 1, 2, 'buns!'],
    ]),
  },
  {
    number: 13,
    drawing: '13-old-grey-donkey.webp',
    title: 'Old Grey Donkey',
    teaches: 'Finger 3 of your left hand plays A: three keys going down.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Left hand: thumb on C, 2 on B, 3 on A. Plod along slowly, like the donkey.',
    childLine: 'Left hand: thumb on C, finger 2 on B, finger 3 on A. Walk slowly, like a sleepy old donkey plodding up the hill.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: A_13,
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
  learn({
    number: 14,
    drawing: '14-long-and-short.webp',
    title: 'Long and Short',
    teaches: 'Some notes are short like a step; some are long: hold them while you count.',
    parentNote: 'Press Play and listen together: four short notes ("walk, walk, walk, walk"), two longer ones ("stop... stop..."), and one very long one ("wait..."). Count out loud while the long notes sound.',
    childLine: 'Some notes are short, like steps when you walk. Some are long, so you hold them while you count. Listen first, then play the short and long notes on middle C.',
    paragraphs: [
      'A short note lasts one beat, like one step when you walk.',
      'A longer note lasts two beats: play it and hold it while you count "one, two".',
      'A very long note lasts four beats: hold it all the way, "one, two, three, four".',
    ],
    bars: 3,
    notes: R(0, [[C, 1, 1], [C, 1, 1], [C, 1, 1], [C, 1, 1], [C, 1, 2], [C, 1, 2], [C, 1, 4]]),
  }),
  {
    number: 15,
    drawing: '15-mary-had-a-little-lamb.webp',
    title: 'Mary Had a Little Lamb',
    source: 'Words by Sarah Josepha Hale (1830); traditional American tune, simplified',
    teaches: 'A whole note lasts four beats: hold "snow" all the way to the end.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Right hand on C, D, E (fingers 1, 2, 3). The last note, "snow", is held for four beats: count them out loud together.',
    childLine: 'Here is a song you might know! Right hand on C, D and E. The very last note is long: hold it while you count to four.',
    meter: 4,
    bpm: 80,
    bars: 8,
    allowed: A_15,
    newThing: 'lengths',
    notes: MARY(),
  },
  {
    number: 16,
    drawing: '16-sleepy-bear.webp',
    title: 'Sleepy Bear',
    teaches: 'A three-beat note: hold it while you count "one, two, three".',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Left hand on C, B, A. Most bars have a long three-beat note and a short one. Count "one, two, three, four" slowly together.',
    childLine: 'Shh, the bear is sleepy. With your left hand, hold each long note for three slow beats, then play the short one.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: A_16,
    newThing: 'lengths',
    notes: L(0, [
      [C, 1, 3, 'Sleep-'], [B3, 2, 1, 'y'],
      [A3, 3, 3, 'bear,'], [B3, 2, 1, 'snug'],
      [C, 1, 3, 'in'], [B3, 2, 1, 'his'],
      [A3, 3, 4, 'den,'],
      [C, 1, 3, 'sleeps'], [B3, 2, 1, 'un-'],
      [A3, 3, 3, 'til'], [B3, 2, 1, 'spring'],
      [C, 1, 3, 'comes'], [B3, 2, 1, 'a-'],
      [A3, 3, 4, 'gain.'],
    ]),
  },
  learn({
    number: 17,
    drawing: '17-meet-the-staff.webp',
    title: 'Meet the Staff',
    teaches: 'Music is written on five lines, the staff; middle C sits on its own little line.',
    parentNote: 'Look at the staff together and count its five lines. Show middle C: its own short line between the two staves. Notes higher on the staff sound higher.',
    childLine: 'Music is written on five lines, called the staff. High notes sit high on the staff, and low notes sit low. Play C, D, E going up with your right hand, then C, B, A going down with your left.',
    paragraphs: [
      'Music is written on five lines, called the staff. Notes sit on the lines and in the spaces between them.',
      'A note higher on the staff sounds higher; lower on the staff sounds lower.',
      'The right hand reads the top staff, with the treble clef. The left hand reads the bottom staff, with the bass clef.',
      'Middle C sits between the two staves, on a short line of its own.',
    ],
    bars: 2,
    notes: [...R(0, [[C, 1, 1], [D, 2, 1], [E, 3, 2]]), ...L(4, [[C, 1, 1], [B3, 2, 1], [A3, 3, 2]])],
  }),
  {
    number: 18,
    drawing: '18-tick-tock.webp',
    title: 'Tick, Tock',
    source: 'Beyer Op. 101, No. 1',
    teaches: 'Your first Beyer exercise: C and D, then a whole note on C.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Beyer says: each finger lifts at the very moment the next one plays. Play steadily and slowly, and not too hard, so the hand stays loose.',
    childLine: 'This is your very first exercise by Mister Beyer, a piano teacher from long ago. Thumb on C, finger 2 on D. Tick, tock, like a clock, and hold the last note.',
    meter: 4,
    bpm: 72,
    bars: 3,
    allowed: A_16,
    newThing: 'review',
    notes: R(0, [
      [C, 1, 1, 'Tick,'], [D, 2, 1, 'tock,'], [C, 1, 1, 'tick,'], [D, 2, 1, 'tock,'],
      [C, 1, 1, 'tick,'], [D, 2, 1, 'tock,'], [C, 1, 1, 'tick,'], [D, 2, 1, 'tock,'],
      [C, 1, 4, 'dong!'],
    ]),
  },
  {
    number: 19,
    drawing: '19-hop-hop-hop.webp',
    title: 'Hop, Hop, Hop',
    source: 'Beyer Op. 101, No. 2',
    teaches: 'Three beats in a bar: count "one, two, three".',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'This piece counts in threes, like a waltz: "one, two, three". The last note is held for all three beats.',
    childLine: 'This one counts to three, like a little dance: one, two, three. Hop up C, D, E, and stop on C at the end.',
    meter: 3,
    bpm: 72,
    bars: 3,
    allowed: A_19,
    newThing: 'meter',
    notes: R(0, [
      [C, 1, 1, 'Hop,'], [D, 2, 1, 'hop,'], [E, 3, 1, 'hop,'],
      [C, 1, 1, 'hop,'], [D, 2, 1, 'hop,'], [E, 3, 1, 'hop,'],
      [C, 1, 3, 'stop!'],
    ]),
  },
  {
    number: 20,
    drawing: '20-down-and-bounce.webp',
    title: 'Down and Bounce',
    source: 'Beyer Op. 101, No. 3',
    teaches: 'Down from E to C, then bounce back up to E.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Start on finger 3 and walk down: 3, 2, 1. Still three beats in a bar.',
    childLine: 'Start high with finger 3 and walk down: 3, 2, 1. Then bounce right back up to E, and hold it while you count to three!',
    meter: 3,
    bpm: 72,
    bars: 3,
    allowed: A_19,
    newThing: 'review',
    notes: R(0, [
      [E, 3, 1, 'Down,'], [D, 2, 1, 'down,'], [C, 1, 1, 'down,'],
      [E, 3, 1, 'down,'], [D, 2, 1, 'down,'], [C, 1, 1, 'down,'],
      [E, 3, 3, 'bounce!'],
    ]),
  },
  {
    number: 21,
    drawing: '21-rocking.webp',
    title: 'Rocking',
    source: 'Beyer Op. 101, No. 4',
    teaches: 'Up to E and back to D, like a rocking chair, and home to C.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Back to four beats in a bar. The fingers go 1, 2, 3, 2, like rocking gently. Keep it soft and even.',
    childLine: 'Rock gently up and down, like a cradle: 1, 2, 3, 2. Keep it soft and even, and hold the last note for four beats.',
    meter: 4,
    bpm: 72,
    bars: 3,
    allowed: A_19,
    newThing: 'review',
    notes: R(0, [
      [C, 1, 1, 'Rock-'], [D, 2, 1, 'ing,'], [E, 3, 1, 'rock-'], [D, 2, 1, 'ing,'],
      [C, 1, 1, 'rock-'], [D, 2, 1, 'ing,'], [E, 3, 1, 'rock-'], [D, 2, 1, 'ing,'],
      [C, 1, 4, 'hush.'],
    ]),
  },
  {
    number: 22,
    drawing: '22-the-owl.webp',
    title: 'The Owl',
    teaches: 'The left hand reads the bottom staff: C, B and A.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'The left hand\'s notes are on the bottom staff. Left thumb on C, 2 on B, 3 on A.',
    childLine: 'The owl only comes out at night. This song is for your left hand, on the bottom staff. Hoo, hoo!',
    meter: 4,
    bpm: 72,
    bars: 4,
    allowed: A_19,
    newThing: 'review',
    notes: L(0, [
      [A3, 3, 1, 'Hoo,'], [B3, 2, 1, 'hoo,'], [C, 1, 2, 'hoo,'],
      [C, 1, 1, 'says'], [B3, 2, 1, 'the'], [A3, 3, 2, 'owl,'],
      [A3, 3, 1, 'wide'], [B3, 2, 1, 'a-'], [C, 1, 1, 'wake'], [C, 1, 1, 'at'],
      [B3, 2, 1, 'night'], [B3, 2, 1, 'to'], [A3, 3, 2, 'prowl.'],
    ]),
  },
  {
    number: 23,
    drawing: '23-little-boat.webp',
    title: 'Little Boat',
    teaches: 'The hands take turns: the right hand sings first, then the left.',
    kind: 'piece',
    position: MIDDLE_C_POSITION,
    parentNote: 'Both thumbs on middle C. The right hand plays the first line on the top staff, then the left hand answers on the bottom staff.',
    childLine: 'Both thumbs on middle C. The right hand sails the little boat first, and then the left hand answers with the silver fish below.',
    meter: 4,
    bpm: 72,
    bars: 8,
    allowed: A_19,
    newThing: 'review',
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
    number: 24,
    drawing: '24-check-up.webp',
    title: 'Check-up',
    teaches: 'Show what you know: middle C with each thumb, and three keys with each hand.',
    kind: 'checkup',
    position: MIDDLE_C_POSITION,
    parentNote: 'Read each task out and let your child show you. With a keyboard connected, Casperaki ticks each task when it hears it; otherwise tick it yourself.',
    childLine: 'Let\'s see what you know! I\'ll ask you to play a few things, and you show me. Take your time, there\'s no hurry at all.',
    meter: 4,
    bpm: 60,
    bars: 4,
    allowed: A_19,
    newThing: 'review',
    tasks: CHECKUP_TASKS,
    notes: CHECKUP_TASKS.flatMap((t) => t.notes),
  },
  {
    number: 25,
    drawing: '25-recital.webp',
    title: 'Recital: Mary Had a Little Lamb',
    source: 'Words by Sarah Josepha Hale (1830); traditional American tune, simplified',
    teaches: 'Your first recital piece, read from the staff.',
    kind: 'recital',
    position: MIDDLE_C_POSITION,
    parentNote: 'Make it a little concert: sit the family down, announce the piece, and clap at the end. This time it is read from the staff.',
    childLine: 'It\'s your very first recital! Sit up tall, take a breath, and play Mary Had a Little Lamb for everyone.',
    meter: 4,
    bpm: 80,
    bars: 8,
    allowed: A_19,
    newThing: 'review',
    notes: MARY(),
  },
]

export const VOLUME_1: Volume = {
  number: 1,
  title: 'Finding the Keys',
  topic: 'Finger numbers, the black-key groups, high and low, and middle C; the first tunes from finger numbers, then the staff and the first Beyer exercises.',
  exercises: EXERCISES,
}
