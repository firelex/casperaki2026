// casperaki.com's terms for a Casperaki account and its subscription (/account/terms), linked from the sign-up form.
// A short plain-English DRAFT for the owner's lawyer: it invents no legal claims, and what is still to be decided is in
// [brackets]. (Casperaki 64's family terms are casperaki64.com's.)
import { Link } from "react-router-dom";

import { SiteHeader } from "../../layout/SiteHeader";

export function TermsPage() {
  return (
    <div className="landing start-page">
      <SiteHeader />
      <main className="mx-auto max-w-[760px] px-5 pb-24 pt-16 text-[16px] leading-relaxed text-white/80 sm:px-8">
        <p className="sign-in-accent text-[13px] font-semibold uppercase tracking-wide">Draft for the lawyer: not yet in force</p>
        <h1 className="landing-display mt-3 text-[clamp(32px,4vw,48px)]">Casperaki: terms for accounts and subscriptions</h1>

        <h2 className="mt-10 text-[20px] font-semibold text-white">Who we are</h2>
        <p className="mt-2">Casperaki is run by [company name, registered address and company number]. You can write to us at [email address].</p>

        <h2 className="mt-8 text-[20px] font-semibold text-white">Your account</h2>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>You must be 18 or over to have an account.</li>
          <li>Your account is for you. Keep your password to yourself.</li>
          <li>One account works on casperaki.com and on casperaki64.com, with the same email address and password.</li>
          <li>You can delete your account on your account page at any time.</li>
        </ul>

        <h2 className="mt-8 text-[20px] font-semibold text-white">The subscription</h2>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>A Casperaki subscription gives you the Studio, make·music and make·words on casperaki.com.</li>
          <li>It costs £9.99 a month or £79.99 a year. [Whether prices include VAT.]</li>
          <li>You pay by card through Stripe, our payment provider. The subscription renews by itself at the end of each month or year until you cancel it.</li>
          <li>[Any free trial: how long, and that it is given once.]</li>
          <li>A Casperaki 64 subscription also covers make·music and make·words here, but not the Studio.</li>
        </ul>

        <h2 className="mt-8 text-[20px] font-semibold text-white">Cancelling and refunds</h2>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>You can cancel at any time in Manage billing on your account page. The subscription then keeps working until the end of the month or year you have paid for, and is not renewed.</li>
          <li>If a payment fails, Stripe tries the card again for a while; the subscription keeps working meanwhile. If it still fails, the subscription ends.</li>
          <li>Deleting your account cancels your subscription at once. [Whether any part of the period already paid for is refunded.]</li>
          <li>[Your right to cancel within 14 days of subscribing, and how it applies to a service you start using at once: for the lawyer.]</li>
        </ul>

        <h2 className="mt-8 text-[20px] font-semibold text-white">Your songs</h2>
        <p className="mt-2">[Who owns the songs you make, what we may do with them, and what happens to them when you delete your account.]</p>

        <h2 className="mt-8 text-[20px] font-semibold text-white">Changes to these terms</h2>
        <p className="mt-2">[How we tell you about changes, and when they apply.]</p>

        <Link to="/account/signup" className="mt-12 inline-block text-[16px] text-white/70 underline underline-offset-4 hover:text-white">
          Back to sign-up
        </Link>
      </main>
    </div>
  );
}
