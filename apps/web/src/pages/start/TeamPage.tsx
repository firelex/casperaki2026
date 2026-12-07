import { Link } from 'react-router-dom';

import { SiteHeader } from '../../layout/SiteHeader';

interface Founder {
  readonly name: string;
  readonly role: string;
  /** The bio, a paragraph each. */
  readonly bio: readonly string[];
}

/** The two founders (owner 2026-12-07), by first name, without pictures (owner). Mathias's bio: the owner's own words
 *  (with his music: piano since six, other instruments); Stefan's in the same style, from his site secret-sounds.com
 *  ("Secret Sounds") and the owner's account of what each brings. */
export const FOUNDERS: readonly Founder[] = [
  {
    name: 'Mathias',
    role: 'Founder',
    bio: [
      'Mathias Strasser is an Austrian technology entrepreneur and the founder of Casperaki, an AI-powered platform ' +
        'designed to make music creation, performance and education accessible to everyone.',
      'He has spent more than 20 years building technology businesses, including WSD, a financial technology company he ' +
        'founded in 2009, and Scissero, an AI-enabled legal services and technology company serving leading global ' +
        'financial institutions.',
      'With Casperaki, Mathias brings together his experience in artificial intelligence and software development and ' +
        'a lifelong love of music: he has played the piano since the age of six and tried his hand at several other ' +
        'instruments. His ambition is to make it possible for anyone, regardless of musical training or technical ' +
        'ability, to write songs, produce professional-quality music and videos, and develop their musical skills.',
      'He believes technology should expand human creativity, not replace it.',
    ],
  },
  {
    name: 'Stefan',
    role: 'Co-founder',
    bio: [
      'Stefan Moessle is a German-American songwriter and music producer, known as Secret Sounds, and the co-founder of ' +
        'Casperaki.',
      'He has spent more than 20 years writing and producing music. After training in audio engineering at SAE Munich, ' +
        'he worked for eight years as a producer and composer in Jersey City, recording with independent artists from ' +
        'the New York area and writing music for the feature film Blood of Redemption, Lifetime’s Dance Moms and ' +
        'ABC’s The Middle. He has co-written and produced songs for Mia Martina and Ira Losco, and Who We Are, San ' +
        'Marino’s entry for the Eurovision Song Contest 2018.',
      'With Casperaki, Stefan brings his deep know-how in music production: the craft that turns a good idea into a ' +
        'finished, professional-sounding song.',
      'He believes anyone can make great music without first having to master a studio’s software.',
    ],
  },
];

/** Team: the founders and why they made Casperaki. Linked from the start page's bar and footer, public like
 *  For teachers (TeachersPage). */
export function TeamPage() {
  return (
    <div className="landing start-page">
      <SiteHeader />
      <main className="px-5 pb-24 pt-16 sm:px-8">
        <p className="text-[15px] text-white/60">Team</p>
        <h1 className="landing-display mt-3 max-w-[18ch] text-[clamp(36px,4vw,56px)]">The people behind Casperaki.</h1>
        <section aria-labelledby="team-why" className="mt-6 max-w-[60ch]">
          <h2 id="team-why" className="sr-only">Why we made Casperaki</h2>
          <p className="text-[18px] leading-[1.5] text-white/80">
            Mathias brought the technology and a lifelong love of music; Stefan brought deep know-how in music
            production. Together, we believed it was possible to make an app that gives people real creative freedom,
            without tying them down to the details of studio software. Everyone can contribute where they feel creative.
          </p>
          <p className="mt-4 text-[18px] leading-[1.5] text-white/80">
            Pop music used to be great. Let’s bring it back.
          </p>
        </section>
        <ul className="mt-14 grid max-w-[960px] gap-10 sm:grid-cols-2">
          {FOUNDERS.map((f) => (
            <li key={f.name}>
              <h2 className="text-[24px] font-semibold">{f.name}</h2>
              <p className="text-[15px] text-white/60">{f.role}</p>
              {f.bio.map((para) => (
                <p key={para} className="mt-3 max-w-[48ch] text-[16px] leading-[1.55] text-white/80">
                  {para}
                </p>
              ))}
            </li>
          ))}
        </ul>
        <Link to="/" className="mt-14 inline-block text-[16px] text-white/70 underline underline-offset-4 hover:text-white">
          Back to the start page
        </Link>
      </main>
    </div>
  );
}
