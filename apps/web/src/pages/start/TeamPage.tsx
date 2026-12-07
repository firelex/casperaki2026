import { Link } from 'react-router-dom';

import { SiteHeader } from '../../layout/SiteHeader';

interface Founder {
  readonly name: string;
  readonly role: string;
  /** The bio, a paragraph each. */
  readonly bio: readonly string[];
}

/** The two founders (owner 2026-12-07), by first name, without pictures (owner). Mathias's bio: the owner's own words;
 *  Stefan's: from his site, secret-sounds.com ("Secret Sounds"). */
export const FOUNDERS: readonly Founder[] = [
  {
    name: 'Mathias',
    role: 'Co-founder',
    bio: [
      'Mathias Strasser is an Austrian technology entrepreneur and the founder of Casperaki, an AI-powered platform ' +
        'designed to make music creation, performance and education accessible to everyone.',
      'He has spent more than 20 years building technology businesses, including WSD, a financial technology company he ' +
        'founded in 2009, and Scissero, an AI-enabled legal services and technology company serving leading global ' +
        'financial institutions.',
      'With Casperaki, Mathias is bringing his experience in artificial intelligence and software development to the ' +
        'creative industries. His ambition is to make it possible for anyone, regardless of musical training or ' +
        'technical ability, to write songs, produce professional-quality music and videos, and develop their musical ' +
        'skills.',
      'He believes technology should expand human creativity, not replace it.',
    ],
  },
  {
    name: 'Stefan',
    role: 'Co-founder',
    bio: [
      'German-American songwriter and producer, known as Secret Sounds. After training at SAE Munich, Stefan spent ' +
        'eight years producing in Jersey City for New York artists, with music for the film Blood of Redemption, ' +
        'Lifetime’s Dance Moms and ABC’s The Middle. He has written and produced for Mia Martina and Ira Losco, and ' +
        'co-wrote and produced Who We Are, San Marino’s entry for Eurovision 2018.',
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
        <h1 className="landing-display mt-3 max-w-[18ch] text-[clamp(36px,4vw,56px)]">The songwriters behind Casperaki.</h1>
        <section aria-labelledby="team-why" className="mt-6 max-w-[60ch]">
          <h2 id="team-why" className="sr-only">Why we made Casperaki</h2>
          <p className="text-[18px] leading-[1.5] text-white/80">
            We both co-wrote San Marino’s 2018 Eurovision song, and we have spent years writing and producing pop songs
            for other artists. We know how much craft goes into a great pop song, and how few people ever get to learn it.
          </p>
          <p className="mt-4 text-[18px] leading-[1.5] text-white/80">
            We made Casperaki so that anyone, from a pupil in a school music room to a first-time songwriter at home, can
            learn that craft, write songs of their own and hear them come to life. Pop music used to be great. Let’s
            bring it back.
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
