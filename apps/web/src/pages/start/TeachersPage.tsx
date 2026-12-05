import { Link } from 'react-router-dom';

/** For teachers: linked from the start page's footer, public like Imprint, Privacy and Terms (LegalPage). Copy: the
 *  owner's, docs/superpowers/specs/2026-12-05-homepage-copy.md. */
export function TeachersPage() {
  return (
    <div className="landing start-page">
      <header className="start-bar" data-solid="true">
        <Link to="/" aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
      </header>
      <main className="px-5 pb-24 pt-32 sm:px-8">
        <p className="text-[15px] text-white/60">For teachers</p>
        <h1 className="landing-display mt-3 max-w-[16ch] text-[clamp(36px,4vw,56px)]">Write a school musical together.</h1>
        <p className="mt-5 max-w-[48ch] text-[18px] leading-[1.5] text-white/80">
          Help your pupils write original songs, arrange them in Casperaki Studio and bring their own musical to the stage.
        </p>
        <Link to="/" className="mt-10 inline-block text-[16px] text-white/70 underline underline-offset-4 hover:text-white">
          Back to the start page
        </Link>
      </main>
    </div>
  );
}
