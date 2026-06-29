// Marketing copy + links for the public landing, ported from the Nuxt
// casperaki-landingpage `store/content.json`. Kept as a typed module so the
// React landing components stay presentational.

export const landingContent = {
  /** External Pulse app — the primary CTA target before auth wiring. The
   *  signed-out gate overrides the hero/header CTAs to trigger OIDC sign-in. */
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
} as const;
