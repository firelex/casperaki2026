// The look of casperaki.com's account pages (sign in, sign up, the emailed links, the account, the subscribe page):
// the landing page's neon studio photo behind a dark glass card, as the sign-in page has had it.
import "@fontsource-variable/archivo/wdth.css";
import type { ReactNode } from "react";

import { SiteHeader } from "../../layout/SiteHeader";

export const FIELD =
  "sign-in-field h-12 w-full rounded-[10px] border border-white/[0.14] bg-black/30 px-4 text-[15px] text-white outline-none placeholder:text-white/30";
export const BUTTON = "landing-btn sign-in-btn w-full disabled:opacity-60";
export const QUIET = "landing-btn landing-btn-quiet w-full disabled:opacity-60";
export const LINK = "underline decoration-white/30 underline-offset-4 hover:decoration-white";

/** The page: the photo, the site's header and the card with its heading and lead. */
export function AccountShell({ title, lead, wide = false, children }: { title: string; lead?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <div className="landing relative isolate flex min-h-full flex-col overflow-hidden">
      <picture>
        <source
          media="(max-width: 767px)"
          srcSet="/landing/studio-portrait-750.webp 750w, /landing/studio-portrait.webp 1122w"
          sizes="100vw"
        />
        <img
          src="/landing/studio-wide.webp"
          srcSet="/landing/studio-wide-1100.webp 1100w, /landing/studio-wide.webp 1774w"
          sizes="100vw"
          alt=""
          className="absolute inset-0 -z-10 h-full w-full object-cover"
        />
      </picture>
      <div className="sign-in-shade absolute inset-0 -z-10" aria-hidden="true" />

      <SiteHeader />

      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className={`sign-in-card w-full ${wide ? "max-w-[560px]" : "max-w-[420px]"} rounded-[20px] p-6 sm:p-8`}>
          <h1 className="landing-heading">{title}</h1>
          {lead ? <div className="mt-3 text-[15px] text-white/65">{lead}</div> : null}
          {children}
        </div>
      </main>
    </div>
  );
}

/** A labelled field. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-white/75">{label}</span>
      {children}
      {hint ? <small className="mt-1 block text-[12px] text-white/50">{hint}</small> : null}
    </label>
  );
}

/** What went wrong, in the accent colour. */
export function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <p className="sign-in-accent text-[13px]" role="alert">
      {children}
    </p>
  ) : null;
}

/** A quiet box for a note (sent, done, a draft). */
export function Note({ children }: { children: ReactNode }) {
  return <div className="rounded-[12px] border border-white/[0.1] bg-black/25 p-4 text-[14px] text-white/80">{children}</div>;
}

/** The message of an error from the brain or the accounts server. */
export function said(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Only a same-site path; anything else is `whenNone`. */
export function samePath(back: string | null, whenNone = "/studio"): string {
  return back && back.startsWith("/") && !back.startsWith("//") && !back.includes("\\") ? back : whenNone;
}
