// The music library's copy (decision D10 of casperaki64's docs/music-code.md): its master is casperaki64's
// apps/code/src/runtime/music.lua; this package holds a copy made by scripts/sync-music-lua.mjs, pinned to the commit
// it came from. A copy edited here by hand would drift from the console's, so this test fails on any difference.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { MUSIC_LUA } from '../src/music/music-lua.js';

const dir = new URL('../src/music/', import.meta.url);
const pin = JSON.parse(readFileSync(new URL('music-lua.pin.json', dir), 'utf8')) as { repository: string; path: string; commit: string; sha256: string };
const copy = readFileSync(new URL('music.lua', dir), 'utf8');
const HOW = `Change music.lua in casperaki64 (${pin.path}), commit it there, and run: node scripts/sync-music-lua.mjs <casperaki64 checkout> <commit>`;

describe('the copy of music.lua', () => {
  it('is the casperaki64 commit it is pinned to, byte for byte', () => {
    expect(pin.repository).toBe('firelex/casperaki64');
    expect(pin.commit, 'the pin names a whole commit hash').toMatch(/^[0-9a-f]{40}$/u);
    const sha256 = createHash('sha256').update(copy, 'utf8').digest('hex');
    expect(sha256, `src/music/music.lua is not the copy of casperaki64 ${pin.commit} (it was changed here). ${HOW}`).toBe(pin.sha256);
  });

  it('is the text the package runs (src/music/music-lua.ts, made by the same script)', () => {
    expect(MUSIC_LUA === copy, `src/music/music-lua.ts does not hold src/music/music.lua. ${HOW}`).toBe(true);
  });
});
