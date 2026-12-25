// Casperaki 64's public page: built in firelex/casperaki64 (apps/site) and served by the brain at /c64/ when
// BRAIN_C64_DIST_DIR names its dist/ folder.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore } from '../src/store.js';

function pageDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'c64-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Casperaki 64</title>');
  writeFileSync(join(dir, 'assets', 'main-abc.js'), 'console.log(1)');
  return dir;
}

async function serve(env: Record<string, string>) {
  const app = createApp(loadConfig(env as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }) });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

describe('Casperaki 64’s public page at /c64', () => {
  it('serves the built page, its hashed assets for good, and sends /c64 to /c64/', async () => {
    const { base, close } = await serve({ BRAIN_C64_DIST_DIR: pageDir() });
    try {
      const page = await fetch(`${base}/c64/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<title>Casperaki 64</title>');
      expect(page.headers.get('cache-control')).toBe('no-cache');
      const asset = await fetch(`${base}/c64/assets/main-abc.js`);
      expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      const bare = await fetch(`${base}/c64`, { redirect: 'manual' });
      expect(bare.status).toBe(301);
      expect(bare.headers.get('location')).toBe('/c64/');
      expect((await fetch(`${base}/c64/nothing.png`)).status).toBe(404);
    } finally {
      await close();
    }
  });

  it('refuses to start when the folder has no built page', () => {
    const empty = mkdtempSync(join(tmpdir(), 'c64-empty-'));
    expect(() => createApp(loadConfig({ BRAIN_C64_DIST_DIR: empty } as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }) })).toThrow(/index\.html/);
  });
});
