// casperaki.com's account page (/account): the account, its subscription (Subscribe through Stripe Checkout, Manage
// billing through Stripe's portal), sign out and delete. Only an account holder's (a parent's) own session sees prices
// or billing: a child, a pupil or a teacher, or a login that came from Casperaki 64 through the MAKE bridge, sees a
// short page without them. Back from Checkout (?billing=done) the page asks the account again until the webhook has
// made the subscription usable (the return itself is never trusted).
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { accounts, PRICES, type AccountState, type Interval, type Subscription } from "../../api/accounts";
import { useAuth } from "../../auth/AuthContext";
import { AccountShell, BUTTON, FIELD, Field, LINK, Note, Problem, QUIET, said } from "./AccountShell";

/** How long the page waits for the webhook after Checkout before saying so. */
const WAIT_MS = 30_000;

const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** One subscription in words. */
export function subscriptionWords(s: Subscription): string {
  const what = s.product === "casperaki" ? "Casperaki" : "Casperaki 64";
  const every = s.interval === "month" ? "monthly" : "yearly";
  if (!s.usable) return `${what}: ended (${s.status.replace(/_/gu, " ")}).`;
  if (s.status === "past_due") return `${what}, ${every}: the last payment did not go through. Stripe will try the card again; update it in Manage billing.`;
  if (s.status === "trialing") return `${what}, ${every}: free trial until ${day(s.currentPeriodEnd)}.`;
  return s.cancelAtPeriodEnd
    ? `${what}, ${every}: cancelled, works until ${day(s.currentPeriodEnd)}.`
    : `${what}, ${every}: renews on ${day(s.currentPeriodEnd)}.`;
}

export function AccountPage() {
  const { user } = useAuth();
  const a = user?.account;
  if (!a || a.via !== "accounts" || a.kind !== "parent") return <NotTheHolder bridge={a?.via === "bridge"} />;
  return <HolderPage />;
}

function NotTheHolder({ bridge }: { bridge: boolean }) {
  return (
    <AccountShell title="Your account">
      <div className="mt-6 space-y-4">
        <Note>
          {bridge
            ? "You opened Casperaki from Casperaki 64. Your account is looked after there."
            : "This page is for the person who holds the account."}
        </Note>
        <Link to="/make" className={QUIET}>Go to MAKE</Link>
      </div>
    </AccountShell>
  );
}

function HolderPage() {
  const { signOut } = useAuth();
  const billing = new URLSearchParams(window.location.search).get("billing");
  const [state, setState] = useState<AccountState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(billing === "done");

  const load = useCallback(() => accounts.account().then(setState, (err: unknown) => setError(said(err))), []);
  useEffect(() => {
    void load();
  }, [load]);
  // After Checkout: ask again every two seconds until the subscription is usable (the webhook decides).
  useEffect(() => {
    if (!waiting) return;
    if (state?.entitlements.make) {
      setWaiting(false);
      return;
    }
    const started = Date.now();
    const t = setInterval(() => {
      if (Date.now() - started > WAIT_MS) {
        clearInterval(t);
        setWaiting(false);
        setError("Stripe has not yet told us about the payment. Reload this page in a minute; if it still says nothing, write to us.");
        return;
      }
      void accounts.account().then((s) => {
        setState(s);
        if (s.entitlements.make) {
          clearInterval(t);
          setWaiting(false);
        }
      }, (err: unknown) => setError(said(err)));
    }, 2000);
    return () => clearInterval(t);
  }, [waiting, state?.entitlements.casperaki]);

  return <AccountView state={state} error={error} billing={billing} waiting={waiting} onSignOut={signOut} />;
}

export function AccountView({ state, error, billing, waiting, onSignOut }: {
  state: AccountState | null;
  error: string | null;
  billing: string | null;
  waiting: boolean;
  onSignOut: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function go(what: string, f: () => Promise<{ url: string }>) {
    setProblem(null);
    setBusy(what);
    try {
      window.location.assign((await f()).url);
    } catch (err) {
      setProblem(said(err));
      setBusy(null);
    }
  }
  async function resend() {
    setProblem(null);
    try {
      await accounts.resend();
      setNotice("We have sent the link again.");
    } catch (err) {
      setProblem(said(err));
    }
  }
  async function remove(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setProblem(null);
    setBusy("delete");
    try {
      await accounts.deleteAccount(password);
      window.location.assign("/");
    } catch (err) {
      setProblem(said(err));
      setBusy(null);
    }
  }

  if (!state) {
    return (
      <AccountShell title="Your account" wide>
        <div className="mt-6">{error ? <Problem>{error}</Problem> : <p className="text-white/60">Loading…</p>}</div>
      </AccountShell>
    );
  }
  const subs = [state.subscriptions.casperaki, state.subscriptions.c64].filter((s): s is Subscription => s !== null);
  return (
    <AccountShell title="Your account" wide lead={<p>{state.name} · {state.email}</p>}>
      <div className="mt-6 space-y-6">
        {billing === "cancelled" ? <Note>Checkout was cancelled. Nothing was charged.</Note> : null}
        {billing === "done" && waiting ? <Note>Thank you. We are waiting for Stripe to confirm the payment…</Note> : null}
        {state.entitlements.make ? (
          <div className="space-y-3">
            {billing === "done" && !waiting ? <Note>Thank you: your subscription is on.</Note> : null}
            {/* A page load of its own, so the app asks the brain afresh what this account may use. */}
            <a href="/studio" className={BUTTON}>Open the Studio</a>
          </div>
        ) : null}
        {!state.verified ? (
          <Note>
            Please confirm your email address: we sent you a link.{" "}
            <button type="button" className={`sign-in-accent ${LINK}`} onClick={() => void resend()}>Send it again</button>
          </Note>
        ) : null}
        {notice ? <Note>{notice}</Note> : null}

        <section className="space-y-3">
          <h2 className="text-[17px] font-semibold text-white">Subscription</h2>
          {subs.length ? (
            <ul className="space-y-1 text-[14px] text-white/80">
              {subs.map((s) => <li key={s.product}>{subscriptionWords(s)}</li>)}
            </ul>
          ) : (
            <p className="text-[14px] text-white/70">You have no subscription yet.</p>
          )}
          {state.entitlements.c64 && !state.entitlements.casperaki ? (
            <p className="text-[13px] text-white/60">Your Casperaki 64 subscription covers make·music and make·words here.</p>
          ) : null}
          {!state.entitlements.make && !waiting ? (
            <SubscribeButtons trialDays={state.trialDays} busy={busy} onPick={(i) => void go(i, () => accounts.checkout("casperaki", i))} />
          ) : null}
          {subs.length ? (
            <button type="button" disabled={busy !== null} className={QUIET} onClick={() => void go("portal", accounts.portal)}>
              {busy === "portal" ? "Opening…" : "Manage billing"}
            </button>
          ) : null}
        </section>

        <Problem>{problem ?? error}</Problem>

        <section className="space-y-3 border-t border-white/[0.1] pt-6">
          <button type="button" className={QUIET} onClick={onSignOut}>Sign out</button>
        </section>

        <details className="border-t border-white/[0.1] pt-6 text-[14px] text-white/75">
          <summary className="cursor-pointer text-white/70">Delete my account</summary>
          <form onSubmit={(e) => void remove(e)} className="mt-4 space-y-4">
            <p>
              This deletes your account and cancels any subscription at once.
              {state.family ? " Your Casperaki 64 family is the same account: it is deleted too, with your children's accounts." : ""}
            </p>
            <Field label="Your password">
              <input type="password" name="password" autoComplete="current-password" required className={FIELD} />
            </Field>
            <button type="submit" disabled={busy !== null} className={BUTTON}>
              {busy === "delete" ? "Deleting…" : "Delete my account"}
            </button>
          </form>
        </details>
      </div>
    </AccountShell>
  );
}

/** The two ways to subscribe to Casperaki (Stripe Checkout). */
/** `trialDays`: the free trial the account would get (from /api/accounts/account), when known. */
export function SubscribeButtons({ trialDays, busy, onPick }: { trialDays?: number; busy: string | null; onPick: (i: Interval) => void }) {
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {(["month", "year"] as const).map((i) => (
          <button key={i} type="button" disabled={busy !== null} className={i === "month" ? BUTTON : QUIET} onClick={() => onPick(i)}>
            {busy === i ? "Opening…" : PRICES[i]}
          </button>
        ))}
      </div>
      {trialDays !== undefined && trialDays > 0 ? <p className="text-[13px] text-white/60">The first {trialDays} days are free.</p> : null}
      <p className="text-[12px] text-white/50">You pay through Stripe. Cancel whenever you like in Manage billing.</p>
    </div>
  );
}
