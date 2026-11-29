// The web app runs in the browser: every @casperaki/song-schema module it imports values from must stay clear of
// node built-ins (node:crypto and the like), or the deploy's vite build fails ('"createHash" is not exported by
// "__vite-browser-external"'). The package root does reach node:crypto (vocal-takes.ts, canonical/hash.ts), so the web
// imports values only from the browser-safe subpaths (vocal-fx, vocal-lanes, genres, ...); type-only imports are free.
// This walks the built dist import graph of each one the web imports values from.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = resolve(here, '../src');
const PKG = resolve(here, '../../../packages/song-schema');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/u.test(name) ? [p] : [];
  });
}

/** The song-schema specifiers a source file imports or re-exports values from (not `import type`, not only
 *  `type X` names). */
export function valueImportsOf(text: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*'(@casperaki\/song-schema(?:\/[^']*)?)'/gu;
  for (const m of text.matchAll(re)) {
    if (m[2]) continue;
    const clause = m[3]!;
    const braces = /\{([^}]*)\}/u.exec(clause);
    const outside = braces ? clause.replace(braces[0], '').replace(/,/gu, '').trim() : clause.trim();
    const named = braces ? braces[1]!.split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (outside !== '' || named.some((n) => !n.startsWith('type '))) out.push(m[4]!);
  }
  // Side-effect imports.
  for (const m of text.matchAll(/(?:^|\n)\s*import\s*'(@casperaki\/song-schema(?:\/[^']*)?)'/gu)) out.push(m[1]!);
  return out;
}

/** The dist file a song-schema specifier resolves to (package.json exports). */
function distFileOf(spec: string): string {
  const exports = (JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8')) as { exports: Record<string, { import: string }> }).exports;
  const key = spec === '@casperaki/song-schema' ? '.' : `./${spec.slice('@casperaki/song-schema/'.length)}`;
  const entry = exports[key];
  if (!entry) throw new Error(`@casperaki/song-schema has no export "${key}" (imported by the web app as "${spec}")`);
  return join(PKG, entry.import);
}

/** The node built-ins reached from a dist file, each with the path of files that leads to it. */
function nodeBuiltinsReached(entry: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (file: string, chain: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/gu)) {
      const s = m[1]!;
      const here = [...chain, file.slice(PKG.length + 1)];
      if (s.startsWith('node:')) found.push(`${s} via ${here.join(' → ')}`);
      else if (s.startsWith('.')) walk(resolve(dirname(file), s), here);
    }
  };
  walk(entry, []);
  return found;
}

describe('the web app imports only browser-safe song-schema modules', () => {
  const specs = [...new Set(sourceFiles(WEB_SRC).flatMap((f) => valueImportsOf(readFileSync(f, 'utf8'))))].sort();

  it('finds the value imports, and none from the package root', () => {
    expect(specs.length).toBeGreaterThan(0);
    expect(specs).not.toContain('@casperaki/song-schema');
    // the Add vocal effect menu checks moments with the brain's own rules (owner 2026-11-29)
    expect(specs).toContain('@casperaki/song-schema/vocal-fx-moments');
  });

  it('no module the web imports values from reaches a node built-in (dist import graph)', () => {
    const bad = specs.flatMap((s) => nodeBuiltinsReached(distFileOf(s)).map((b) => `${s}: ${b}`));
    expect(bad).toEqual([]);
  });

  it('the check sees node:crypto in the package root (so it would catch a root import)', () => {
    expect(nodeBuiltinsReached(distFileOf('@casperaki/song-schema')).some((b) => b.startsWith('node:crypto'))).toBe(true);
  });

  it('tells value imports from type-only ones', () => {
    expect(valueImportsOf("import type { Song } from '@casperaki/song-schema';")).toEqual([]);
    expect(valueImportsOf("import { type Song, type AIArtifact } from '@casperaki/song-schema';")).toEqual([]);
    expect(valueImportsOf("import { trackOfLane } from '@casperaki/song-schema';")).toEqual(['@casperaki/song-schema']);
    expect(valueImportsOf("import {\n  type Song,\n  vocalFxOf,\n} from '@casperaki/song-schema/vocal-fx';")).toEqual(['@casperaki/song-schema/vocal-fx']);
    expect(valueImportsOf("export { trackOfLane } from '@casperaki/song-schema';")).toEqual(['@casperaki/song-schema']);
    expect(valueImportsOf("import * as S from '@casperaki/song-schema';")).toEqual(['@casperaki/song-schema']);
  });
});
