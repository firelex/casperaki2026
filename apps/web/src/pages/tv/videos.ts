/** A music video on Casperaki TV and its song (files in public/tv). */
export interface MusicVideo {
  readonly artist: string;
  readonly song: string;
  readonly image: string;
  readonly imageAlt: string;
  readonly mp3: string;
  /** The video's address on YouTube; null until it is published there (no link is shown). */
  readonly youtube: string | null;
}

export const VIDEOS: readonly MusicVideo[] = [
  {
    artist: 'Cassie',
    song: 'Casper Pop',
    image: '/tv/cassie.webp',
    imageAlt: 'Cassie, red hair tied up, singing on a rooftop above the city',
    mp3: '/tv/cassie-casper-pop.mp3',
    youtube: null,
  },
  {
    artist: 'Marbox',
    song: 'Hold Me Now',
    image: '/tv/marbox.webp',
    imageAlt: 'Marbox, rainbow hair under a black hood, on a wet street at night',
    mp3: '/tv/marbox-hold-me-now.mp3',
    youtube: null,
  },
];
