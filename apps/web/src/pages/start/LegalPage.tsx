import { Link } from 'react-router-dom';

/** Imprint, Privacy and Terms: linked from the start page's footer. Their texts are not written yet, so each says so
 *  plainly (owner 2026-12-05: no invented legal text, no company details). */
export function LegalPage({ title }: { title: 'Imprint' | 'Privacy' | 'Terms' }) {
  return (
    <div className="landing start-page">
      <header className="start-bar" data-solid="true">
        <Link to="/" aria-label="Casperaki start page">
          <img src="/brand/casperaki-logo.svg" alt="Casperaki" width={162} height={19} className="block h-[19px] w-auto" />
        </Link>
      </header>
      <main className="px-5 pb-24 pt-32 sm:px-8">
        <h1 className="landing-display text-[clamp(36px,4vw,56px)]">{title}</h1>
        <p className="mt-5 text-[18px] text-white/80">This page is being prepared.</p>
        <Link to="/" className="mt-10 inline-block text-[16px] text-white/70 underline underline-offset-4 hover:text-white">
          Back to the start page
        </Link>
      </main>
    </div>
  );
}
