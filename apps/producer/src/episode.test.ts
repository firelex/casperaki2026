import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { newEpisodeDir } from './episode.js';

describe('a new episode folder', () => {
  const day = new Date(2026, 11, 14, 15, 30);

  it('is <date>-<slug> under the out folder, made new', () => {
    const root = mkdtempSync(join(tmpdir(), 'episodes-'));
    const dir = newEpisodeDir(root, day, 'nobody-knows-2');
    expect(dir).toBe(join(root, '2026-12-14-nobody-knows-2'));
  });

  it('throws naming a slug that is not lowercase letters, digits and hyphens', () => {
    const root = mkdtempSync(join(tmpdir(), 'episodes-'));
    for (const bad of ['Nobody', 'nobody knows', 'a_b', '', '-x', 'x-', '../x']) {
      expect(() => newEpisodeDir(root, day, bad)).toThrow(new RegExp(`"${bad.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}"`));
    }
  });

  it('throws when the folder exists (resume it instead)', () => {
    const root = mkdtempSync(join(tmpdir(), 'episodes-'));
    mkdirSync(join(root, '2026-12-14-take'));
    expect(() => newEpisodeDir(root, day, 'take')).toThrow(/already exists.*resume/);
  });
});
