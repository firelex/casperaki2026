// The sign-in page: the demo account only for visitors the brain offers it to (gateway logins, BRAIN_DEMO_LOGIN=
// gateway); everyone else gets a link to the team sign-in, which comes back here.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

// The pages carry the site's header: a visitor who is not signed in.
vi.mock("../src/auth/AuthContext", () => ({ useAuth: () => ({ user: null, signIn: () => undefined, signOut: async () => undefined }) }));

import { gatewaySignInUrl, SignInView } from "../src/pages/SignInPage";

describe("the sign-in page", () => {
  it("offers the demo account when the brain does", () => {
    const page = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(SignInView, { demo: true, returnTo: "/studio" })),
    );
    expect(page).toContain("demo@example.com");
    expect(page).toContain('type="password"');
  });

  it("shows neither the demo account nor its form to other visitors, only the team sign-in", () => {
    const page = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(SignInView, { demo: false, returnTo: "/studio" })),
    );
    expect(page).not.toContain("demo@example.com");
    expect(page).not.toContain("demo123");
    expect(page).not.toContain('type="password"');
    expect(page).toContain(
      `href="${gatewaySignInUrl("/studio").replaceAll("&", "&amp;")}"`,
    );
  });

  it("the team sign-in comes back to this page with the same return address", () => {
    expect(gatewaySignInUrl("/studio")).toBe(
      `/_gateway/login?next=${encodeURIComponent("/sign-in?return_to=%2Fstudio")}`,
    );
  });
});
