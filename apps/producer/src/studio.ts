// A Studio session for the AI producer: headless Chromium on the real Studio served by the brain, signed in with the
// demo account, with the producer bridge switched on (the page's session flag, set before the app loads) so the
// producer can read the song and record the page's audio (apps/web/src/producer/bridge.ts).

import puppeteer, { type Browser, type Page } from 'puppeteer-core';

import type { ProducerSnapshot } from '../../web/src/producer/bridge';
import type { ProducerConfig } from './config.js';

export interface Studio {
  readonly page: Page;
  snapshot(): Promise<ProducerSnapshot>;
  /** Waits until no edit is being applied or rendered (the bridge's `settling` is false); throws after `timeoutMs`. */
  waitSettled(timeoutMs: number): Promise<void>;
  /** Opens the song (its address id) in the Studio's Song tab and waits until the bridge reports it open. */
  openSong(songId: string): Promise<void>;
  close(): Promise<void>;
}

// The demo account (apps/brain/src/auth/demoAuth.ts DEMO_CREDENTIALS).
export const DEMO_LOGIN = { email: 'demo@example.com', password: 'demo123' };
// The gateway names a signed-in visitor with this header; the live brain (BRAIN_DEMO_LOGIN=gateway) offers the demo
// account only to such visitors. Sent on every request to the brain (the page's, brainClient's, the voice downloads).
export const GATEWAY_HEADER = { 'x-gateway-login': 'producer' };
const PRODUCER_FLAG = 'casperakiProducer';
const OPEN_SONG_TIMEOUT_MS = 60_000;
const POLL_MS = 200;
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

const CHROME_ARGS = [
  // The Studio's player starts its AudioContext without a click from a person.
  '--autoplay-policy=no-user-gesture-required',
  '--no-sandbox',
  '--hide-scrollbars',
  '--window-size=1920,1080',
  // A headless page counts as hidden: keep its timers, rendering and media running at full speed.
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-media-suspend',
];

// What the bridge says while the Studio is still loading the song (bridge.ts buildSnapshot); anything else is an error.
const LOADING = [/no song is open in the Studio/, /has not loaded its tasks yet/, /The Studio has no producer bridge yet/];

async function readSnapshot(page: Page): Promise<ProducerSnapshot> {
  return page.evaluate(() => {
    const bridge = window.__casperakiProducer;
    if (!bridge) throw new Error('The Studio has no producer bridge yet');
    return bridge.snapshot();
  });
}

async function signIn(page: Page, brainUrl: string): Promise<void> {
  await page.goto(new URL('/sign-in', brainUrl).href, { waitUntil: 'domcontentloaded' });
  const res = await page.evaluate(async (login) => {
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(login),
    });
    return { status: r.status, body: await r.text() };
  }, DEMO_LOGIN);
  if (res.status !== 200) throw new Error(`The demo sign-in at ${brainUrl} answered ${res.status}: ${res.body}`);
}

export async function openStudio(cfg: ProducerConfig, opts: { songId?: string; headless: true }): Promise<Studio> {
  const browser: Browser = await puppeteer.launch({
    executablePath: cfg.chromePath,
    headless: opts.headless,
    args: CHROME_ARGS,
    defaultViewport: { width: 1920, height: 1080 },
  });
  // Any failure while setting up closes the browser (a headless Chrome left running would keep the process alive) and
  // is rethrown.
  try {
    const page = await browser.newPage();
    // The page's own errors go to the producer's log, so a failing Studio is visible.
    page.on('pageerror', (err) => console.error(`[studio page error] ${err instanceof Error ? err.message : String(err)}`));
    await page.setViewport({ width: 1920, height: 1080 });
    await page.setExtraHTTPHeaders(GATEWAY_HEADER);
    await page.evaluateOnNewDocument((flag) => window.sessionStorage.setItem(flag, '1'), PRODUCER_FLAG);
    await signIn(page, cfg.brainUrl);

    const studio: Studio = {
      page,
      snapshot: () => readSnapshot(page),
      async waitSettled(timeoutMs) {
        // A click that opens another song (New song, Open) reloads the Studio: while it loads, the bridge says so
        // (LOADING) and the wait goes on; any other error is thrown.
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          let waiting: string;
          try {
            if (!(await readSnapshot(page)).settling) return;
            waiting = 'the Studio is still settling';
          } catch (err) {
            const msg = messageOf(err);
            if (!LOADING.some((re) => re.test(msg))) throw err;
            waiting = msg;
          }
          if (Date.now() > deadline) throw new Error(`The Studio did not settle within ${timeoutMs} ms (last: ${waiting})`);
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      },
      async openSong(songId) {
        await page.goto(new URL(`/editor/${encodeURIComponent(songId)}/timeline`, cfg.brainUrl).href, { waitUntil: 'domcontentloaded' });
        const deadline = Date.now() + OPEN_SONG_TIMEOUT_MS;
        for (;;) {
          let waiting: string;
          try {
            const snap = await readSnapshot(page);
            if (snap.songId === songId) return;
            waiting = `the Studio has song ${snap.songId} open`;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!LOADING.some((re) => re.test(msg))) throw err;
            waiting = msg;
          }
          if (Date.now() > deadline) throw new Error(`Song ${songId} did not open within ${OPEN_SONG_TIMEOUT_MS} ms (last: ${waiting})`);
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      },
      close: () => browser.close(),
    };
    if (opts.songId !== undefined) await studio.openSong(opts.songId);
    return studio;
  } catch (err) {
    try {
      await browser.close();
    } catch (closeError) {
      throw new Error(`${messageOf(err)} (and closing the browser failed: ${messageOf(closeError)})`, { cause: err });
    }
    throw err;
  }
}
