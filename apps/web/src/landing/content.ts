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

  hero: {
    titleLead: 'Try Casperaki',
    titleAccent: 'Pulse',
    paragraph:
      "Join Pulse, the ultimate hub for music lovers! Dive into a vibrant community where you can chat with virtual versions of your favorite DJs and create tunes inspired by their unique styles. Whether you're looking to explore new sounds, collaborate on beats, or simply vibe with fellow fans, Pulse brings the excitement of the DJ world right to your fingertips. Sign up today and start making music magic!",
    cta: 'Open Pulse',
  },

  nav: [
    { label: 'About', href: '#about' },
    { label: 'Blog', href: '#blog' },
    { label: 'Licensing', href: '#licensing' },
    { label: 'API', href: 'https://b2b.casperaki.com/tutorial/docs', external: true },
  ],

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
      { title: 'Live at the Goldman Sachs Disruptive Technology Symposium 2023', youtubeId: 'WIkXsBGKPEw', cover: '/landing/img/video-covers/goldman-sachs.jpg' },
      { title: 'Casperaki feat. Karla — Hustle Hard (Official lyric video)', youtubeId: '82X1CYzUf70', cover: '/landing/img/video-covers/hustle-hard.jpg' },
    ] as Video[],
  },
} as const;
