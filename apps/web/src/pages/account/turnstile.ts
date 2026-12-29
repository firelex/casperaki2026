// Cloudflare Turnstile (the check that a visitor is not a robot) on the sign-up and forgotten-password forms, with the
// site key the accounts server gives (GET /api/accounts/public). As casperaki64's pages do it (apps/site/src/schools/
// api.js): the script loaded on demand with an onload callback, the widget rendered explicitly. Never give an element
// the id "turnstile": the browser would make it window.turnstile, hiding Cloudflare's object.
import { useEffect, useRef, useState, type RefObject } from "react";

import { accounts } from "../../api/accounts";

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=casperakiTurnstileReady";

interface TurnstileApi {
  render(box: HTMLElement, opts: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
    casperakiTurnstileReady?: () => void;
  }
}

let loading: Promise<TurnstileApi> | null = null;
function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    window.casperakiTurnstileReady = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error(`Cloudflare's bot check loaded from ${SCRIPT} but did not start.`));
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onerror = () => {
      loading = null;
      reject(new Error(`Cloudflare's bot check could not be loaded from ${SCRIPT}: check your connection and reload the page.`));
    };
    document.head.append(s);
  });
  return loading;
}

export interface Turnstile {
  readonly box: RefObject<HTMLDivElement | null>;
  /** The token once the visitor passed; throws, saying to wait, before. */
  token(): string;
  /** A fresh check after each send (a token works once). */
  reset(): void;
  /** Why the check could not start, if it could not. */
  readonly failed: string | null;
}

export function useTurnstile(): Turnstile {
  const box = useRef<HTMLDivElement | null>(null);
  const token = useRef<string | null>(null);
  const id = useRef<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    (async () => {
      const [{ turnstileSiteKey }, api] = await Promise.all([accounts.public(), load()]);
      if (gone || !box.current) return;
      id.current = api.render(box.current, {
        sitekey: turnstileSiteKey,
        theme: "dark",
        callback: (t: string) => (token.current = t),
        "expired-callback": () => (token.current = null),
        "error-callback": () => (token.current = null),
      });
    })().catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
    return () => {
      gone = true;
      if (id.current && window.turnstile) window.turnstile.remove(id.current);
      id.current = null;
    };
  }, []);
  return {
    box,
    failed,
    token: () => {
      if (!token.current) throw new Error("Wait for the check that you are not a robot (above the button) to finish, then try again.");
      return token.current;
    },
    reset: () => {
      token.current = null;
      if (id.current && window.turnstile) window.turnstile.reset(id.current);
    },
  };
}
