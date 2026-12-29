// The page an app account sees instead of a paid program when no subscription covers it (entitlements.make: a Casperaki
// or a Casperaki 64 subscription; the brain answers such calls with 402 subscription_needed:
// apps/brain/src/auth/accounts.ts). The account holder signed in here gets the subscribe buttons; anyone else (a
// child, a login from Casperaki 64 through the MAKE bridge) is told who can subscribe, never prices.
import { useState } from "react";
import { Link } from "react-router-dom";

import { accounts, type Interval } from "../../api/accounts";
import type { MeAccount } from "../../api/auth";
import { useAuth } from "../../auth/AuthContext";
import { AccountShell, LINK, Note, Problem, said } from "./AccountShell";
import { SubscribeButtons } from "./AccountPage";

/** Whether the paid pages are open to this user (no account: the gateway's, demo or OIDC user, who always may). */
export function mayUse(account: MeAccount | undefined): boolean {
  return !account || account.entitlements.make;
}

export function SubscribePage() {
  const { user, signOut } = useAuth();
  return <SubscribeView account={user!.account!} onSignOut={signOut} />;
}

export function SubscribeView({ account, onSignOut }: { account: MeAccount; onSignOut: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const holder = account.via === "accounts" && account.kind === "parent";

  async function pick(i: Interval) {
    setProblem(null);
    setBusy(i);
    try {
      window.location.assign((await accounts.checkout("casperaki", i)).url);
    } catch (err) {
      setProblem(said(err));
      setBusy(null);
    }
  }

  return (
    <AccountShell title="A subscription is needed">
      <div className="mt-6 space-y-5 text-[15px] text-white/75">
        <p>The Studio, make·music and make·words come with a Casperaki subscription.</p>
        {holder ? (
          <>
            <SubscribeButtons busy={busy} onPick={(i) => void pick(i)} />
            <Problem>{problem}</Problem>
            <p className="text-[13px] text-white/60">
              <Link to="/account" className={LINK}>Your account</Link>
            </p>
          </>
        ) : account.kind === "parent" ? (
          <Note>
            Sign in here with your email and password to subscribe: <Link to="/account/signin?return_to=%2Faccount" className={LINK}>sign in</Link>.
          </Note>
        ) : (
          <Note>Ask your parent or carer to subscribe.</Note>
        )}
        {account.via === "accounts" ? (
          <button type="button" className={`text-[13px] text-white/60 ${LINK}`} onClick={onSignOut}>Sign out</button>
        ) : null}
      </div>
    </AccountShell>
  );
}
