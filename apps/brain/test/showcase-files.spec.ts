// Showcase's press downloads (the music videos, too big for the web app's public folder): served from a folder on the
// server, for everyone, as downloads.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createShowcaseRouter } from '../src/routes/showcase.js';

describe('Showcase downloads', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'showcase-'));
    writeFileSync(join(dir, 'cassie-casper-pop-music-video.mp4'), 'video bytes');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function serve(showcaseDir: string | undefined) {
    const app = express();
    app.use(createShowcaseRouter({ showcaseDir }));
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
  }

  it('sends a music video as a download, to anyone', async () => {
    const s = await serve(dir);
    try {
      const res = await fetch(`${s.url}/api/showcase/files/cassie-casper-pop-music-video.mp4`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="cassie-casper-pop-music-video\.mp4"/);
      expect(await res.text()).toBe('video bytes');
    } finally {
      await s.close();
    }
  });

  it('answers 404 for a file it does not have and 400 for a name outside the rules', async () => {
    const s = await serve(dir);
    try {
      expect((await fetch(`${s.url}/api/showcase/files/nobody.mp4`)).status).toBe(404);
      expect((await fetch(`${s.url}/api/showcase/files/..%2Fsecret.mp4`)).status).toBe(400);
      expect((await fetch(`${s.url}/api/showcase/files/Cassie.MP4`)).status).toBe(400);
    } finally {
      await s.close();
    }
  });

  it('says so when the server has no Showcase folder', async () => {
    const s = await serve(undefined);
    try {
      const res = await fetch(`${s.url}/api/showcase/files/cassie-casper-pop-music-video.mp4`);
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe('no_showcase_files');
    } finally {
      await s.close();
    }
  });
});
