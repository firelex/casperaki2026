import { Link } from 'react-router-dom';

interface Founder {
  readonly name: string;
  readonly role: string;
  readonly image: string;
  readonly bio: string;
  /** The founder's own site, where the bio and picture come from. */
  readonly site: { readonly label: string; readonly href: string };
}

/** The two founders (owner 2026-12-07). Bios from their own sites: ohpair-official.com (Mathias) and
 *  secret-sounds.com (Stefan, "Secret Sounds"; his picture: LinkedIn). Both pictures framed and graded alike by
 *  ~/casperaki-data/team/match.py (sources there). */
export const FOUNDERS: readonly Founder[] = [
  {
    name: 'Mathias Strasser',
    role: 'Co-founder',
    image: '/start/team/mathias-strasser.webp',
    bio:
      'Austrian, raised in Frankfurt, based in London. Tech founder, lawyer and hobby rapper. Mathias co-wrote San ' +
      'Marino’s entry for Eurovision 2018, once managed DSDS finalist Monika Ivkic, and raps and writes for the band ' +
      'Oh Pair!',
    site: { label: 'Oh Pair!', href: 'https://www.ohpair-official.com/' },
  },
  {
    name: 'Stefan Moessle',
    role: 'Co-founder',
    image: '/start/team/stefan-moessle.webp',
    bio:
      'German-American songwriter and producer, known as Secret Sounds. After training at SAE Munich, Stefan spent ' +
      'eight years producing in Jersey City for New York artists, with music for the film Blood of Redemption, ' +
      'Lifetime’s Dance Moms and ABC’s The Middle. He has written and produced for Mia Martina and Ira Losco, and ' +
      'co-wrote and produced Who We Are, San Marino’s entry for Eurovision 2018.',
    site: { label: 'Secret Sounds', href: 'https://secret-sounds.com/' },
  },
];

/** Team: the founders and why they made Casperaki. Linked from the start page's bar and footer, public like
 *  For teachers (TeachersPage). */
export function TeamPage() {
  return (
    <div className="landing start-page">
      <header className="start-bar" data-solid="true">
        <Link to="/" aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
      </header>
      <main className="px-5 pb-24 pt-32 sm:px-8">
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
              <img src={f.image} alt={f.name} width={450} height={600} className="block aspect-[3/4] w-full max-w-[420px] object-cover" />
              <h2 className="mt-5 text-[24px] font-semibold">{f.name}</h2>
              <p className="text-[15px] text-white/60">{f.role}</p>
              <p className="mt-3 max-w-[48ch] text-[16px] leading-[1.55] text-white/80">{f.bio}</p>
              <a href={f.site.href} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[15px] text-white/70 underline underline-offset-4 hover:text-white">
                {f.site.label}
              </a>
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
