import { configDefaults, defineConfig } from 'vitest/config';

// Two test sets (owner 2026-12-13: "two test suites, fast and slow, depending on what kind of feature we're changing"):
// `pnpm test:fast` leaves out these slow files (whole Sing, vocal FX, casting and transcribe jobs; each over 40 s,
// timed 2026-12-13); `pnpm test:slow` runs only them; `pnpm test` runs everything. When to run which: AGENTS.md.
const SLOW = [
  'test/vocal-fx-task.spec.ts',
  'test/sing-lines.spec.ts',
  'test/sing-task.spec.ts',
  'test/casting-performance.spec.ts',
  'test/casting-soundtrack.spec.ts',
  'test/transcribe-task.spec.ts',
  'test/drop-lead.spec.ts',
  // every feature on a 3/4 and a 6/8 song: Sing, vocal FX, renders and exports (about 80 s)
  'test/metre-features.spec.ts',
];
const ALL = ['test/**/*.spec.ts', 'test/**/*.test.ts'];
const set = process.env.TEST_SET;
if (set !== undefined && set !== 'fast' && set !== 'slow') throw new Error(`TEST_SET must be fast or slow, not "${set}"`);

export default defineConfig({
  // The video engine is a git dependency whose real pnpm folder name holds a
  // "#": keep the node_modules symlink path (no "#") when resolving it.
  resolve: {
    alias: [{ find: /^@casperaki\/video$/u, replacement: new URL('./node_modules/@casperaki/video/dist/lib.js', import.meta.url).pathname }],
    preserveSymlinks: true,
  },
  test: {
    include: set === 'slow' ? SLOW : ALL,
    exclude: set === 'fast' ? [...configDefaults.exclude, ...SLOW] : configDefaults.exclude,
    server: {
      deps: {
        // A git dependency: pnpm's folder name holds a "#", which vite-node reads
        // as a URL fragment. Node loads it directly instead.
        external: [/@casperaki\/video/u, /casperaki-video/u],
      },
    },
  },
});
