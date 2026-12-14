import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { waitForExport } from './exportFile.js';

describe('waitForExport', () => {
  it('waits for a finished MP3 that is newer than the export, ignoring a download still in progress and older files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'export-'));
    const old = join(dir, 'Old.mp3');
    writeFileSync(old, 'x');
    utimesSync(old, new Date(1000), new Date(1000));
    writeFileSync(join(dir, 'Song.mp3.crdownload'), 'x');
    const since = Date.now();
    setTimeout(() => writeFileSync(join(dir, 'Song.mp3'), 'mp3'), 30);
    expect(await waitForExport(dir, since, { timeoutMs: 2000, pollMs: 5 })).toBe(join(dir, 'Song.mp3'));
  });

  it('throws naming the folder when no file comes in time', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'export-')), 'export');
    mkdirSync(dir);
    await expect(waitForExport(dir, Date.now(), { timeoutMs: 30, pollMs: 5 })).rejects.toThrow(new RegExp(`no exported MP3 arrived in ${dir} within`));
  });
});
