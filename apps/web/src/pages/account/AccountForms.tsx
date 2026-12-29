// casperaki.com's own accounts, the pages before signing in (the accounts are Casperaki 64's accounts server's, reached
// through the brain at /api/accounts/: src/api/accounts.ts):
//   /account/signup   name, email, password, the bot check and the terms tick; then "check your email"
//   /account/verify   the emailed link (#token=...): confirms the email address
//   /account/forgot   email and the bot check; then "if there is an account, we sent a link"
//   /account/reset    the emailed link (#token=...): a new password
// The sign-in itself is SignInPage (/account/signin and /sign-in).
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { accounts, tokenFromHash } from "../../api/accounts";
import { AccountShell, BUTTON, FIELD, Field, LINK, Note, Problem, said } from "./AccountShell";
import { useTurnstile } from "./turnstile";

const SIGN_IN = "/account/signin";

export function SignUpPage() {
  const check = useTurnstile();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError(null);
    setBusy(true);
    try {
      const email = String(data.get("email")).trim();
      await accounts.register({
        name: String(data.get("name")).trim(),
        email,
        password: String(data.get("password")),
        agree: data.get("agree") === "on",
        turnstile: check.token(),
      });
      setSentTo(email);
    } catch (err) {
      setError(said(err));
      check.reset();
    } finally {
      setBusy(false);
    }
  }

  return <SignUpView sentTo={sentTo} error={error ?? check.failed} busy={busy} onSubmit={submit} botCheck={<div ref={check.box} className="min-h-[65px]" />} />;
}

export function SignUpView({ sentTo, error, busy, onSubmit, botCheck }: {
  sentTo: string | null;
  error: string | null;
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  botCheck: React.ReactNode;
}) {
  if (sentTo) {
    return (
      <AccountShell title="Check your email">
        <div className="mt-6 space-y-4">
          <Note>
            We have sent a link to <span className="font-semibold text-white">{sentTo}</span>. Open it to confirm your
            address, then sign in. The link lasts 24 hours.
          </Note>
          <p className="text-[13px] text-white/60">
            Nothing there? Look in your spam folder. <Link to={SIGN_IN} className={LINK}>Sign in</Link>
          </p>
        </div>
      </AccountShell>
    );
  }
  return (
    <AccountShell
      title="Create your account"
      lead={<p>Write, arrange and mix your songs in the Studio, with make·music and make·words. £9.99 a month or £79.99 a year, after you sign up.</p>}
    >
      <form onSubmit={onSubmit} className="mt-8 space-y-4">
        <Field label="Your name">
          <input name="name" autoComplete="name" maxLength={100} required className={FIELD} />
        </Field>
        <Field label="Your email address" hint="We send a link to confirm it.">
          <input type="email" name="email" autoComplete="email" maxLength={200} required className={FIELD} />
        </Field>
        <Field label="Choose a password" hint="At least 10 characters. A few words together is good.">
          <input type="password" name="password" autoComplete="new-password" minLength={10} required className={FIELD} />
        </Field>
        <label className="flex items-start gap-3 text-[13px] text-white/75">
          <input type="checkbox" name="agree" required className="mt-0.5 h-4 w-4 accent-[#ff2e88]" />
          <span>
            I am 18 or over, and I agree to the{" "}
            <a href="/account/terms" target="_blank" rel="noreferrer" className={LINK}>terms</a>.
          </span>
        </label>
        {botCheck}
        <Problem>{error}</Problem>
        <button type="submit" disabled={busy} className={BUTTON}>
          {busy ? "Creating…" : "Create account"}
        </button>
      </form>
      <p className="mt-6 text-[13px] text-white/60">
        Already have an account, or a Casperaki 64 family? <Link to={SIGN_IN} className={LINK}>Sign in</Link> with the same email and password.
      </p>
    </AccountShell>
  );
}

/** An emailed link's page: the token from the address's #token=, once. */
function useToken(): string | null {
  const [token] = useState(() => tokenFromHash(window.location.hash));
  return token;
}

/** A token is good once: the confirmation is asked once per page load, however often the effect runs (React's strict
 *  mode runs it twice in development). */
const verifying = new Map<string, Promise<unknown>>();

export function VerifyPage() {
  const token = useToken();
  const [state, setState] = useState<{ done: boolean; error: string | null }>({ done: false, error: token ? null : "This link is not complete. Open it again from the email." });
  useEffect(() => {
    if (!token) return;
    if (!verifying.has(token)) verifying.set(token, accounts.verify(token));
    verifying.get(token)!.then(
      () => setState({ done: true, error: null }),
      (err: unknown) => setState({ done: false, error: said(err) }),
    );
  }, [token]);
  return <VerifyView {...state} />;
}

export function VerifyView({ done, error }: { done: boolean; error: string | null }) {
  return (
    <AccountShell title={done ? "Email confirmed" : error ? "This link did not work" : "Confirming…"}>
      <div className="mt-6 space-y-4">
        {done ? <Note>Your email address is confirmed. Sign in with it and your password.</Note> : null}
        <Problem>{error}</Problem>
        {done || error ? (
          <Link to={SIGN_IN} className={BUTTON}>
            Sign in
          </Link>
        ) : null}
      </div>
    </AccountShell>
  );
}

export function ForgotPage() {
  const check = useTurnstile();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError(null);
    setBusy(true);
    try {
      await accounts.forgot(String(data.get("email")).trim(), check.token());
      setSent(true);
    } catch (err) {
      setError(said(err));
      check.reset();
    } finally {
      setBusy(false);
    }
  }
  return <ForgotView sent={sent} error={error ?? check.failed} busy={busy} onSubmit={submit} botCheck={<div ref={check.box} className="min-h-[65px]" />} />;
}

export function ForgotView({ sent, error, busy, onSubmit, botCheck }: {
  sent: boolean;
  error: string | null;
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  botCheck: React.ReactNode;
}) {
  return (
    <AccountShell title="Forgotten your password?" lead={sent ? undefined : <p>We email you a link to choose a new one.</p>}>
      {sent ? (
        <div className="mt-6">
          <Note>If there is an account for that address, we have sent it a link. It lasts one hour.</Note>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-8 space-y-4">
          <Field label="Your email address">
            <input type="email" name="email" autoComplete="email" maxLength={200} required className={FIELD} />
          </Field>
          {botCheck}
          <Problem>{error}</Problem>
          <button type="submit" disabled={busy} className={BUTTON}>
            {busy ? "Sending…" : "Send the link"}
          </button>
        </form>
      )}
      <p className="mt-6 text-[13px] text-white/60">
        <Link to={SIGN_IN} className={LINK}>Back to sign in</Link>
      </p>
    </AccountShell>
  );
}

export function ResetPage() {
  const token = useToken();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : "This link is not complete. Open it again from the email.");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const password = String(data.get("password"));
    if (password !== String(data.get("again"))) return setError("The two passwords are not the same.");
    setError(null);
    setBusy(true);
    try {
      await accounts.reset(token!, password);
      setDone(true);
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }
  return <ResetView done={done} error={error} busy={busy} usable={token !== null} onSubmit={submit} />;
}

export function ResetView({ done, error, busy, usable, onSubmit }: {
  done: boolean;
  error: string | null;
  busy: boolean;
  usable: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <AccountShell title={done ? "Password changed" : "Choose a new password"}>
      {done ? (
        <div className="mt-6 space-y-4">
          <Note>Your password is changed, and you are signed out everywhere. Sign in with the new one.</Note>
          <Link to={SIGN_IN} className={BUTTON}>Sign in</Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-8 space-y-4">
          <Field label="New password" hint="At least 10 characters.">
            <input type="password" name="password" autoComplete="new-password" minLength={10} required className={FIELD} disabled={!usable} />
          </Field>
          <Field label="The same again">
            <input type="password" name="again" autoComplete="new-password" minLength={10} required className={FIELD} disabled={!usable} />
          </Field>
          <Problem>{error}</Problem>
          <button type="submit" disabled={busy || !usable} className={BUTTON}>
            {busy ? "Saving…" : "Save the new password"}
          </button>
        </form>
      )}
    </AccountShell>
  );
}
