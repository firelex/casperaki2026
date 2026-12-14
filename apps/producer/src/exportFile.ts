// The mix the producer exports (export_audio) is downloaded by the Studio page into the episode's export folder; the
// desk takes the downloaded file as the proof that the export was made.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import type { Studio } from './studio.js';

/** Where an episode's exported mix goes. */
export const EXPORT_DIR = 'export';
/** How long the download may take once Download is clicked. */
const EXPORT_WAIT_MS = 60_000;

/** Lets the Studio page download files, into `dir` (Chrome writes `<name>.crdownload`, then renames it when done). */
export async function allowDownloads(studio: Studio, dir: string): Promise<void> {
  // The setting lasts as long as the session that sent it: the session is kept open (it closes with the browser).
  const cdp = await studio.page.browser().target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
}

/** The newest finished MP3 in `dir` written at or after `sinceMs`, waited for; throws naming the folder when none comes. */
export async function waitForExport(dir: string, sinceMs: number, opts: { readonly timeoutMs?: number; readonly pollMs?: number } = {}): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? EXPORT_WAIT_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const made = readdirSync(dir)
      .filter((f) => f.endsWith('.mp3'))
      .map((f) => ({ file: join(dir, f), at: statSync(join(dir, f)).mtimeMs }))
      .filter((f) => f.at >= sinceMs)
      .sort((a, b) => b.at - a.at);
    if (made.length > 0) return made[0]!.file;
    if (Date.now() > deadline) throw new Error(`no exported MP3 arrived in ${dir} within ${timeoutMs / 1000} s of the export`);
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 250));
  }
}
