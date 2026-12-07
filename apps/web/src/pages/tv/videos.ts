/** A music video on Showcase and its song (files in public/tv). */
export interface MusicVideo {
  /** The pop star's id (ARTISTS). */
  readonly artistId: string;
  readonly artist: string;
  readonly song: string;
  readonly image: string;
  readonly imageAlt: string;
  readonly mp3: string;
  /** The video's address on YouTube. */
  readonly youtube: string;
}

/** A pop star on Showcase, with their own page for fans and press (/showcase/<id>; the brain serves those pages
 *  without cross-origin isolation for the YouTube player: apps/brain/src/web/isolation.ts lists them). */
export interface Artist {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  /** The backstory, in paragraphs. */
  readonly backstory: readonly string[];
  /** For press: who and what the artist is, plainly. */
  readonly about: string;
  readonly portrait: string;
  readonly portraitAlt: string;
  /** The pop-star model card (a comp card: photos and details), shown and downloadable. */
  readonly modelCard: string;
  /** Stills from the music video, downloadable. */
  readonly stills: readonly string[];
  /** The music video as a file for press (served by the brain from its Showcase folder). */
  readonly musicVideo: string;
}

const aboutMade = (pronoun: 'She' | 'He'): string =>
  'is a virtual pop star created with Casperaki: the song was written and produced in Casperaki, the singing voice is an AI ' +
  `singing voice, and the music video was made with an AI video model. ${pronoun} is not a real person.`;

export const ARTISTS: readonly Artist[] = [
  {
    id: 'cassie',
    name: 'Cassie',
    tagline: 'Rooftop songs about the moments that change you.',
    backstory: [
      'Cassie grew up writing songs on the rooftop of her block, headphones on, the city below her.',
      "Magenta hair, cargo trousers and a voice that's bright but never sweet, she sings about the moments that change you: a summer, a friendship, a goodbye.",
      'Casper Pop is her first single, a song about holding on to the good parts when everything moves on.',
    ],
    about: `Cassie ${aboutMade('She')}`,
    portrait: '/tv/cassie/portrait.jpg',
    portraitAlt: 'Cassie: magenta hair tied up, blue-green eyes, a light blue hoodie',
    modelCard: '/tv/cassie/model-card.jpg',
    stills: [1, 2, 3, 4, 5, 6].map((n) => `/tv/cassie/still-${n}.jpg`),
    musicVideo: '/api/showcase/files/cassie-casper-pop-music-video.mp4',
  },
  {
    id: 'marbox',
    name: 'Marbox',
    tagline: 'Noise out of heartbreak.',
    backstory: [
      'Marbox makes noise out of heartbreak.',
      'Rainbow hair, glitter tears, boots that have seen too many car parks: she found her sound in garages and late-night clubs with her best friend Jess, and she sings like she has nothing left to lose.',
      'Hold Me Now is about the night after it ends, when you still want someone to hold on.',
    ],
    about: `Marbox ${aboutMade('She')}`,
    portrait: '/tv/marbox/portrait.jpg',
    portraitAlt: 'Marbox: rainbow hair, green eyes, glitter tears, a holographic jacket',
    modelCard: '/tv/marbox/model-card.jpg',
    stills: [1, 2, 3, 4, 5, 6].map((n) => `/tv/marbox/still-${n}.jpg`),
    musicVideo: '/api/showcase/files/marbox-hold-me-now-music-video.mp4',
  },
  {
    id: 'deejay-one',
    name: 'Deejay One',
    tagline: 'The late set, for everyone nobody knows.',
    backstory: [
      'Deejay One plays the late set at a club where nobody asks what you do for a living.',
      'Silver buzz cut, white T-shirt, headphones that never come off: from behind the decks he has watched quiet people become someone else once the lights go down.',
      'Nobody Knows is his song for all of them: the office worker nobody notices by day, who after five o\'clock owns the dance floor.',
    ],
    about: `Deejay One ${aboutMade('He')}`,
    portrait: '/tv/deejay-one/portrait.jpg',
    portraitAlt: 'Deejay One: a silver buzz cut, grey eyes, a white T-shirt, black DJ headphones around his neck',
    modelCard: '/tv/deejay-one/model-card.jpg',
    stills: [1, 2, 3, 4, 5, 6].map((n) => `/tv/deejay-one/still-${n}.jpg`),
    musicVideo: '/api/showcase/files/deejay-one-nobody-knows-music-video.mp4',
  },
];

/** The picture shown on a page for a full-size press picture: an optimised WebP next to it (public/tv/<id>/*.webp);
 *  the full-size JPG stays the download. */
export function shownImage(fullSize: string): string {
  if (!fullSize.endsWith('.jpg')) throw new Error(`a press picture must be a .jpg: "${fullSize}"`);
  return `${fullSize.slice(0, -4)}.webp`;
}

export const VIDEOS: readonly MusicVideo[] = [
  {
    artistId: 'cassie',
    artist: 'Cassie',
    song: 'Casper Pop',
    image: '/tv/cassie.webp',
    imageAlt: 'Cassie, red hair tied up, singing on a rooftop above the city',
    mp3: '/tv/cassie-casper-pop.mp3',
    youtube: 'https://youtu.be/T2NDawT1Gvo',
  },
  {
    artistId: 'marbox',
    artist: 'Marbox',
    song: 'Hold Me Now',
    image: '/tv/marbox.webp',
    imageAlt: 'Marbox, rainbow hair under a black hood, on a wet street at night',
    mp3: '/tv/marbox-hold-me-now.mp3',
    youtube: 'https://youtu.be/jtgc9VFLdBQ',
  },
  {
    artistId: 'deejay-one',
    artist: 'Deejay One',
    song: 'Nobody Knows',
    image: '/tv/deejay-one.webp',
    imageAlt: 'A man in a shaggy brown fox costume and a purple sequin jacket dancing in a packed club, the DJ behind him',
    mp3: '/tv/deejay-one-nobody-knows.mp3',
    youtube: 'https://youtu.be/cWzD6iI8Jvc',
  },
];
