// The sign-in page (/sign-in, where the brain's GET /api/auth/login sends a visitor with ?return_to=, and
// /account/signin, where the accounts server's emails point). What it offers depends on the brain (GET /api/auth/ways):
//   - the demo account, to the visitors the brain offers it to (BRAIN_DEMO_LOGIN=gateway: the gateway's own logins);
//   - otherwise, with casperaki.com's own accounts (BRAIN_ACCOUNTS=1), the account's email and password (a Casperaki
//     account, or a Casperaki 64 family's parent: the same email and password), with sign-up and a forgotten password;
//   - and always the gateway's team sign-in for the Casperaki team's existing logins, which comes back here.
// A successful sign-in sets its cookie, and the page reloads at the return address.
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { accounts } from "../api/accounts";
import { auth } from "../api/auth";
import { BrainError } from "../api/client";
import { AccountShell, BUTTON, FIELD, Field, LINK, Problem, QUIET, said, samePath } from "./account/AccountShell";

const DEMO = { email: "demo@example.com", password: "demo123" };

/** The gateway's sign-in for Casperaki's team logins, coming back to this page with the same return address. */
export function gatewaySignInUrl(returnTo: string): string {
  return `/_gateway/login?next=${encodeURIComponent(`/sign-in?return_to=${encodeURIComponent(returnTo)}`)}`;
}

export function SignInPage() {
  const returnTo = samePath(new URLSearchParams(window.location.search).get("return_to"), "/studio");
  const [ways, setWays] = useState<{ demo: boolean; accounts: boolean } | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    auth.ways().then(setWays, (err: unknown) => setFailed(`Sign-in is not available: ${said(err)}`));
  }, []);
  return <SignInView demo={ways?.demo} accounts={ways?.accounts ?? false} returnTo={returnTo} failed={failed} />;
}

/** The page itself: the demo form when offered, else the account form (with accounts) and the team sign-in link;
 *  nothing while the brain is asked. */
export function SignInView({
  demo,
  accounts: withAccounts = false,
  returnTo,
  failed = null,
}: {
  demo: boolean | undefined;
  accounts?: boolean;
  returnTo: string;
  failed?: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (demo) await auth.demoLogin(email, password);
      else await accounts.signIn(email.trim(), password);
      window.location.href = returnTo;
    } catch (err) {
      setError(
        demo && err instanceof BrainError && err.status === 401 ? "Wrong email or password." : `Sign-in failed: ${said(err)}`,
      );
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={submit} className="mt-8 space-y-4">
      <Field label="Email">
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={FIELD} />
      </Field>
      <Field label="Password">
        <input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={FIELD}
        />
      </Field>
      <Problem>{error}</Problem>
      <button type="submit" disabled={busy} className={BUTTON}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );

  const team = (
    <a href={gatewaySignInUrl(returnTo)} className={withAccounts ? QUIET : BUTTON}>
      Team sign-in
    </a>
  );

  return (
    <AccountShell title="Sign in" lead={<p>Write, arrange and mix your songs.</p>}>
      {failed ? (
        <div className="mt-8">
          <Problem>{failed}</Problem>
        </div>
      ) : demo ? (
        <>
          {form}
          <div className="mt-6 rounded-[12px] border border-white/[0.1] bg-black/25 p-4 text-[13px]">
            <div className="font-semibold text-white">Demo access</div>
            <div className="mt-1 text-white/65">
              Email <span className="font-mono text-white">{DEMO.email}</span>, password{" "}
              <span className="font-mono text-white">{DEMO.password}</span>
            </div>
            <button
              type="button"
              className="sign-in-accent mt-2 hover:underline"
              onClick={() => {
                setEmail(DEMO.email);
                setPassword(DEMO.password);
              }}
            >
              Fill in for me
            </button>
          </div>
        </>
      ) : demo === false && withAccounts ? (
        <>
          {form}
          <div className="mt-4 flex flex-wrap justify-between gap-2 text-[13px] text-white/65">
            <Link to="/account/forgot" className={LINK}>Forgotten your password?</Link>
            <Link to="/account/signup" className={LINK}>Create an account</Link>
          </div>
          <p className="mt-4 text-[13px] text-white/55">A Casperaki 64 family? Sign in with the parent's email and password.</p>
          <div className="mt-6 space-y-2 border-t border-white/[0.1] pt-6 text-[13px] text-white/60">
            <p>On the Casperaki team?</p>
            {team}
          </div>
        </>
      ) : demo === false ? (
        <div className="mt-8 space-y-4 text-[15px] text-white/75">
          <p>The Studio is open to the Casperaki team for now.</p>
          {team}
          <p className="text-[13px] text-white/60">
            Meanwhile, listen to our artists on{" "}
            <a href="/showcase" className={LINK}>Showcase</a>.
          </p>
        </div>
      ) : null}
    </AccountShell>
  );
}
