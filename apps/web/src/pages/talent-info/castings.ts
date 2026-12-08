/** The example castings on 1 in 360 Talent's details page: made in the app with Showcase's artists, exported with the
 *  app's own MP4 export and put on YouTube (owner 2026-12-08). */
export interface ExampleCasting {
  readonly artist: string;
  readonly song: string;
  /** The casting on YouTube (a youtu.be address). */
  readonly youtube: string;
  /** A still from the casting, shown until the video plays (public/talent). */
  readonly poster: string;
}

export const EXAMPLE_CASTINGS: readonly ExampleCasting[] = [
  { artist: 'Cassie', song: 'Casper Pop', youtube: 'https://youtu.be/_imFYZlTffo', poster: '/talent/cassie-casting.jpg' },
  { artist: 'Marbox', song: 'Hold Me Now', youtube: 'https://youtu.be/Rq6qiGWT_aw', poster: '/talent/marbox-casting.jpg' },
  { artist: 'Deejay One', song: 'Nobody Knows', youtube: 'https://youtu.be/ly1FW2XDnak', poster: '/talent/deejay-one-casting.jpg' },
];
