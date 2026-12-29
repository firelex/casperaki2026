// casperaki.com's own account pages (pages/account, SignInPage): what each shows, prices only for the account holder,
// and the calls they make through the brain's /api/accounts/.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

// The pages carry the site's header: a visitor who is not signed in.
vi.mock("../src/auth/AuthContext", () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { accounts, tokenFromHash, type AccountState, type Subscription } from "../src/api/accounts";
import type { MeAccount } from "../src/api/auth";
import { defaultBrainClient } from "../src/api/client";
import { accountMenuLinks } from "../src/layout/accountMenuLinks";
import { AccountView, subscriptionWords } from "../src/pages/account/AccountPage";
import { ForgotView, ResetView, SignUpView, VerifyView } from "../src/pages/account/AccountForms";
import { mayUse, SubscribeView } from "../src/pages/account/SubscribePage";
import { TermsPage } from "../src/pages/account/TermsPage";
import { gatewaySignInUrl, SignInView } from "../src/pages/SignInPage";

const html = (el: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, el));
const none = () => undefined;

const STATE: AccountState = {
  login: "f.sam1", name: "Sam Singer", email: "sam@example.com", verified: true, family: false,
  entitlements: { c64: false, casperaki: false, make: false }, trialDays: 0,
  subscriptions: { c64: null, casperaki: null },
};
const SUB: Subscription = { product: "casperaki", interval: "month", status: "active", usable: true, currentPeriodEnd: Date.UTC(2027, 0, 29), cancelAtPeriodEnd: false };
const ACCOUNT: MeAccount = { login: "f.sam1", kind: "parent", via: "accounts", entitlements: { c64: false, casperaki: false, make: false } };

describe("the sign-in page with casperaki.com's own accounts", () => {
  it("offers the account's email and password, sign-up, a forgotten password and the team sign-in", () => {
    const page = html(createElement(SignInView, { demo: false, accounts: true, returnTo: "/studio" }));
    expect(page).toContain('type="password"');
    expect(page).toContain('href="/account/forgot"');
    expect(page).toContain('href="/account/signup"');
    expect(page).toContain(`href="${gatewaySignInUrl("/studio").replaceAll("&", "&amp;")}"`);
    expect(page).not.toContain("demo@example.com");
  });
});

describe("sign-up and the emailed links", () => {
  it("asks for the name, email, a password of 10 or more, the bot check and the terms tick", () => {
    const page = html(createElement(SignUpView, { sentTo: null, error: null, busy: false, onSubmit: none, botCheck: createElement("div", { id: "bot-check" }) }));
    for (const f of ['name="name"', 'name="email"', 'name="password"', 'minLength="10"', 'name="agree"', 'id="bot-check"', 'href="/account/terms"']) expect(page).toContain(f);
    expect(page).toContain("£9.99 a month or £79.99 a year");
  });
  it("then says to check the email", () => {
    const page = html(createElement(SignUpView, { sentTo: "sam@example.com", error: null, busy: false, onSubmit: none, botCheck: null }));
    expect(page).toContain("Check your email");
    expect(page).toContain("sam@example.com");
    expect(page).not.toContain('name="password"');
  });
  it("confirms the email, or says why the link did not work", () => {
    expect(html(createElement(VerifyView, { done: true, error: null }))).toContain("Your email address is confirmed");
    const bad = html(createElement(VerifyView, { done: false, error: "This link has expired (links last 24 hours)." }));
    expect(bad).toContain("This link did not work");
    expect(bad).toContain("expired");
  });
  it("sends a forgotten password's link without saying whether the account exists", () => {
    expect(html(createElement(ForgotView, { sent: false, error: null, busy: false, onSubmit: none, botCheck: null }))).toContain('name="email"');
    expect(html(createElement(ForgotView, { sent: true, error: null, busy: false, onSubmit: none, botCheck: null }))).toContain("If there is an account for that address");
  });
  it("takes a new password twice, and is closed without the link's token", () => {
    const page = html(createElement(ResetView, { done: false, error: null, busy: false, usable: true, onSubmit: none }));
    expect(page).toContain('name="again"');
    expect(html(createElement(ResetView, { done: false, error: "This link is not complete.", busy: false, usable: false, onSubmit: none }))).toContain("disabled");
    expect(html(createElement(ResetView, { done: true, error: null, busy: false, usable: true, onSubmit: none }))).toContain("Password changed");
  });
  it("reads the token after #token= only", () => {
    expect(tokenFromHash("#token=abcDEF123_-abcDEF123_-")).toBe("abcDEF123_-abcDEF123_-");
    expect(tokenFromHash("")).toBeNull();
    expect(tokenFromHash("#token=<script>")).toBeNull();
  });
  it("links the terms, a draft for the lawyer", () => {
    const page = html(createElement(TermsPage));
    expect(page).toContain("Draft for the lawyer");
    expect(page).toContain("£9.99 a month or £79.99 a year");
  });
});

describe("the account page", () => {
  it("without a subscription: the two prices, no billing portal", () => {
    const page = html(createElement(AccountView, { state: STATE, error: null, billing: null, waiting: false, onSignOut: none }));
    expect(page).toContain("£9.99 a month");
    expect(page).toContain("£79.99 a year");
    expect(page).not.toContain(">Manage billing<");
    expect(page).toContain("Delete my account");
    expect(page).toContain("Sign out");
  });
  it("with one: what it is and when it renews, Manage billing, no prices", () => {
    const state = { ...STATE, entitlements: { c64: false, casperaki: true, make: true }, subscriptions: { c64: null, casperaki: SUB } };
    const page = html(createElement(AccountView, { state, error: null, billing: "done", waiting: false, onSignOut: none }));
    expect(page).toContain("Casperaki, monthly: renews on 29 January 2027.");
    expect(page).toContain(">Manage billing<");
    expect(page).not.toContain("£9.99");
    expect(page).toContain("your subscription is on");
  });
  it("says what a cancelled, failing or trial subscription means", () => {
    expect(subscriptionWords({ ...SUB, cancelAtPeriodEnd: true })).toBe("Casperaki, monthly: cancelled, works until 29 January 2027.");
    expect(subscriptionWords({ ...SUB, status: "past_due" })).toMatch(/did not go through/);
    expect(subscriptionWords({ ...SUB, status: "trialing", interval: "year" })).toMatch(/^Casperaki, yearly: free trial until/);
    expect(subscriptionWords({ ...SUB, status: "canceled", usable: false })).toBe("Casperaki: ended (canceled).");
  });
  it("says Checkout was cancelled, and that a family is deleted with the account", () => {
    const page = html(createElement(AccountView, { state: { ...STATE, family: true }, error: null, billing: "cancelled", waiting: false, onSignOut: none }));
    expect(page).toContain("Nothing was charged");
    expect(page).toContain("your children");
  });
});

describe("the subscribe page", () => {
  it("gives the account holder the prices", () => {
    const page = html(createElement(SubscribeView, { account: ACCOUNT, onSignOut: none }));
    expect(page).toContain("A subscription is needed");
    expect(page).toContain("£9.99 a month");
  });
  it("never shows a child, or a login through the MAKE bridge, any price", () => {
    const child = html(createElement(SubscribeView, { account: { ...ACCOUNT, kind: "child", login: "c.brave-otter-07", via: "bridge" }, onSignOut: none }));
    expect(child).toContain("Ask your parent or carer");
    expect(child).not.toContain("£");
    const parent = html(createElement(SubscribeView, { account: { ...ACCOUNT, via: "bridge" }, onSignOut: none }));
    expect(parent).not.toContain("£");
    expect(parent).toContain("/account/signin");
  });
  it("is for app accounts without a subscription that covers MAKE only", () => {
    expect(mayUse(undefined)).toBe(true);
    expect(mayUse(ACCOUNT)).toBe(false);
    expect(mayUse({ ...ACCOUNT, entitlements: { c64: true, casperaki: false, make: true } })).toBe(true);
  });
});

describe("the account menu", () => {
  it("links the holder's account page", () => {
    expect(accountMenuLinks({ isAdmin: false, accountHolder: true })).toEqual([{ label: "Your account", to: "/account" }]);
  });
});

describe("the calls", () => {
  afterEach(() => vi.restoreAllMocks());
  it("go to the brain's /api/accounts/ as the accounts server names them", async () => {
    const seen: Array<[string, string, unknown]> = [];
    vi.spyOn(defaultBrainClient, "post").mockImplementation(async (path: string, body: unknown) => {
      seen.push([path, "POST", body]);
      return { ok: true, url: "https://checkout.example/x" } as never;
    });
    await accounts.signIn("sam@example.com", "pw");
    await accounts.register({ name: "Sam", email: "sam@example.com", password: "a long password", agree: true, turnstile: "t" });
    await accounts.checkout("casperaki", "year");
    await accounts.portal();
    await accounts.deleteAccount("pw");
    expect(seen).toEqual([
      ["/api/accounts/signin", "POST", { name: "sam@example.com", password: "pw" }],
      ["/api/accounts/account/register", "POST", { name: "Sam", email: "sam@example.com", password: "a long password", agree: true, turnstile: "t" }],
      ["/api/accounts/billing/checkout", "POST", { product: "casperaki", interval: "year" }],
      ["/api/accounts/billing/portal", "POST", {}],
      ["/api/accounts/account/delete", "POST", { password: "pw" }],
    ]);
  });
});
