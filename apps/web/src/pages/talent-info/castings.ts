/** The example castings on 1 in 360 Talent's details page: made in the app with Showcase's artists and exported with
 *  the app's own MP4 export; the files are in the brain's Showcase folder (BRAIN_SHOWCASE_DIR). */
export interface ExampleCasting {
  readonly artist: string;
  readonly song: string;
  readonly video: string;
  /** A still from the casting, shown until the video plays (public/talent). */
  readonly poster: string;
}

export const EXAMPLE_CASTINGS: readonly ExampleCasting[] = [
  { artist: 'Cassie', song: 'Casper Pop', video: '/api/showcase/files/cassie-casper-pop-casting.mp4', poster: '/talent/cassie-casting.jpg' },
  { artist: 'Marbox', song: 'Hold Me Now', video: '/api/showcase/files/marbox-hold-me-now-casting.mp4', poster: '/talent/marbox-casting.jpg' },
  { artist: 'Deejay One', song: 'Nobody Knows', video: '/api/showcase/files/deejay-one-nobody-knows-casting.mp4', poster: '/talent/deejay-one-casting.jpg' },
];
