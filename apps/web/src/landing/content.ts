// Marketing copy + data for the public landing, ported from the Nuxt
// casperaki-landingpage `store/content.json`. Kept as a typed module so the
// React landing components stay presentational. Asset paths point at
// /public/landing (copied from the Nuxt repo's assets/static).

export interface Producer {
  id: string;
  name: string;
  img: string;
  desc: string;
}

export interface Track {
  src: string;
  image: string;
  trackName: string;
  artist: string;
}

export interface Video {
  title: string;
  youtubeId: string;
  cover: string;
}

export const landingContent = {
  /** External Pulse app — the original CTA target. The signed-out gate
   *  overrides the hero/header CTAs to trigger OIDC sign-in instead. */
  pulseAppLink: 'https://pulse-app-h5tb3mc5xq-nw.a.run.app/',

  /** Primary call-to-action label across the marketing site. */
  cta: 'Get started',

  /** Top-nav destinations (react-router paths) + the external docs link. */
  nav: [
    { label: 'Radio', to: '/radio' },
    { label: 'Pulse', to: '/pulse' },
    { label: 'Showcase', to: '/showcase' },
    { label: 'API', href: 'https://b2b.casperaki.com/tutorial/docs', external: true },
  ],

  /** The DAW home page — Casperaki's core story. */
  daw: {
    hero: {
      titleLead: 'The web DAW that',
      titleAccent: 'composes with you',
      paragraph:
        'Casperaki is a web-based DAW with generation driven by real music theory and controllable AI — plus real-time mixing and mastering, and export to your favorite DAW’s native format. Steer the music, don’t roll the dice.',
      cta: 'Start creating',
    },
    features: [
      {
        kicker: 'Controllable AI + music theory',
        title: 'Generation you can actually steer',
        body:
          'Set the key, mode, tempo, chord movement and song structure, then let controllable AI fill in parts that respect the theory you chose. Nudge any track and everything stays musically coherent — no black-box dice rolls.',
        icon: '/landing/svg/icon-graphic-1.svg',
      },
      {
        kicker: 'Real-time mixing & mastering',
        title: 'Mix and master as you write',
        body:
          'Levels, EQ, dynamics and a mastering chain run live in the browser. Hear the finished sound while you compose, and tweak the mix the moment something lands.',
        icon: '/landing/svg/icon-graphic-2.svg',
      },
      {
        kicker: 'Own your output',
        title: 'Export to your DAW’s native format',
        body:
          'Take stems, MIDI and full sessions into Ableton, Logic, FL Studio and more. Casperaki is where the idea starts — your DAW is where you finish, with nothing locked in.',
        icon: '/landing/svg/icon-infinity.svg',
      },
    ],
  },

  /** Casperaki Radio — AI-hosted radio of Casperaki tracks (stub for now). */
  radio: {
    titleLead: 'Casperaki',
    titleAccent: 'Radio',
    paragraph:
      'An always-on, AI-hosted station spinning tracks made in Casperaki. The host talks between songs, takes the vibe wherever the room goes, and never plays the same set twice. Streaming over websockets — tune in once you’re signed in.',
    cta: 'Sign in to listen',
    nowPlaying: { track: 'Neon Rain', artist: 'Sugar Tunez', host: 'DJ Aria' },
  },

  producers: {
    heading: 'Meet the producers',
    intro:
      "Start with Casperaki itself, the androgynous AI music producer, or get swept by Sugar Tunez's bubblegum pop charm. Flowmaster brings that urban flair, while Albert Einstein blends music with zesty scientific twists.",
    items: [
      {
        id: 'casperaki',
        name: 'Casperaki',
        img: '/landing/img/producers/prod-casperaki.png',
        desc: 'Meet Casperaki, the effervescent gender-neutral maestro whose cloud-like voice and morning-breeze temperament add a whimsical note to every genre from ballads to hip-hop beats.',
      },
      {
        id: 'sugarTunez',
        name: 'Sugar Tunez',
        img: '/landing/img/producers/prod-sugartunez.png',
        desc: "Step into Sugar Tunez's bubblegum world, where every bright pop and dance tune shimmers with her sweet, flirtatious charm that's as catchy as her candy-coated melodies.",
      },
      {
        id: 'flowMaster',
        name: 'Flowmaster',
        img: '/landing/img/producers/prod-flowmaster.png',
        desc: 'Get your groove on with Flowmaster, the kingpin of hip-hop rhythm, whose slick, streetwise lingo and legendary status infuse a hard-hitting swagger into every beat.',
      },
      {
        id: 'albertEinstein',
        name: 'Albert Einstein',
        img: '/landing/img/producers/prod-alberteinstein.png',
        desc: 'Discover the eccentric genius of Albert Einstein, where quirky musicality meets scientific wit, blending a symphony of genres with a touch of relativity and quantum beats.',
      },
    ] as Producer[],
  },

  meetKarla: {
    headingLead: 'Listen to our AI',
    headingAccent: 'vocalists',
    tracks: [
      { src: '/landing/audio/i-fell-for-you.mp3', image: '/landing/img/covers/i-fell-for-you.png', trackName: 'I Fell For You', artist: 'Casperaki feat. Karla' },
      { src: '/landing/audio/missing-piece.mp3', image: '/landing/img/covers/missing-piece.jpg', trackName: 'Missing Piece', artist: 'Casperaki feat. Karla' },
      { src: '/landing/audio/sorry.mp3', image: '/landing/img/covers/sorry.jpg', trackName: 'Sorry', artist: 'Casperaki feat. Karla' },
      { src: '/landing/audio/the-rising-tide.mp3', image: '/landing/img/covers/the-rising-tide.jpg', trackName: 'The Rising Tide', artist: 'Sarah Main feat. Karla' },
      { src: '/landing/audio/hustle-hard.mp3', image: '/landing/img/covers/hustle-hard.jpg', trackName: 'Hustle Hard', artist: 'Casperaki feat. Karla' },
      { src: '/landing/audio/only-us.mp3', image: '/landing/img/covers/only-us.jpg', trackName: 'Only Us', artist: 'Casperaki feat. Karla' },
      { src: '/landing/audio/all-i-wanna-feel-is-love.mp3', image: '/landing/img/covers/all-i-wanna-feel-is-love.jpg', trackName: 'All I Wanna Feel Is Love', artist: 'Casperaki feat. Karla' },
    ] as Track[],
  },

  djs: {
    heading: 'Check out our',
    headingAccent: 'DJs',
    items: [
      { name: 'Sarah Story', image: 'https://storage.googleapis.com/pulse-public-gcf-source-staging/pulsePhoto%2F3dd44cad-a46f-4f58-b078-4a2e62ecac60.png' },
      { name: 'Juliet Fox', image: 'https://storage.googleapis.com/pulse-public-gcf-source-staging/pulsePhoto%2F36c64953-51b3-4b2b-81bd-0b9276d16aba.png' },
    ],
  },

  videos: {
    heading: 'Casperaki TV',
    items: [
      { title: 'Casperaki feat. Karla — Alive', youtubeId: 'TLE7LqTdNug', cover: '/landing/img/video-covers/alive-thumbnail.jpeg' },
      { title: 'Casperaki feat. Karla — Sorry', youtubeId: '_-RfH9iabmA', cover: '/landing/img/video-covers/sorry-thumbnail.jpeg' },
      { title: 'Casperaki feat. Karla — Hustle Hard (Official lyric video)', youtubeId: '82X1CYzUf70', cover: '/landing/img/video-covers/hustle-hard.jpg' },
    ] as Video[],
  },
} as const;
